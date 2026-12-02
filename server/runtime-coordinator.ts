// Teammate coordination on the job runtime (server/runtime/,
// docs/runtime-contract.md) behind the Coordinator seam (coordinator.ts).
// It owns DATA_DIR/runtime.db and a Runtime whose TurnRunner is the server's
// CoordinatorHost, and projects every Assignment row onto HandoffView, the
// legacy node shape index.ts still reads, so the cut-over changes no call
// site. Where the model or index.ts reads a refusal, the legacy wording is
// kept (room-handoffs.ts); the rules themselves run in the same order.
//
// The host runs turns, draws cards and names things; the runtime owns the
// record and every decision. A host method that throws is logged and read
// as "not now" by the Runtime, so nothing here wraps it again.
import { join } from "node:path";

import type { BeginTurnRequest, Coordinator, CoordinatorHost, CoordinatorOptions, HandedOutOutcome, HandedOver, HandoffCount, HandoffView, HostTurnResult, LiveHandoffEdge, RoomAddress } from "./runtime/coordinator-types.ts";
import type { WorkOrigin } from "./peers/peer-provenance.ts";
import type { TeamWorkEnded, TeamWorkLabel } from "../shared/team-work.ts";
import { composeEnvelope, composeQuestion, composeReport, composeResume, composeRootTurn, continuationLine, envelopeNote, reportHeldText } from "./runtime/envelope.ts";
import { Runtime } from "./runtime/runtime.ts";
import { importLegacyDelegations, importLegacyHandoffs, type LegacyThreadResolver } from "./runtime/import-legacy.ts";
import { openRuntimeStore, type RuntimeStore } from "./runtime/store.ts";
import { childrenSince, clip, isTerminal, path } from "./runtime/tree.ts";
import { reservedSlotAdmission, wakeKind } from "./runtime/hold.ts";
import { externalRuntimeRunId } from "./external-runtime.ts";
import { handedOutChanges } from "./team-work/frames.ts";
import type { Assignment, EndResult, Mode, Origin, Owner, Reply, Requester, RunInput, RunResult, StatusView, TurnRunner } from "./runtime/types.ts";

/** A teammate's work as one short title: the brief's first line, without
 * markdown marks (2026-11-06, the sub-agent list under a run). */
export function briefTitle(brief: string): string {
  const line = brief.split("\n").map((part) => part.replace(/^[\s#>*\-_`]+/, "").replace(/[*_`]+/g, "").trim()).find(Boolean) ?? "";
  return clip(line, 80);
}

/** Refusals the model and index.ts read; the words are the legacy tree's. */
const NOT_RUNNING = "The originating room task is no longer running";
const WRONG_SPEAKER = "The handoff belongs to a different room speaker";
const ANCESTOR = "Cannot assign work back to an ancestor; results return automatically";
const ALREADY_COMPLETED = "This agent already completed your assignment. Do not send acknowledgements or approvals as new work. Finish with your decision; results return automatically. Only use rework=true for concrete additional work.";
const ROOM_ANCESTOR = "A room request cannot return to an ancestor room; results are returned automatically";
const DEPTH = "Room handoff depth limit reached";
const budgetRefusal = (limit: number): string =>
  `This request reached its limit of ${limit} hand-offs since any work last came back, so this one was not sent. The limit belongs to the request: nobody can reset it, the person included, so don't ask them to, and don't send it another way. If work is still out, end your turn: each result that comes back renews the limit and resumes you. If nothing is out, finish with what you have and say what is left undone.`;
const SOURCE_FAILED = "The originating turn ended before its teammates returned.";
/** The legacy ledger's per-thread cap (MAX_QUEUED_PER_THREAD), kept for an
 * external runtime: its calls have no turn to end, so nothing else bounds
 * how much it queues on one conversation. */
export const EXTERNAL_QUEUE_CAP = 6;
const EXTERNAL_TOO_MANY = "too many delegations queued on this conversation — wait for some to finish first";
const KEY_REUSED = "that idempotency key was already used for a different request";
const BRIEF_MAX = 12_000;
/** The runtime's own depth refusal, mapped onto the legacy words. */
const RUNTIME_DEPTH = /^Assignment depth limit reached/;
const NEEDS_INPUT = /^needs input:/i;

/** The legacy watchdog owns per-turn stalls in this release: the runtime's
 * window is set out of the way, not off. */
const TURN_STALL_MS = 24 * 60 * 60_000;

/** Terminal trees older than this are pruned from runtime.db, once a day
 * (first at the first tick after the store opens). */
const PRUNE_AFTER_MS = 30 * 24 * 60 * 60_000;
const PRUNE_EVERY_MS = 24 * 60 * 60_000;

const address = (a: Assignment): RoomAddress => {
  const { groupId, threadId } = a.assignee.destination;
  return { threadId, botId: a.assignee.botId, ...(groupId !== undefined ? { groupId } : {}) };
};

const sameSpeaker = (a: Assignment, source: RoomAddress): boolean =>
  a.assignee.destination.groupId === source.groupId && a.assignee.destination.threadId === source.threadId && a.assignee.botId === source.botId;

/** Work cannot go back up its own tree: a direct ancestor, or the same bot
 * in the same room. */
const ancestorOf = (ancestor: RoomAddress, target: RoomAddress): boolean =>
  ancestor.botId === target.botId && (!ancestor.groupId || !target.groupId || ancestor.groupId === target.groupId);

/** Same-room work is an "assignment"; anything else is "work" (a root too). */
const kindOf = (groupId: string | undefined, parent: Assignment | undefined): HandoffView["kind"] =>
  groupId !== undefined && parent?.assignee.destination.groupId === groupId ? "assignment" : "work";

/** The tree's origin as the legacy view shows it: a person's quoted request
 * is the user's; an empty quote is no origin; anything else is outside. */
function legacyOrigin(origin: Origin): WorkOrigin | undefined {
  if (origin.kind !== "person") return { kind: "outside" };
  return origin.quote ? { kind: "user", request: origin.quote } : undefined;
}

/** The root's first turn is the host's own (begin(), executions 1): the
 * legacy "source". Any later turn of a root is one the runtime dispatched
 * (a resume, a rerun), and the host must read it as running. */
const hostFirstTurn = (a: Assignment): boolean => !a.parentId && a.status === "running" && a.executions === 1;

/** The legacy origin of a requesting turn as the runtime records it. */
function runtimeOrigin(origin: WorkOrigin | undefined, source: RoomAddress): Origin {
  return origin?.kind === "user"
    ? { kind: "person", source: "chat", ref: source.threadId, quote: origin.request }
    : { kind: "outside", source: "chat", ref: source.threadId };
}

/** The question a turn ended on, when its last non-empty line opens with
 * `NEEDS INPUT:`; undefined otherwise, or when nothing follows the marker. */
export function needsInputQuestion(text: string): string | undefined {
  const lines = text.split(/\r?\n/);
  let last = lines.length - 1;
  while (last >= 0 && lines[last]!.trim() === "") last -= 1;
  if (last < 0) return undefined;
  const line = lines[last]!.trim();
  if (!NEEDS_INPUT.test(line)) return undefined;
  const question = [line.slice("NEEDS INPUT:".length), ...lines.slice(last + 1)].join("\n").trim();
  return question || undefined;
}

/** What a finished turn hands back to whoever sent it the work: its reply,
 * clipped to what a hand-back carries, and the question it ended on read off
 * the WHOLE reply. Reading the question after the clip loses it whenever a
 * long reply puts `NEEDS INPUT:` past the cut, and the work then reports
 * itself finished while the person was never asked. */
export function handoffReply(text: string): Pick<HostTurnResult, "text" | "question"> {
  return { text: clip(text, BRIEF_MAX), question: needsInputQuestion(text) ?? null };
}

/** The question this hand-back ends on: the one read when the reply was made,
 * or, for a host that hands back plain text, parsed from what it carries. */
export function handoffQuestion(result: Pick<HostTurnResult, "text" | "question">): string | undefined {
  return result.question === undefined ? needsInputQuestion(result.text) : result.question ?? undefined;
}

/** An Assignment row as the legacy node index.ts reads. Pure. The parent
 * decides the kind (same-room work is an assignment); a root is work. A
 * root's host-run first turn is "source"; a parked turn is "waiting". */
export function view(a: Assignment, parent?: Assignment): HandoffView {
  const groupId = a.assignee.destination.groupId;
  const status: HandoffView["status"] = hostFirstTurn(a) ? "source" : a.status === "needs_input" ? "waiting" : a.status;
  const node: HandoffView = {
    id: a.id, rootId: a.rootId, threadId: a.assignee.destination.threadId, botId: a.assignee.botId, key: a.assignee.botId,
    text: a.brief, createdAt: a.createdAt, status, result: a.result, reported: a.reportedAt !== undefined, executions: a.executions,
    lastProgressAt: a.lastActivityAt, approvalGranted: a.approved ?? false, kind: kindOf(groupId, parent), restarts: a.restarts,
    mode: a.mode, reply: a.reply,
  };
  if (a.outcome !== undefined) node.outcome = a.outcome;
  if (a.outcomeDetail !== undefined) node.outcomeDetail = a.outcomeDetail;
  if (a.question !== undefined) node.question = a.question;
  if (a.cards !== undefined) node.cards = a.cards;
  if (a.continuation !== undefined) node.continuation = { ...a.continuation };
  if (a.goalRunId !== undefined) node.goalRunId = a.goalRunId;
  if (a.parentId !== undefined) node.parentId = a.parentId;
  if (groupId !== undefined) node.groupId = groupId;
  if (a.batchKey !== undefined) node.requestBatchKey = a.batchKey;
  if (a.startedAt !== undefined) node.startedAt = a.startedAt;
  const origin = legacyOrigin(a.origin);
  if (origin) node.origin = origin;
  if (a.request !== undefined) node.request = a.request;
  if (a.restart !== undefined) node.restart = a.restart;
  if (a.relay) node.relay = true;
  if (a.reply === "none") node.oneWay = true;
  if (a.mode === "consult") node.consult = true;
  if (a.priority) node.priority = a.priority;
  return node;
}

/** #3461: a hand-over's plain facts for the team work view. Pure. */
export function handedOver(a: Assignment): HandedOver {
  const { groupId, threadId } = a.assignee.destination;
  return {
    id: a.id, botId: a.assignee.botId, threadId, mode: a.mode, reply: a.reply, status: a.status, brief: a.brief,
    createdAt: a.createdAt, result: a.result,
    ...(groupId !== undefined ? { groupId } : {}),
    ...(a.requester.botId !== undefined ? { requesterBotId: a.requester.botId } : {}),
    ...(a.requester.threadId !== undefined ? { requesterThreadId: a.requester.threadId } : {}),
    ...(a.startedAt !== undefined ? { startedAt: a.startedAt } : {}),
    ...(a.finishedAt !== undefined ? { finishedAt: a.finishedAt } : {}),
    ...(a.outcome !== undefined ? { outcome: a.outcome } : {}),
    ...(a.outcomeDetail !== undefined ? { outcomeDetail: a.outcomeDetail } : {}),
    ...(a.person !== undefined ? { person: a.person } : {}),
    ...(a.work !== undefined ? { work: a.work } : {}),
  };
}

/** #4421: the end of a piece of work, written on the work label of each of
 * these rows (display only: nothing is stopped, lineage and outcomes never
 * read it). Answers the rows written. */
export function endWorkRows(store: Pick<RuntimeStore, "get" | "update">, ids: readonly string[], ended: TeamWorkEnded): Assignment[] {
  const rows: Assignment[] = [];
  for (const id of new Set(ids)) {
    const row = store.get(id);
    if (!row) continue;
    const next: Assignment = { ...row, work: { ...row.work, ended } };
    store.update(next);
    rows.push(next);
  }
  return rows;
}

export class RuntimeCoordinator implements Coordinator {
  private readonly host: CoordinatorHost;
  private readonly store: RuntimeStore;
  private readonly runtime: Runtime;
  private readonly legacyFile: string | undefined;
  /** The data directory the legacy delegation ledger lived in (none for ":memory:"). */
  private readonly legacyDir: string | undefined;
  private readonly legacyThreads: LegacyThreadResolver | undefined;
  private readonly now: () => number;
  private readonly log: (line: string) => void;
  private readonly confidentialThreads: (() => Iterable<string>) | undefined;
  private readonly isConfidential: (threadId: string) => boolean;
  private opened = false;
  private imported = false;
  /** A host turn that continues an earlier turn's root (continueRoot): its
   * generation, then the root it runs as. In memory: a restart cuts that
   * turn, and the restart policy reconciles the root it ran as. */
  private readonly continuing = new Map<string, string>();
  /** When terminal trees were last pruned (undefined: not yet this process). */
  private prunedAt: number | undefined;

  constructor(options: CoordinatorOptions) {
    this.host = options.host;
    this.legacyDir = options.dataDir === ":memory:" ? undefined : options.dataDir;
    this.legacyFile = this.legacyDir === undefined ? undefined : join(this.legacyDir, "room-handoffs.json");
    this.legacyThreads = options.legacyThreads;
    this.now = options.now ?? Date.now;
    this.log = options.log ?? ((line) => console.error("coordinator:", line));
    this.confidentialThreads = options.confidentialThreads;
    this.isConfidential = options.isConfidential ?? (() => false);
    this.store = openRuntimeStore(options.dataDir === ":memory:" ? ":memory:" : join(options.dataDir, "runtime.db"));
    this.runtime = new Runtime(this.store, this.runner(), {
      clock: { now: () => this.now(), monotonic: () => performance.now() },
      limits: { depth: 4, requests: 24, executions: 48, turnStallMs: TURN_STALL_MS, ...options.runtimeLimits },
      ...(options.log ? { log: options.log } : {}),
    });
  }

  /** Imports the legacy room-handoff file and delegation ledger once. Reads
   * only the files and the store, never the host, so the routine manager may
   * ask awaitsTeammates while the server is still being built and still see
   * the rows a restart carries over. */
  private importLegacy(): void {
    if (this.imported) return;
    this.imported = true;
    // A tree the room-handoff file left behind comes over once, then the
    // file is renamed; the restart policy below then treats its cut turns
    // like any other (docs/runtime-contract.md §5).
    if (this.legacyFile) {
      try {
        const imported = importLegacyHandoffs(this.store, this.legacyFile, this.now());
        if (imported) this.log(`imported ${imported} room-handoff rows from ${this.legacyFile}`);
      } catch (error) {
        this.log(`room-handoffs.json not imported: ${String(error)}`);
      }
    }
    // The delegation ledger (queued items and receipts) comes over the same
    // way, ids kept, so a legacy task id still answers assignment_status.
    if (this.legacyDir) {
      try {
        const imported = importLegacyDelegations(this.store, this.legacyDir, this.now(),
          { log: this.log, ...(this.legacyThreads ? { threads: this.legacyThreads } : {}) });
        if (imported) this.log(`imported ${imported} delegation-ledger rows from ${this.legacyDir}`);
      } catch (error) {
        this.log(`delegations.json not imported: ${String(error)}`);
      }
    }
  }

  /** Restart reconciliation runs on the first use, not at construction:
   * reconciling calls the host (park, changed) and the host is still
   * initialising while this is built. The first tick or read comes after. */
  private ready(): void {
    if (this.opened) return;
    this.opened = true;
    this.importLegacy();
    // A thread that turned confidential under an older release kept its
    // teammate work: forgotten before the runtime reads anything.
    if (this.confidentialThreads) {
      try {
        let forgotten = 0;
        for (const threadId of this.confidentialThreads()) {
          const { removed, scrubbed } = this.store.forgetThread(threadId);
          forgotten += removed + scrubbed;
        }
        if (forgotten) this.log(`forgot ${forgotten} teammate-work row(s) of confidential threads`);
      } catch (error) {
        this.log(`confidential threads' teammate work not forgotten: ${String(error)}`);
      }
    }
    this.runtime.open();
  }

  // ── reads ────────────────────────────────────────────────────────────

  node(id: string): HandoffView | undefined {
    this.ready();
    const a = this.store.get(id);
    return a && this.project(a);
  }

  has(id: string): boolean {
    this.ready();
    return this.store.get(id) !== undefined;
  }

  all(): HandoffView[] {
    this.ready();
    const rows = this.store.all();
    const byId = new Map(rows.map(row => [row.id, row]));
    return rows.map(row => view(row, row.parentId ? byId.get(row.parentId) : undefined));
  }

  active(): HandoffView[] {
    this.ready();
    return this.live().map(row => this.project(row));
  }

  children(id: string): HandoffView[] {
    this.ready();
    const parent = this.store.get(id);
    return this.store.children(id).map(child => view(child, parent));
  }

  directChildrenOf(botId: string, threadId: string): HandoffView[] {
    this.ready();
    return this.store.childrenOfAssignee(botId, threadId).map(child =>
      view(child, child.parentId ? this.store.get(child.parentId) : undefined));
  }

  inThread(botId: string, threadId: string): HandoffView[] {
    this.ready();
    return this.store.all({ assigneeBotId: botId, assigneeThreadId: threadId }).map(row => this.project(row));
  }

  handedOutBy(botId: string, since: number): HandedOver[] {
    this.ready();
    return this.store.handedOutBy(botId, since).map(handedOver);
  }

  /** Handoffs one bot gave another since `since`, per ordered pair. A row a
   * person or a routine started has no requesting bot and is not counted. */
  handoffCounts(since: number): HandoffCount[] {
    this.ready();
    const pairs = new Map<string, HandoffCount>();
    for (const row of this.store.all()) {
      const source = row.requester.botId;
      const target = row.assignee.botId;
      if (!source || !target || source === target || row.createdAt < since) continue;
      const key = `${source}\u0000${target}`;
      const seen = pairs.get(key);
      const consult = row.mode === "consult";
      if (seen) {
        seen.count += 1;
        seen.consult = seen.consult && consult;
        seen.lastAt = Math.max(seen.lastAt, row.createdAt);
      } else pairs.set(key, { sourceBotId: source, targetBotId: target, count: 1, consult, lastAt: row.createdAt });
    }
    return [...pairs.values()];
  }

  endWork(ids: readonly string[], ended: TeamWorkEnded): number {
    this.ready();
    const rows = endWorkRows(this.store, ids, ended);
    // the panel of that orchestrator and person reads its work again
    const changes = handedOutChanges(rows);
    if (changes.length) this.host.handedOutChanged?.(changes);
    return rows.length;
  }

  // ── enqueue ──────────────────────────────────────────────────────────

  /** `mode`: "work" (the default) is refused back up its own tree; "consult"
   * is a question, allowed to an ancestor (the bot that sent the work);
   * "auto" is a consultation when the target is an ancestor, else work
   * (main 2026-10-19, consultation of the requester). When the generation
   * has no root yet, one is created so callers that have not begun a turn
   * still enqueue. */
  enqueue(source: RoomAddress, generation: string, parentId: string | undefined, target: RoomAddress, _key: string, text: string,
    approvalGranted = false, rework = false, sourceText = "", requestBatchKey?: string, origin?: WorkOrigin,
    mode: "work" | "consult" | "notify" | "auto" = "work", person?: string, relay = false, doneWhen?: string, request?: string,
    extra: { priority?: "now"; defaultAnswer?: string; work?: TeamWorkLabel; fanOut?: string } = {}): { node: HandoffView; duplicate: boolean; joined?: boolean } {
    this.ready();
    // Prefer a continued root, then the generation, then create a parent.
    let parent = parentId ? this.store.get(parentId) : this.store.get(this.continuing.get(generation) ?? generation);
    if (parentId && !parent) throw new Error(NOT_RUNNING);
    if (parent && parent.status !== "running") throw new Error(NOT_RUNNING);
    if (parent && !sameSpeaker(parent, source)) throw new Error(WRONG_SPEAKER);
    const brief = clip(text, BRIEF_MAX);
    const kind: HandoffView["kind"] = target.groupId !== undefined && target.groupId === source.groupId ? "assignment" : "work";
    if (!parent) {
      // The requesting turn is the root. It is written only once a request
      // under it can be: a self-assignment never creates one.
      if (ancestorOf(source, target)) throw new Error(ANCESTOR);
      parent = this.runtime.begin({
        id: generation,
        origin: runtimeOrigin(origin, source),
        requester: { kind: "person", threadId: source.threadId, botId: source.botId, chief: this.host.chiefOf(source) },
        assignee: { botId: source.botId, destination: { kind: source.groupId ? "room_thread" : "standing_thread", threadId: source.threadId,
          ...(source.groupId ? { groupId: source.groupId } : {}) } },
        brief: sourceText.slice(0, BRIEF_MAX),
        level: this.host.levelOf(source).level,
        ...(person ? { person } : {}), ...(request ? { request } : {}),
      });
    }
    // The legacy rules, in the legacy order, with the legacy words.
    const lineage = path(this.store, parent);
    const root = lineage[0]!;
    const upTree = lineage.some(n => ancestorOf(address(n), target));
    const asked: Mode = mode === "auto" ? (upTree ? "consult" : "work") : mode;
    if (upTree && asked !== "consult") throw new Error(ANCESTOR);
    const siblings = this.store.children(parent.id);
    const existing = siblings.findLast(c => c.assignee.botId === target.botId && c.assignee.destination.groupId === target.groupId && c.brief === brief && c.mode === asked);
    if (existing && !(rework && isTerminal(existing))) return { node: view(existing, parent), duplicate: true };
    // A one-way notice is not an assignment a teammate completes: several may go to one teammate.
    if (!rework && asked !== "notify" && siblings.some(c => c.mode !== "notify" && kindOf(c.assignee.destination.groupId, parent) === kind &&
      c.assignee.destination.groupId === target.groupId && c.assignee.botId === target.botId && c.status === "completed")) throw new Error(ALREADY_COMPLETED);
    if (asked === "work" && kind === "work" && target.groupId && lineage.some(n => n.assignee.destination.groupId === target.groupId)) throw new Error(ROOM_ANCESTOR);
    // A one-way notice returns nothing. Under a root that polls (an external
    // runtime, which has no turn to resume) every awaited result waits in
    // the inbox; otherwise the requester is resumed.
    const reply: Reply = asked === "notify" ? "none" : root.reply === "poll" ? "poll" : "resume";
    const requester: Requester = { kind: "bot_turn", botId: parent.assignee.botId, threadId: parent.assignee.destination.threadId,
      chief: this.host.chiefOf(address(parent)), ...(parent.id === root.id && root.requester.runId !== undefined ? { runId: root.requester.runId } : {}) };
    // Pass the requester's node so a Primary Bot's level walks every hop (omb #3470).
    const level = this.host.levelOf(target, view(parent));
    const criterion = typeof doneWhen === "string" ? doneWhen.trim().slice(0, 500) : "";
    const result = this.runtime.enqueue({
      parentId: parent.id,
      origin: parent.origin,
      requester,
      assignee: { botId: target.botId, destination: { kind: target.groupId ? "room_thread" : "work_thread", threadId: target.threadId,
        ...(target.groupId ? { groupId: target.groupId } : {}) } },
      mode: asked, reply, brief: text, rework,
      ...(extra.priority ? { priority: extra.priority } : {}),
      levels: { own: level.level, ...(level.chief !== undefined ? { chief: level.chief } : {}) },
      ...(level.driverKind !== undefined ? { driverKind: level.driverKind } : {}),
      approved: approvalGranted,
      ...(target.groupId && requestBatchKey ? { batchKey: requestBatchKey } : {}),
      ...(extra.fanOut ? { fanOut: extra.fanOut } : {}),
      // Only a direct thread relays: a room already shows every reply.
      ...(relay && !target.groupId ? { relay: true } : {}),
      ...(criterion ? { doneWhen: criterion } : {}),
      ...(typeof extra.defaultAnswer === "string" && extra.defaultAnswer.trim()
        ? { defaultAnswer: extra.defaultAnswer.trim() } : {}),
      // display only (#3463): the team work view groups and counts by it
      ...(extra.work ? { work: extra.work } : {}),
    });
    if (!result.ok) {
      if (result.outcome === "budget") throw new Error(budgetRefusal(this.runtime.limits.requests));
      throw new Error(RUNTIME_DEPTH.test(result.reason) ? DEPTH : result.reason);
    }
    return { node: view(result.assignment, parent), duplicate: result.duplicate, ...(result.assignment.joins !== undefined ? { joined: true } : {}) };
  }

  status(id: string): StatusView | undefined {
    this.ready();
    return this.runtime.status(id);
  }

  heldReport(owner: { botId: string; threadId: string }, id: string): string | undefined {
    this.ready();
    const assignmentId = reportOfHoldId(id);
    const child = assignmentId ? this.store.get(assignmentId) : undefined;
    const parent = child?.parentId ? this.store.get(child.parentId) : undefined;
    if (!child || !parent || !isTerminal(child)) return undefined;
    // The requester's own conversation, and only as it may read the report
    // now: the same gate its resume applies (readable).
    const reader = this.project(parent);
    if (reader.botId !== owner.botId || reader.threadId !== owner.threadId) return undefined;
    const result = this.readable(child, parent, reader).result;
    return result ? reportHeldText(result) : undefined;
  }

  poll(owner: Owner): { items: StatusView["inbox"]; assignments: HandoffView[] } {
    this.ready();
    const polled = this.runtime.poll(owner);
    return { items: polled.items, assignments: polled.assignments.map(a => this.project(a)) };
  }

  /** Non-terminal work the conversation in this thread handed out, in a
   * room or not: what a routine run or an external runtime is waiting on. */
  outstandingFor(threadId: string): HandoffView[] {
    this.ready();
    // This thread's open rows and their children, never every open row.
    return this.store.all({ nonTerminal: true, assigneeThreadId: threadId })
      .flatMap(parent => this.store.children(parent.id).filter(a => !isTerminal(a) && a.reply !== "none").map(a => ({ a, parent })))
      .sort((x, y) => x.a.createdAt - y.a.createdAt)
      .map(({ a, parent }) => view(a, parent));
  }

  /** Running assignments whose turn happens in this thread; reads only that
   * thread's open rows, so it stays cheap to ask often. */
  runningIn(threadId: string): HandoffView[] {
    this.ready();
    // The view's status: a root's own first turn reads as "source", not running.
    return this.runningRows(threadId).map(a => this.project(a)).filter(n => n.status === "running");
  }

  beginTurn(req: BeginTurnRequest): HandoffView {
    this.ready();
    const existing = this.store.get(req.id);
    if (existing) return this.project(existing);
    const { address, opener } = req;
    // A confidential thread's turn is recorded without words: no brief, no
    // quoted request (docs/confidential-threads.md, teammate work record).
    const confidential = this.isConfidential(address.threadId);
    const origin: Origin = { ...(opener?.origin ?? runtimeOrigin(req.origin, address)) };
    if (confidential) delete origin.quote;
    const row = this.runtime.begin({
      id: req.id,
      origin,
      requester: opener
        ? { ...opener.requester, botId: opener.requester.botId ?? address.botId, threadId: opener.requester.threadId ?? address.threadId, chief: this.host.chiefOf(address) }
        : { kind: "person", threadId: address.threadId, botId: address.botId, chief: this.host.chiefOf(address) },
      assignee: { botId: address.botId, destination: { kind: address.groupId ? "room_thread" : "standing_thread", threadId: address.threadId,
        ...(address.groupId ? { groupId: address.groupId } : {}) } },
      brief: confidential ? "" : req.brief.slice(0, BRIEF_MAX),
      level: req.level,
      ...(opener?.requester.kind === "external_runtime" ? { reply: "poll" as const } : {}),
      ...(req.goalRunId ? { goalRunId: req.goalRunId } : {}),
      ...(req.person ? { person: req.person } : {}),
      ...(req.request ? { request: req.request } : {}),
    });
    return this.project(row);
  }

  /** The host's own turn of a root ended. A cards result names the cards
   * the turn left open; with none to act on there is nothing to wait for,
   * so it reads as the turn's plain end. Never throws: an unknown or
   * settled id is logged by the runtime and left alone. */
  endTurn(id: string, result: HostTurnResult): void {
    this.ready();
    const cards = result.cards && result.cards.ids.length > 0 ? result.cards : undefined;
    const end: EndResult = { ok: result.ok, text: result.text, ...(result.evidence ? { evidence: result.evidence } : {}),
      ...(cards ? { needsInput: { question: cards.question, cards: cards.ids } } : {}),
      ...(result.cap ? { continue: { note: result.cap.note, ...(result.cap.handoffPath ? { handoffPath: result.cap.handoffPath } : {}) } } : {}) };
    this.runtime.end(id, end);
  }

  /** A root whose turn never started: automatic recovery handed the same
   * request to a backup engine, whose turn opens its own root. The failed
   * attempt's root is dropped without a result, or the thread would read as
   * still waiting on teammates after the backup answered. */
  dropTurn(id: string, reason: string): void {
    this.ready();
    const a = this.store.get(id);
    if (!a || a.parentId !== undefined || a.status !== "running") return;
    this.runtime.cancel(id, reason, "stopped");
  }

  /** The person acted on a parked node's cards: a root or a child, by id. */
  answerNode(id: string, text: string): boolean {
    this.ready();
    const a = this.store.get(id);
    if (!a || a.status !== "needs_input") return false;
    return this.runtime.answer(id, text);
  }

  answerRoot(id: string, text: string): boolean {
    return this.answerNode(id, text);
  }

  parkedDirect(threadId: string): HandoffView | undefined {
    this.ready();
    const a = this.live().find(n => n.parentId === undefined && n.status === "needs_input" && this.direct(n, threadId));
    return a && this.project(a);
  }

  prune(before: number): number {
    this.ready();
    return this.runtime.prune(before);
  }

  /** A room brief is displayed once; each recipient keeps its own execution and result. */
  sharedRequest(node: HandoffView): { id: string; botIds: string[] } {
    this.ready();
    const batch = node.groupId && node.requestBatchKey && node.parentId
      ? this.store.children(node.parentId).filter(c => c.batchKey === node.requestBatchKey && c.assignee.destination.groupId === node.groupId &&
        c.assignee.destination.threadId === node.threadId && c.brief === node.text)
      : [];
    if (batch.length === 0) return { id: node.id, botIds: [node.botId] };
    return { id: batch[0]!.id, botIds: batch.map(c => c.assignee.botId) };
  }

  // ── the requesting turn ──────────────────────────────────────────────

  sourceSettled(generation: string, ok: boolean, stalled = false): void {
    this.ready();
    const continued = this.continuing.get(generation);
    this.continuing.delete(generation);
    const root = this.store.get(continued ?? generation);
    // Only the host's own turn ends here (its first, or one that continues
    // the root); a resume the runtime dispatched settles through run(), and
    // anything else is ignored as legacy does.
    if (!root || !(hostFirstTurn(root) || (continued !== undefined && !root.parentId && root.status === "running"))) return;
    this.runtime.end(root.id, { ok, text: ok ? "" : SOURCE_FAILED, ...(!ok && stalled ? { stalled: true } : {}) });
  }

  enqueueExternal(source: RoomAddress, target: RoomAddress, text: string, approvalGranted = false, mode: "work" | "consult" | "notify" = "work",
    key?: string, _extra: { priority?: "now" } = {}): { node: HandoffView; duplicate: boolean } {
    this.ready();
    // A retried call (a connection that dropped after the server accepted
    // it) carries the same idempotency key: it is the same request, answered
    // with the same child, never a second dispatch. The key is the root's
    // `request`, so it outlives a restart like any other request.
    const request = key ? `external:${key}` : undefined;
    const ownRoots = (a: Assignment) => !a.parentId && a.requester.kind === "external_runtime" &&
      a.assignee.botId === source.botId && a.assignee.destination.threadId === source.threadId;
    if (request) {
      const prior = this.store.all().filter(a => ownRoots(a) && a.request === request).at(-1);
      const child = prior ? this.store.children(prior.id)[0] : undefined;
      if (prior && child) {
        if (child.assignee.botId !== target.botId || child.brief !== clip(text, BRIEF_MAX) || child.mode !== mode) throw new Error(KEY_REUSED);
        return { node: view(child, prior), duplicate: true };
      }
    }
    const queued = this.store.all({ nonTerminal: true }).filter(a => a.status === "queued" && a.parentId !== undefined &&
      ownRoots(this.store.get(a.parentId) ?? a)).length;
    if (queued >= EXTERNAL_QUEUE_CAP) throw new Error(EXTERNAL_TOO_MANY);
    // One poll root per call (docs/runtime-contract.md §1, requester
    // external_runtime, reply poll): the runtime that called reads its
    // results with check/wait_delegation; nothing resumes a turn here.
    const root = this.runtime.begin({
      origin: { kind: "outside", source: "external_runtime", ref: source.threadId },
      requester: { kind: "external_runtime", runId: externalRuntimeRunId(source.botId, source.threadId), botId: source.botId },
      // A room turn's poll root sits in its room, so the room's rules check it.
      assignee: { botId: source.botId, destination: source.groupId ? { kind: "room_thread", threadId: source.threadId, groupId: source.groupId }
        : { kind: "standing_thread", threadId: source.threadId } },
      brief: "", level: this.host.levelOf(source).level, reply: "poll", ...(request ? { request } : {}),
    });
    try {
      const { node, duplicate } = this.enqueue(source, root.id, root.id, target, target.botId, text, approvalGranted, false, "", undefined, undefined, mode);
      return { node, duplicate };
    } finally {
      // The caller's request is the whole host turn: it ends as it is sent.
      this.runtime.end(root.id, { ok: true, text: "" });
    }
  }

  enqueueContinuation(source: RoomAddress, target: RoomAddress, text: string, origin?: WorkOrigin): HandoffView {
    this.ready();
    if (source.botId !== target.botId || source.threadId === target.threadId || source.groupId || target.groupId) {
      throw new Error("A continuation goes to another direct thread of the same bot");
    }
    const requester = { kind: "bot_turn" as const, botId: source.botId, threadId: source.threadId };
    const root = this.runtime.begin({
      origin: runtimeOrigin(origin, source), requester,
      assignee: { botId: source.botId, destination: { kind: "standing_thread", threadId: source.threadId } },
      brief: "", level: this.host.levelOf(source).level, reply: "poll",
    });
    try {
      const level = this.host.levelOf(target);
      const result = this.runtime.enqueue({
        parentId: root.id, origin: root.origin, requester,
        assignee: { botId: target.botId, destination: { kind: "work_thread", threadId: target.threadId } },
        mode: "notify", reply: "none", brief: text, continuation: true, approved: true,
        levels: { own: level.level }, ...(level.driverKind !== undefined ? { driverKind: level.driverKind } : {}),
      });
      if (!result.ok) throw new Error(result.reason);
      return view(result.assignment, root);
    } finally {
      // Nothing waits on it: the root ends as it is sent.
      this.runtime.end(root.id, { ok: true, text: "" });
    }
  }

  enqueueGoalAssignment(source: RoomAddress, target: RoomAddress, text: string, runId: string): HandoffView {
    this.ready();
    if (!source.groupId || source.groupId !== target.groupId || source.threadId !== target.threadId) {
      throw new Error("A goal assignment stays in its room thread");
    }
    if (source.botId === target.botId) throw new Error("A goal assignment goes to a teammate, not the lead");
    const requester = { kind: "routine_run" as const, runId, botId: source.botId, threadId: source.threadId };
    const root = this.runtime.begin({
      origin: { kind: "routine", source: "routine", ref: runId },
      requester,
      assignee: { botId: source.botId, destination: { kind: "room_thread", threadId: source.threadId, groupId: source.groupId } },
      brief: "", level: this.host.levelOf(source).level, reply: "poll", request: `goal:${runId}:${target.botId}:${clip(text, 80)}`,
    });
    try {
      const { node } = this.enqueue(source, root.id, root.id, target, target.botId, text, true, false, "", undefined, undefined, "work");
      return node;
    } finally {
      // The lead's own decision turn already ended: poll, never resume it.
      this.runtime.end(root.id, { ok: true, text: "" });
    }
  }

  approve(id: string): boolean {
    this.ready();
    const approved = this.runtime.approve(id);
    if (approved) this.runtime.tick();
    return approved;
  }

  awaitsTeammates(threadId: string): boolean {
    // A read of stored rows only, never ready(): the routine manager asks
    // while the server is still being built, before the runtime may call the
    // host. A turn a restart cut is still "running" then, with the work it
    // handed out, so the answer is the same before and after reconciling.
    this.importLegacy();
    return this.live().some(n => !n.parentId && n.assignee.destination.groupId === undefined && n.assignee.destination.threadId === threadId &&
      (n.status !== "running" || childrenSince(this.store, n).some(c => c.reply !== "none")));
  }

  requestRoot(threadId: string, request: string): string | undefined {
    this.ready();
    return this.store.all().filter(a => !a.parentId && a.request === request && a.assignee.destination.threadId === threadId &&
      a.assignee.destination.groupId === undefined).at(-1)?.id;
  }

  continueRoot(previous: string, generation: string | null): "continued" | "answered" | "resumed" | "none" {
    this.ready();
    const rootId = this.continuing.get(previous) ?? previous;
    const outcome = this.runtime.continueHost(rootId, "the same request continues on another engine", generation === null);
    if (generation === null) return outcome;
    if (outcome === "continued") this.continuing.set(generation, rootId);
    // Its failed resume runs again now, on the thread's engine as it is now.
    if (outcome === "resumed") this.runtime.tick();
    return outcome;
  }

  // ── stops ────────────────────────────────────────────────────────────

  cancelRoom(groupId: string, threadId?: string, reason = "Stopped by user", status: "failed" | "cancelled" = "cancelled"): void {
    this.ready();
    for (const n of this.live()) {
      if (n.assignee.destination.groupId !== groupId || (threadId && n.assignee.destination.threadId !== threadId)) continue;
      this.runtime.cancel(n.id, reason, status === "failed" ? "failed" : "stopped");
    }
  }

  cancelDirect(threadId: string, reason = "Stopped by user"): void {
    this.ready();
    for (const n of this.live()) if (this.direct(n, threadId)) this.runtime.cancel(n.id, reason, "stopped");
  }

  stopAwaitingDirect(threadId: string, reason = "Stopped by user"): HandoffView[] {
    this.ready();
    return this.runtime.stopRequester({ threadId }, reason).map(a => this.project(a));
  }

  // ── direct-thread reads ──────────────────────────────────────────────

  activeDirect(threadId: string): boolean {
    this.ready();
    return this.live().some(n => this.direct(n, threadId));
  }

  activeDirectThreads(): Set<string> {
    this.ready();
    const threads = new Set<string>();
    for (const n of this.live()) if (n.assignee.destination.groupId === undefined) threads.add(n.assignee.destination.threadId);
    return threads;
  }

  /** The conversation that assigned the unsettled direct work running in
   * this thread, or undefined when nothing it does is awaited. A teammate
   * still working for a conversation that stopped awaiting it (Stop: its
   * requester node ended, the teammate keeps its process) is nobody's. */
  assignerOf(threadId: string): HandoffView | undefined {
    this.ready();
    for (const n of this.live()) {
      if (!n.parentId || !this.direct(n, threadId)) continue;
      const parent = this.store.get(n.parentId);
      if (parent && !isTerminal(parent)) return this.project(parent);
    }
    return undefined;
  }

  /** Work this conversation handed out that has not settled yet and that
   * comes back to it: a one-way notice is never outstanding, and nothing is
   * once the requesting node ended (a Stop leaves a teammate mid-turn, but
   * its result returns to nobody). */
  outstandingDirect(threadId: string): HandoffView[] {
    this.ready();
    const out: HandoffView[] = [];
    for (const n of this.live()) {
      if (!n.parentId || n.reply === "none") continue;
      const parent = this.store.get(n.parentId);
      if (parent && !isTerminal(parent) && this.direct(parent, threadId)) out.push(view(n, parent));
    }
    return out;
  }

  /** What the work a direct conversation handed out since `since` (ms)
   * came to: the latest root's own ending, and every teammate whose work did
   * not complete (failed, refused, expired, stopped, incomplete). A routine
   * run reads it to end honestly: a run whose teammates failed is not a
   * plain success, and a root the runtime ended without a turn (a relay, a
   * stalled tree) still settles its run. A pure store read. */
  handedOutOutcome(threadId: string, since: number): HandedOutOutcome | null {
    const roots = this.store.all().filter(a => !a.parentId && this.direct(a, threadId) && a.createdAt >= since);
    if (!roots.length) return null;
    const failed: HandedOutOutcome["failed"] = [];
    const handed: NonNullable<HandedOutOutcome["handed"]> = [];
    for (const root of roots) {
      const children = this.store.children(root.id);
      for (const child of children) {
        const threadId = child.assignee.destination.threadId;
        if (threadId && !handed.some((entry) => entry.threadId === threadId)) {
          // 2026-11-06 (owner, the sub-agent list): what the work was and how it ended, for the row under the run.
          const task = briefTitle(child.brief);
          const note = isTerminal(child) ? clip(child.outcomeDetail || child.result || "", 160) : "";
          handed.push({
            botId: child.assignee.botId, threadId, status: child.status,
            ...(task ? { task } : {}),
            ...(child.startedAt !== undefined ? { startedAt: child.startedAt } : {}),
            ...(child.finishedAt !== undefined ? { finishedAt: child.finishedAt } : {}),
            ...(note ? { note } : {}),
          });
        }
        if (child.reply === "none" || !isTerminal(child)) continue;
        if (child.status === "completed") continue;
        // Redone later by the same teammate, and that completed: not a failure.
        if (children.some(later => later.createdAt > child.createdAt && later.assignee.botId === child.assignee.botId && later.status === "completed")) continue;
        failed.push({ botId: child.assignee.botId, outcome: child.outcome ?? child.status, detail: clip(child.outcomeDetail || child.result || "", 300) });
      }
    }
    const root = roots.at(-1)!;
    return {
      root: { status: root.status, ...(root.outcome ? { outcome: root.outcome } : {}), detail: clip(root.outcomeDetail || "", 300), result: root.result },
      failed,
      ...(handed.length ? { handed: handed.slice(0, 5) } : {}),
      pending: roots.some(r => !isTerminal(r)),
    };
  }

  liveEdges(): LiveHandoffEdge[] {
    this.ready();
    return this.runtime.liveEdges().map(edge => ({
      sourceBotId: edge.sourceBotId, targetBotId: edge.targetBotId, state: edge.state === "queued" ? "queued" : "running",
      threadId: edge.threadId, ...(edge.groupId !== undefined ? { groupId: edge.groupId } : {}),
    }));
  }

  /** The turn running in this conversation (a bot's thread or a room
   * thread) is one the next start goes on with (it waits on its work, or
   * runs again), so a shutdown's line that it was cut would be false; that
   * start says what happened instead. */
  continuesAfterRestart(threadId: string): boolean {
    this.ready();
    return this.live().some(n => n.assignee.destination.threadId === threadId && (
      (n.status === "running" && (n.restart !== "rerun" || childrenSince(this.store, n).length > 0)) ||
      ((n.status === "queued" || n.status === "resume") && n.restart === "rerun")));
  }

  // ── the host's schedule ──────────────────────────────────────────────

  note(id: string): string | undefined {
    this.ready();
    const a = this.store.get(id);
    if (!a) return undefined;
    const parent = a.parentId ? this.store.get(a.parentId) : undefined;
    return envelopeNote(composeEnvelope(a, this.host.names(this.project(a), parent && this.project(parent)), parent));
  }

  tick(): void {
    this.ready();
    this.pruneDaily();
    this.runtime.tick();
  }

  /** Terminal trees that finished more than 30 days ago go once a day; a
   * prune that fails is logged and never stops the tick. */
  private pruneDaily(): void {
    const now = this.now();
    if (this.prunedAt !== undefined && now - this.prunedAt < PRUNE_EVERY_MS) return;
    this.prunedAt = now;
    try {
      const removed = this.runtime.prune(now - PRUNE_AFTER_MS);
      if (removed > 0) this.log(`pruned ${removed} assignment rows of trees that finished more than 30 days ago`);
    } catch (error) {
      this.log(`prune failed: ${String(error)}`);
    }
  }

  close(): void {
    this.runtime.close();
  }

  progress(threadId: string): void {
    this.ready();
    for (const n of this.runningRows(threadId)) this.runtime.progress(n.id);
  }

  /** A typed line answers a coordinated child parked on its NEEDS INPUT
   * question; a node parked on the person's cards (a root, or a child whose
   * turn left cards) is answered only through those cards (answerNode), and
   * the typed line starts an ordinary turn instead. */
  answer(threadId: string, text: string): boolean {
    this.ready();
    const parked = this.live().find(n => n.parentId !== undefined && n.status === "needs_input" && !(n.cards && n.cards.length > 0) &&
      n.assignee.destination.threadId === threadId);
    return parked ? this.runtime.answer(parked.id, text) : false;
  }

  awaitingAnswer(threadId: string): boolean {
    this.ready();
    return this.parkedIn(threadId) !== undefined;
  }

  forgetThread(threadId: string): { removed: number; scrubbed: number } {
    this.ready();
    return this.store.forgetThread(threadId);
  }

  /** A settled root of a confidential thread goes whole, with its result
   * (docs/confidential-threads.md): the runtime database keeps no words of
   * a confidential thread at rest. A live one keeps its question and result
   * until it settles; it was recorded without a brief (beginTurn). */
  private forgetSettledConfidential(rows: readonly Assignment[]): void {
    const threads = new Set<string>();
    for (const row of rows) {
      if (row.parentId !== undefined || !isTerminal(row)) continue;
      const threadId = row.assignee.destination.threadId;
      if (threadId && this.isConfidential(threadId)) threads.add(threadId);
    }
    for (const threadId of threads) {
      try {
        this.store.forgetThread(threadId);
      } catch (error) {
        this.log(`confidential thread's settled work not forgotten: ${String(error)}`);
      }
    }
  }

  // ── the TurnRunner the Runtime drives ────────────────────────────────

  private runner(): TurnRunner {
    const host = this.host;
    return {
      validate: (a, parent) => host.validate(view(a, parent), parent && this.project(parent)),
      // DEL-08: one slot past maxConcurrent is reserved for a person message
      // or a status request; automatic work never consumes it. Hard blockers
      // (thread busy, group turn, review hold) still refuse everyone.
      canStart: a => {
        const node = this.project(a);
        if (a.parentId && a.requester.botId && !node.groupId && host.peerConcurrency && node.executions === 0) {
          const running = this.store.children(a.parentId).filter(child => !child.assignee.destination.groupId && child.status === "running");
          if (running.length >= host.peerConcurrency(a.requester.botId)) return "waiting for a teammate slot";
        }
        const slots = host.slotUse?.(node);
        if (slots) {
          return reservedSlotAdmission({
            wake: wakeKind(a),
            usedSlots: slots.used,
            maxSlots: slots.max,
            hardBlocked: slots.hardBlocked,
          });
        }
        return !host.busy(node);
      },
      run: (a, input, signal) => this.run(a, input, signal),
      park: (a, question, restored) => host.park(this.project(a), question, restored),
      remind: (a, question, waitedMs) => host.remind?.(this.project(a), question, waitedMs),
      parkedGone: a => host.parkedGone?.(this.project(a)) === true,
      unparked: (a, reason, defaulted) => host.unparked?.(this.project(a), reason, defaulted),
      reportWaiting: (root, children) => this.publishPeerReport(root, children),
      report: (a, parent) => host.report(view(a, parent), parent && this.project(parent)),
      changed: rows => {
        this.forgetSettledConfidential(rows);
        const groups = new Set<string>();
        const threads = new Set<string>();
        for (const row of rows) {
          const groupId = row.assignee.destination.groupId;
          if (groupId) groups.add(groupId); else threads.add(row.assignee.destination.threadId);
        }
        host.changed(groups, threads);
        if (host.handedOutChanged) {
          const changes = handedOutChanges(rows);
          if (changes.length) host.handedOutChanged(changes);
        }
      },
      names: (a, parent) => host.names(view(a, parent), parent && this.project(parent)),
      // A host without the port knows nothing of what a cut turn did: the
      // runtime then reruns it once, as before.
      outward: a => host.outward ? host.outward(this.project(a)) : [],
    };
  }

  /** One turn: the composed text (a restart note, then the envelope or the
   * resume with its reports) goes to the host as it is; the host's plain
   * outcome comes back typed. */
  private async run(a: Assignment, input: RunInput, signal: AbortSignal): Promise<RunResult> {
    const parent = a.parentId ? this.store.get(a.parentId) : undefined;
    const node = view(a, parent);
    // The host's "resumed" is the requester's resume with its teammates'
    // results, never a rerun after a restart or the turn after an answer:
    // those open with the envelope again (and the restart note first).
    const resumed = input.turn === "resume";
    const settled = input.settled ?? [];
    const asked = input.asked ?? [];
    const root = a.parentId === undefined;
    // A root is the person's own conversation: its later executions carry
    // what the harness knows (a restart, the person's act, a continuation),
    // never an assignment envelope. A resume carries its reports either way.
    // A child that continues after a cap opens with why and where its steps
    // so far are, then its assignment again, as a restart note would.
    // The requester only passed the request on (coordinate_bots relay): the
    // reply goes to the person as it is, without a model turn that would
    // only say it again (perf parity round 5). Anything else to weigh (a
    // failure, a withheld result, a teammate still at work, a room) runs
    // the resume as usual.
    // A question resume, or a resume that carries the person's answer, is
    // never a relay: there is something for the requester itself to read.
    if (resumed && settled.length === 1 && !asked.length && a.answer === undefined && this.host.relay && a.assignee.destination.groupId === undefined &&
      settled.every(child => child.relay && child.status === "completed" && this.readable(child, a, node) === child) &&
      !this.host.validate(node, parent && this.project(parent)) &&
      this.store.children(a.id).every(child => child.reply === "none" || isTerminal(child))) {
      const replies = settled.map(child => view(child, a));
      if (this.host.relay(node, replies)) return { kind: "completed", text: clip(replies.map(r => r.result).join("\n\n"), BRIEF_MAX) };
    }
    // A report cut to its reading budget keeps its whole text in the
    // requester's own conversation, read back with tool_result_read. Every
    // resume shows each settled report again: it is held under its own id,
    // so it takes one entry, the same one each time (review of #5708).
    const host = this.host;
    const hold = (child: Assignment) => host.holdReport
      ? (text: string) => host.holdReport?.(node, text, reportHoldId(child.id))
      : undefined;
    const body = resumed
      ? composeResume(a, this.host.names(node, parent && this.project(parent)),
        settled.map(child => composeReport(this.readable(child, a, node), this.host.names(view(child, a), node), hold(child))),
        asked.map(child => composeQuestion(this.readable(child, a, node), this.host.names(view(child, a), node))))
      : root
        ? composeRootTurn(a, { turn: input.turn === "resume" ? "first" : input.turn, restartNote: "", ...(input.answer !== undefined ? { answer: input.answer } : {}),
          ...(input.continuation ? { continuation: input.continuation } : {}) })
        : input.continuation ? `${continuationLine(input.continuation)}\n${input.envelope}` : input.envelope;
    // A room whose transcript already carries the brief gets the note alone;
    // a resume carries its reports either way.
    const note = resumed || root ? body : envelopeNote(body);
    const evidence = (result: HostTurnResult) => result.evidence ? { evidence: result.evidence } : {};
    const result = await this.host.run(node, resumed, signal,
      { text: `${input.restartNote}${body}`, note: `${input.restartNote}${note}`, restartNote: input.restartNote, turn: input.turn,
        ...(asked.length ? { asked: asked.map(child => child.assignee.botId) } : {}) });
    if (signal.aborted) return { kind: "failed", outcome: "stopped", text: result.text };
    if (result.cap) return { kind: "continue", text: result.text, note: result.cap.note, ...(result.cap.handoffPath ? { handoffPath: result.cap.handoffPath } : {}), ...evidence(result) };
    if (result.cards) return { kind: "needs_input", question: result.cards.question, cards: result.cards.ids, ...evidence(result) };
    if ((!result.ok || !result.text.trim()) && resumed && root && settled.length && !asked.length &&
      !node.groupId && a.origin.kind === "person" && a.origin.source === "chat") {
      this.publishPeerReport(a, settled);
    }
    if (!result.ok) return { kind: "failed", outcome: result.stalled ? "stalled" : "provider_error", text: result.text, ...evidence(result) };
    // A root is the person's own conversation: a NEEDS INPUT line there is a
    // question in the chat, answered by a typed line that starts a new root;
    // only cards park a root. A child's line parks it for the requester.
    const question = root ? undefined : handoffQuestion(result);
    if (question !== undefined) return { kind: "needs_input", question, ...evidence(result) };
    return { kind: "completed", text: result.text, ...evidence(result) };
  }

  // ── small helpers ────────────────────────────────────────────────────

  private live(): Assignment[] {
    return this.store.all({ nonTerminal: true });
  }

  /** The open rows whose turn happens in this thread, still running. */
  private runningRows(threadId: string): Assignment[] {
    return this.store.all({ nonTerminal: true, assigneeThreadId: threadId }).filter(a => a.status === "running");
  }

  private publishPeerReport(root: Assignment, children: Assignment[]): boolean {
    const parent = this.project(root);
    if (!this.host.peerReport || this.isConfidential(parent.threadId) || this.host.validate(parent)) return false;
    const entries = children.map(child => {
      const readable = this.readable(child, root, parent);
      const name = readable === child ? this.host.names(view(child, root), parent).assignee : undefined;
      return { name: name || "Teammate", result: isTerminal(child) ? readable.result : undefined };
    });
    return this.host.peerReport(parent, entries);
  }

  /** The assignment in this thread that is parked on the person's answer. */
  private parkedIn(threadId: string): Assignment | undefined {
    return this.live().find(n => n.status === "needs_input" && n.assignee.destination.threadId === threadId);
  }

  private direct(a: Assignment, threadId: string): boolean {
    return a.assignee.destination.groupId === undefined && a.assignee.destination.threadId === threadId;
  }

  /** A settled child's report as its requester may read it: a route or
   * membership that no longer admits it withholds the words (the host's
   * validate decides, as it did for the chip), and only the reason travels. */
  private readable(child: Assignment, parent: Assignment, parentView: HandoffView): Assignment {
    const problem = this.host.validate(view(child, parent), parentView);
    if (!problem) return child;
    const { evidence: _evidence, question: _question, ...rest } = child;
    return { ...rest, result: `${child.question === undefined ? "Result" : "Question"} withheld: ${problem}` };
  }

  private project(a: Assignment): HandoffView {
    return view(a, a.parentId ? this.store.get(a.parentId) : undefined);
  }
}

/** The id a long report is held under in its requester's conversation: its
 * assignment's own id, in the shape tool_result_read takes ("r-" and a
 * UUID). Undefined for an id of another shape (an imported legacy row). */
function reportHoldId(assignmentId: string): string | undefined {
  return /^[0-9a-f-]{36}$/.test(assignmentId) ? `r-${assignmentId}` : undefined;
}

function reportOfHoldId(id: string): string | undefined {
  return /^r-[0-9a-f-]{36}$/.test(id) ? id.slice(2) : undefined;
}
