// Grouping a transcript's steps into one row per stretch of work.
//
// A bot working through a task emits one row per tool call, and a long
// stretch of them buries the thing you actually came to read: what the bot
// SAID. Every step between two visible messages (running, finished or
// failed) folds into a single group that names the work; every text the bot
// writes is a bubble of its own and breaks the group, so the bot's words
// always separate one group from the next (#4437).
import { isBusyElsewhereWait } from "@/lib/turn-tail";
import type { Message } from "@/state/store";
import { activeLocale, t } from "@/lib/i18n";
import { autoWorkerNotice, photoModelLine } from "@/lib/auto-model";
import { limitFailoverRowText } from "@/lib/limit-failover";
import { failedTurnCause } from "../../shared/failed-turn";
import { isStoppedTurnName } from "../../shared/client-cancel";
import { localDay } from "@/lib/transcript-derivations";
import { CAPACITY_WAIT_NOTICE, SANDBOX_WAKE_NOTICE, SANDBOX_WAKE_TIMEOUT_NOTICE, type SandboxWakeLine } from "../../shared/sandbox-wake";
import { isFailedTeammateStep } from "@/lib/step-label";
import { formatElapsed } from "@/lib/working-time";
import { ONE_PASSWORD_WAITING } from "../../shared/credential-vault";
import { HOST_CONTROL_NOTICE } from "../../shared/host-control";
import { isQuietWorkspaceLine, parseWorkspaceLine, workspaceLineWords, type WorkspaceLine } from "../../shared/workspace-line";
import { isTechnicalNoticeName } from "../../shared/chat-notices";
import { machineTurnLineWords, type MachineTurnLine } from "../../shared/machine-turn-line";
import type { LocaleKey } from "@/locales";
import type { SoloGoalLine, SoloGoalLineStatus } from "../../shared/solo-goal-line";
import type { LearnedSkillLine } from "../../shared/learned-skill-line";
import type { FinishUntilLine, FinishUntilLineStatus } from "../../shared/finish-until-line";

export type ActivityTranscriptItem =
  | { kind: "message"; message: Message; /** who asked, on a lone step of a burst */ askedBy?: string }
  /** one stretch of work: tool steps, in order; the bot's words between two
   * stretches are bubbles of their own (#4437). `elapsedMs` is how long the
   * bot worked, when it is known; `closed`: the bot wrote after it, so this
   * stretch is over even while its turn still runs. `askedBy`: step id to
   * the person who asked, so the label sits on that step's row. */
  | { kind: "run"; id: string; messages: Message[]; elapsedMs?: number; closed?: true; toolCard?: true; cardStartedAt?: number; askedBy?: Readonly<Record<string, string>> }
  /** Files a bot sent as separate messages of one reply, drawn as one gallery. */
  | { kind: "files"; id: string; messages: Message[] };

export type TranscriptItem = ActivityTranscriptItem;

/** A status row rather than a tool step: `recovery:` when automatic recovery
 * changes this conversation's engine, `notice:` when the engine runs another
 * model than the saved one, `stopped:` when the person or the client stopped
 * the turn. All three must remain visible and are never folded. */
export function statusActivity(message: Message): { kind: "recovery" | "notice" | "stopped" | "team"; text: string } | null {
  const name = message.kind === "activity" ? message.tool?.name : undefined;
  const roomLimit = message.kind === "activity" ? message.tool?.roomReplyLimit : undefined;
  if (roomLimit !== undefined) return { kind: "notice", text: t("chat.roomReplyLimit", { limit: String(roomLimit) }) };
  // #4901: a Heavy run's row (the Team of Experts), drawn by HeavyTeamRow; the name is its fallback line
  if (message.kind === "activity" && message.tool?.team) return { kind: "team", text: name ?? "" };
  // 2026-10-18: the bot left a provider the organization no longer offers
  // (shared/offered-engines.ts), in the reader's language.
  const move = message.kind === "activity" ? message.tool?.engineMove : undefined;
  if (move) return { kind: "notice", text: t("model.org.engineMoved", { from: move.from, to: move.to }) };
  // 2026-10-19: a usage limit sent the turn to another engine, or it came
  // back (shared/limit-failover.ts), in the reader's language.
  const limit = message.kind === "activity" ? message.tool?.limitFailover : undefined;
  if (limit && message.tool) return { kind: "recovery", text: limitFailoverRowText({ name: message.tool.name, limitFailover: limit }) };
  // 2026-10-21: a request ran on the engine that had its connector, in the
  // reader's language. The switch is retired (#3356); stored lines still render.
  const switched = message.kind === "activity" ? message.tool?.connectorSwitch : undefined;
  if (switched) return { kind: "notice", text: t("chat.connectorSwitch", { engine: switched.engine, connector: switched.connector }) };
  // #3400: a learning decided in the Knowledge tab, or the daily reminder
  // of the learnings that wait (shared/learned-skill-line.ts).
  const learned = message.kind === "activity" ? message.tool?.learnedSkill : undefined;
  if (learned) return { kind: "notice", text: learnedSkillLineLocalized(learned) };
  // #1372: a 1:1 goal's status (server/solo-goal.ts), in the reader's language.
  const goal = message.kind === "activity" ? message.tool?.soloGoal : undefined;
  if (goal) return { kind: "notice", text: soloGoalLineLocalized(goal) };
  // #1329: a "do not finish until" check (relaunch x/N, met, bound), in the reader's language.
  const finish = message.kind === "activity" ? message.tool?.finishUntil : undefined;
  if (finish) return { kind: "notice", text: finishUntilLineLocalized(finish) };
  if (name?.startsWith("recovery:")) return { kind: "recovery", text: name.slice("recovery:".length).trim() };
  // The Kubernetes cluster of the server environments is starting
  // (server/sandbox/sandbox-k8s-wake.ts): the server's fixed rows, in the person's language.
  if (name === CAPACITY_WAIT_NOTICE) return null;
  if (name === SANDBOX_WAKE_NOTICE) {
    const wake = message.kind === "activity" ? message.tool?.sandboxWake : undefined;
    // Live wait: StatusActivityRow draws it while the turn works. Interrupted
    // (turn over before ready) leaves the chat (D-20261130-041); ready and
    // timeout still say how the wait ended.
    if (!wake) return { kind: "notice", text: t("chat.sandboxWakingAsleep") };
    if (wake.endedAt === undefined || wake.outcome === "interrupted") return null;
    return { kind: "notice", text: sandboxWakeLineText(wake, Date.now()) };
  }
  if (name === SANDBOX_WAKE_TIMEOUT_NOTICE) return { kind: "notice", text: t("chat.sandboxWakeTimeout") };
  // A fill reads 1Password, which may ask the person first (parité R10).
  if (name === ONE_PASSWORD_WAITING) return { kind: "notice", text: t("vault.onePassword.waiting") };
  // A bot took this computer's own screen (shared/host-control.ts).
  if (name === HOST_CONTROL_NOTICE) return { kind: "notice", text: t("hostControl.notice") };
  // #6019: a turn waiting on, or failing on, a person's computer.
  const machineTurn = message.kind === "activity" ? message.tool?.machineTurn : undefined;
  if (machineTurn) return { kind: "notice", text: machineTurnLineLocalized(machineTurn) };
  // Auto changed where the bot works (shared/workspace-line.ts).
  const workspace = parseWorkspaceLine(name);
  if (workspace) return { kind: "notice", text: workspaceLineText(workspace) };
  if (name?.startsWith("notice:")) {
    // Auto's worker row reads in the person's language (src/lib/auto-model.ts).
    // The bot's photo model answered this turn, in the person's language too.
    if (message.autoModel?.reason === "photos") return { kind: "notice", text: photoModelLine(message.autoModel) };
    if (message.autoModel?.role === "worker") return { kind: "notice", text: autoWorkerNotice(message.autoModel) };
    return { kind: "notice", text: name.slice("notice:".length).trim() };
  }
  if (name && isStoppedTurnName(name)) return { kind: "stopped", text: name.slice("stopped:".length).trim() };
  return null;
}

/** #3400: a learned-skill line in the reader's language. */
export function learnedSkillLineLocalized(line: LearnedSkillLine): string {
  if (line.event === "waiting") {
    return line.count === 1 ? t("chat.learnedSkill.waitingOne") : t("chat.learnedSkill.waitingMany", { count: String(line.count) });
  }
  if (line.outcome === "declined") return t("chat.learnedSkill.declined", { name: line.name });
  return t(line.action === "update" ? "chat.learnedSkill.updated" : "chat.learnedSkill.enabled", { name: line.name });
}

/** #3296: the live "environment is starting" row in the reader's language:
 * what the turn waits for, since when (the time of day and how long), and
 * how it ended. */
export function sandboxWakeLineText(line: SandboxWakeLine, now: number): string {
  const since = new Date(line.since).toLocaleTimeString(activeLocale(), { hour: "2-digit", minute: "2-digit" });
  if (line.endedAt !== undefined) {
    if (line.outcome === "timeout") return t("chat.sandboxWakeTimeout");
    if (line.outcome === "interrupted") return t("chat.sandboxWake.interrupted", { since });
    return t("chat.sandboxWake.ready", { elapsed: formatElapsed(line.endedAt - line.since) });
  }
  const elapsed = formatElapsed(now - line.since);
  if (line.waitingFor === "capacity") return t("chat.globalTurns", { elapsed });
  return line.waitingFor === "environment"
    ? t("chat.sandboxWake.environment", { since, elapsed })
    : t("chat.sandboxWake.cluster", { since, elapsed });
}

/** #3296: the live row of a wait that is not over keeps counting while its
 * turn works, whatever came after it; the server ends it. */
export function sandboxWakeLiveLine(message: Message, busy: boolean): SandboxWakeLine | null {
  if (!busy || message.kind !== "activity" || (message.tool?.name !== SANDBOX_WAKE_NOTICE && message.tool?.name !== CAPACITY_WAIT_NOTICE)) return null;
  const line = message.tool.sandboxWake;
  return line && line.endedAt === undefined ? line : null;
}

/** QA 0.8.66 F1: the "environment is starting" row of a turn still waiting
 * on it (busy, and nothing came after the row) counts its seconds, so a cold
 * start never reads as a silent chat. Null when the row is not that notice
 * or the wait is over. A live row (#3296) is drawn by sandboxWakeLineText. */
export function sandboxWakeElapsed(message: Message, transcript: readonly Message[], busy: boolean, now: number): number | null {
  if (!busy || message.kind !== "activity" || message.tool?.name !== SANDBOX_WAKE_NOTICE) return null;
  if (message.tool.sandboxWake) return null;
  const index = transcript.findIndex((m) => m.id === message.id);
  if (index < 0 || index !== transcript.length - 1) return null;
  if (typeof message.at !== "number" || !Number.isFinite(message.at)) return null;
  return Math.max(0, Math.floor((now - message.at) / 1000));
}

const SOLO_GOAL_KEYS: Record<SoloGoalLineStatus, LocaleKey> = {
  none: "chat.soloGoal.none", working: "chat.soloGoal.working", blocked: "chat.soloGoal.blocked",
  stopped: "chat.soloGoal.stopped", completed: "chat.soloGoal.completed", paused: "chat.soloGoal.paused",
};

/** A 1:1 goal's status row in the reader's language (shared/solo-goal-line.ts). */
export function soloGoalLineLocalized(line: SoloGoalLine): string {
  const text = t(SOLO_GOAL_KEYS[line.status] ?? "chat.soloGoal.stopped", { goal: line.goal ?? "", rounds: String(line.rounds ?? 0) });
  return line.detail && (line.status === "completed" || line.status === "blocked") ? `${text} (${line.detail})` : text;
}

const FINISH_UNTIL_KEYS: Record<FinishUntilLineStatus, LocaleKey> = {
  relaunch: "chat.finishUntil.relaunch", met: "chat.finishUntil.met", blocked: "chat.finishUntil.blocked",
  limit: "chat.finishUntil.limit", stopped: "chat.finishUntil.stopped",
};

/** A "do not finish until" row in the reader's language (shared/finish-until-line.ts). */
export function finishUntilLineLocalized(line: FinishUntilLine): string {
  const text = t(FINISH_UNTIL_KEYS[line.status] ?? "chat.finishUntil.stopped", {
    condition: line.condition, round: String(line.round ?? 0), max: String(line.max ?? 0),
  });
  return line.detail && (line.status === "met" || line.status === "blocked") ? `${text} (${line.detail})` : text;
}

/** "Sur ton ordinateur", or "Passé sur Infonuagique : ton ordinateur est
 * hors ligne" when Auto could not work where it wanted (shared/workspace-line.ts). */
export function workspaceLineText(line: WorkspaceLine): string {
  return workspaceLineWords(line, (key, vars) => t(key as LocaleKey, vars));
}

/** #6019: a computer-turn notice in the reader's language. */
export function machineTurnLineLocalized(line: MachineTurnLine): string {
  return machineTurnLineWords(line, (key, vars) => t(key as LocaleKey, vars));
}

/** A status row the thread keeps but never draws: a technical notice
 * (shared/chat-notices.ts, the list iOS reads too: Auto's pick, the
 * Workspace line, an automatic recovery, a stored engine notice such as an
 * MCP server skipped) and the "On your computer" Workspace line
 * (shared/workspace-line.ts isQuietWorkspaceLine). A Data receipt is the
 * person's result. Older rows store the card title as the tool name, and
 * that title can start with "notice:". */
export function isHiddenStatusActivity(message: Message): boolean {
  if (message.kind !== "activity") return false;
  if (message.dataResult) return false;
  const name = message.tool?.name;
  // A usage-limit switch and the return after it are transparent (2026-10-29):
  // rows stored before as `recovery:` lines are left out too; a wait stays.
  const limit = message.tool?.limitFailover?.kind;
  // the wait on a busy member speaks through the working line (turn-tail.ts)
  if (isBusyElsewhereWait(message)) return true;
  // D-20261130-041: an interrupted server-environment wait stays in the
  // server log only; older stored interrupted rows leave the chat too.
  if (name === SANDBOX_WAKE_NOTICE && message.tool?.sandboxWake?.outcome === "interrupted") return true;
  return isQuietWorkspaceLine(name) || isTechnicalNoticeName(name) || limit === "switched" || limit === "back";
}

/** Recovery changes this conversation's engine and must remain visible. */
export function isRecoveryActivity(message: Message): boolean {
  return statusActivity(message)?.kind === "recovery";
}

export function isStatusActivity(message: Message): boolean {
  // An open sandbox-wake row (no end yet) is still a status row so
  // StatusActivityRow can draw the live wait while the turn works; once the
  // turn is over it draws nothing (D-20261130-041).
  if (message.kind === "activity" && (message.tool?.name === SANDBOX_WAKE_NOTICE || message.tool?.name === CAPACITY_WAIT_NOTICE)) return true;
  return statusActivity(message) !== null;
}

/** A stop the person asked for. It is not a failure row in the chat. */
export function isTurnStoppedNotice(message: Message): boolean {
  const name = message.kind === "activity" ? message.tool?.name : undefined;
  return name?.replace(/^error:\s*/, "").trim() === "turn stopped";
}

/** A tool the bot ran: an activity row with a tool, whether it is running,
 * finished or failed. Not a bot⇄bot or opened-thread chip (those are
 * navigation, not work), a status row, or a failed turn (that renders as an
 * error). One definition for every reader that must agree on what a step
 * is: the fold below and a call's record (call-record.ts). */
export function isToolStep(message: Message): message is Message & { tool: NonNullable<Message["tool"]> } {
  const tool = message.tool;
  if (message.kind !== "activity" || !tool) return false;
  if (message.comm || message.threadRef || message.dataResult || isStatusActivity(message)) return false;
  return failedTurnCause(tool.name) === null;
}

/** Calls use the card; requests, navigation and notices keep their own rows. */
function isCardToolStep(message: Message): message is Message & { tool: NonNullable<Message["tool"]> } {
  return message.role === "bot" && isToolStep(message) && !message.inputRequest && !message.sendReceipt &&
    !message.tool.roleNotice && message.parallelTask?.role !== "card" && !isFailedTeammateStep(message);
}

/** Select the live turns and the latest other turn on the full branch.
 * Older transcripts fall back to a stretch after the person's message. */
export function recentToolSteps(messages: readonly Message[], liveTurns: ReadonlySet<string>): (message: Message) => boolean {
  const tailIndex = messages.findLastIndex((message) => message.role === "bot" &&
    (!message.turnId || !liveTurns.has(message.turnId)) && (message.kind === "text" || isCardToolStep(message)));
  const turnId = messages[tailIndex]?.turnId;
  const legacyIds = new Set<string>();
  if (!turnId) {
    for (let i = tailIndex; i >= 0; i--) {
      const message = messages[i]!;
      if (message.role === "user" && !message.steered) break;
      if (!message.turnId && isCardToolStep(message)) legacyIds.add(message.id);
    }
  }
  return (message) => isCardToolStep(message) && (message.turnId
    ? message.turnId === turnId || liveTurns.has(message.turnId)
    : legacyIds.has(message.id));
}

/** One stretch of a turn's work behind one row, and how long it took.
 * `closed`: the bot wrote a text of the same turn after it, so the
 * stretch is over even while the turn still runs. */
type TurnFold = { startedAt: number; elapsedMs: number; messages: Message[]; closed: boolean };

/** A person's chat draws every text the bot writes during a turn as its own
 * bubble, in order, from the moment it is written and after the turn ends
 * (#4437: "C'est un message ultra pertinent"). Only the work folds: each
 * stretch of steps between two of the bot's texts (or between the person's
 * message and the bot's first text) goes behind one row at its place, so
 * the Working group holds tool calls and never the bot's words. A failed
 * step stays where it was (a failed hand-off is why no answer came). */
function chatTurnFolds(messages: Message[], toolCard: (message: Message) => boolean): { byAnchorId: Map<string, TurnFold>; hiddenIds: Set<string> } {
  const byAnchorId = new Map<string, TurnFold>();
  const hiddenIds = new Set<string>();
  // the newest text each turn wrote: a stretch before it is over
  const lastText = new Map<string, number>();
  messages.forEach((message, index) => {
    if (message.role === "bot" && message.kind === "text" && message.turnId) lastText.set(message.turnId, index);
  });
  let stretch: Message[] = [];
  let lastIndex = 0;
  let startedAt = 0;
  let previous: Message | undefined;
  const close = (next?: Message) => {
    const first = stretch[0];
    if (!first) return;
    const last = stretch.at(-1)!;
    const closed = first.turnId !== undefined
      ? (lastText.get(first.turnId) ?? -1) > lastIndex
      : next?.role === "bot" && next.kind === "text";
    const endedAt = next !== undefined && next.turnId === first.turnId ? next.at : last.at + (last.tool?.durationMs ?? 0);
    byAnchorId.set(first.id, { startedAt, elapsedMs: Math.max(0, endedAt - startedAt), messages: stretch, closed });
    for (const message of stretch) hiddenIds.add(message.id);
    stretch = [];
  };
  messages.forEach((message, index) => {
    // "On your computer" is stored for the server, never drawn: it splits nothing
    if (isHiddenStatusActivity(message)) return;
    const card = toolCard(message);
    const work = card || (message.turnId !== undefined && isToolStep(message) && message.tool.ok !== false);
    if (!work) {
      close(message);
    } else {
      const anchor = stretch[0];
      if (anchor && (anchor.turnId !== message.turnId || toolCard(anchor) !== card || (card && !sameBurst(anchor, message, true)))) close(message);
      if (!stretch.length) {
        // the stretch starts with what came just before it in this turn,
        // or with the person's message that started the turn
        const from = previous && (previous.role === "user" || previous.turnId === message.turnId) ? previous.at : message.at;
        startedAt = Math.min(from, message.at);
      }
      stretch.push(message);
      lastIndex = index;
    }
    previous = message;
  });
  close();
  return { byAnchorId, hiddenIds };
}

/** How long a stretch of steps ran: from the first start to the last end.
 * Undefined while a step still runs or when nothing says. */
function stepSpan(messages: Message[]): number | undefined {
  const steps = messages.filter((message) => isToolStep(message));
  if (!steps.length || steps.some((step) => step.tool?.ok === undefined)) return undefined;
  const start = Math.min(...steps.map((step) => step.at));
  const end = Math.max(...steps.map((step) => step.at + (step.tool?.durationMs ?? 0)));
  const span = end - start;
  if (span >= 1_000) return span;
  // steps stamped at the same moment: their own durations, added up
  let total = 0;
  for (const step of steps) {
    const ms = step.tool?.durationMs;
    if (ms === undefined) return span > 0 ? span : undefined;
    total += ms;
  }
  return total;
}

/** A received hand-off (`Asked by <name>`, server noteIncomingHandoff).
 * It names who asked. It is not work, and it must not split the steps of
 * that burst. An outgoing "Sent to" receipt and an opened-thread chip do. */
const ASKED_BY_NAME = /^Asked by(?: (.*))?$/;

function burstAsker(message: Message): { name: string } | null {
  if (message.kind !== "activity" || message.roomRequest || !message.threadRef || !message.tool?.handoffId) return null;
  const match = ASKED_BY_NAME.exec(message.tool.name ?? "");
  if (!match) return null;
  const stamped = match[1]?.trim() ?? "";
  return { name: message.from?.name?.trim() || stamped };
}

/** Steps of one burst stay one stretch: same speaker, same local day, and,
 * in a person's chat, the same turn. */
function sameBurst(anchor: Message, message: Message, foldTurns: boolean): boolean {
  if (anchor.role !== message.role || anchor.from?.botId !== message.from?.botId || localDay(anchor.at) !== localDay(message.at)) return false;
  return !(foldTurns && anchor.turnId !== message.turnId);
}

/** Who asked for each step. A receipt claims the steps already open; one
 * that arrives first claims the steps that follow, until the burst ends. */
function askersInBurst(messages: Message[], foldTurns: boolean, toolCard: (message: Message) => boolean): Map<string, string> {
  const asked = new Map<string, string>();
  let open: string[] = [];
  let pending: string | undefined;
  let anchor: Message | undefined;
  const boundary = () => {
    open = [];
    pending = undefined;
    anchor = undefined;
  };
  for (const message of messages) {
    if (isHiddenStatusActivity(message)) continue;
    const asker = burstAsker(message);
    if (asker) {
      const unassigned = open.filter((id) => !asked.has(id));
      if (unassigned.length) {
        if (asker.name) for (const id of unassigned) asked.set(id, asker.name);
        pending = undefined;
      } else if (asker.name) pending = asker.name;
      continue;
    }
    if (isToolStep(message) && foldTurns && message.tool.ok === false && !toolCard(message)) {
      if (pending) asked.set(message.id, pending);
      boundary();
      continue;
    }
    if (isToolStep(message)) {
      if (anchor && !sameBurst(anchor, message, foldTurns)) boundary();
      anchor ??= message;
      if (pending) asked.set(message.id, pending);
      open.push(message.id);
      continue;
    }
    boundary();
  }
  return asked;
}

/** Pull the burst's receipts out from between its steps and emit them after
 * the steps, still in order, so the steps join and the request line can
 * still count them. */
function liftBurstReceipts(messages: Message[], foldTurns: boolean, toolCard: (message: Message) => boolean): Message[] {
  const out: Message[] = [];
  let tools: Message[] = [];
  let receipts: Message[] = [];
  const flush = () => {
    if (!tools.length && !receipts.length) return;
    out.push(...tools, ...receipts);
    tools = [];
    receipts = [];
  };
  for (const message of messages) {
    if (isHiddenStatusActivity(message)) {
      if (tools.length || receipts.length) tools.push(message);
      else out.push(message);
      continue;
    }
    if (burstAsker(message)) {
      receipts.push(message);
      continue;
    }
    if (isToolStep(message) && !(foldTurns && message.tool.ok === false && !toolCard(message))) {
      const anchor = tools.find(isToolStep);
      if (anchor && !sameBurst(anchor, message, foldTurns)) flush();
      tools.push(message);
      continue;
    }
    flush();
    out.push(message);
  }
  flush();
  return out;
}

function askedByRecord(steps: readonly Message[], asked: ReadonlyMap<string, string>): Record<string, string> | undefined {
  const record: Record<string, string> = {};
  for (const step of steps) {
    const name = asked.get(step.id);
    if (name) record[step.id] = name;
  }
  return Object.keys(record).length ? record : undefined;
}

function sameFileCard(left: Message, right: Message): boolean {
  return Boolean(left.turnId) && left.turnId === right.turnId
    && (left.from?.botId ?? "") === (right.from?.botId ?? "")
    && localDay(left.at) === localDay(right.at);
}

/** A bot line that is only files: no words, no audio, no special row. A delivery
 * that is not ready stays on its own so it does not hide files that are. */
function isFilesOnly(message: Message): boolean {
  if (message.role !== "bot" || message.kind !== "text") return false;
  if ((message.text ?? "").trim()) return false;
  if (!message.attachments?.length) return false;
  if (message.attachments.some((attachment) => attachment.kind === "audio")) return false;
  if (message.video || message.png || message.widget || message.app || message.relayedFrom) return false;
  if (message.attachmentDelivery && message.attachmentDelivery.status !== "ready") return false;
  return true;
}

/** A progress sentence between two file messages of one reply. It stays a
 * bubble. It does not close the card, and it does not become a file. */
function isProgressBetweenFiles(lead: Message, message: Message): boolean {
  if (message.role !== "bot" || message.kind !== "text") return false;
  if (!(message.text ?? "").trim()) return false;
  if (message.attachments?.length) return false;
  if (isToolStep(message)) return false;
  if (message.video || message.png || message.widget || message.app || message.relayedFrom) return false;
  return sameFileCard(lead, message);
}

/** Another file of this card still comes after `from`, with only progress
 * sentences between. A reaction, another turn, or any other row ends the card. */
function laterFileOfCard(messages: readonly Message[], from: number, lead: Message): boolean {
  for (let index = from; index < messages.length; index += 1) {
    const message = messages[index]!;
    if (isFilesOnly(message)) {
      if (message.reactions?.length) return false;
      return sameFileCard(lead, message);
    }
    if (isProgressBetweenFiles(lead, message)) continue;
    return false;
  }
  return false;
}

function group(messages: Message[], foldTurns: boolean, toolCard: (message: Message) => boolean = () => false): TranscriptItem[] {
  const asked = askersInBurst(messages, foldTurns, toolCard);
  const ordered = liftBurstReceipts(messages, foldTurns, toolCard);
  const items: TranscriptItem[] = [];
  const folds = foldTurns
    ? chatTurnFolds(ordered, toolCard)
    : { byAnchorId: new Map<string, TurnFold>(), hiddenIds: new Set<string>() };
  const messageItem = (message: Message): TranscriptItem => {
    const name = isToolStep(message) ? asked.get(message.id) : undefined;
    return name ? { kind: "message", message, askedBy: name } : { kind: "message", message };
  };
  let run: Message[] = [];
  let files: Message[] = [];
  const flushFiles = () => {
    if (foldTurns && files.length > 1) {
      items.push({ kind: "files", id: `files:${files[0]!.id}`, messages: files });
    } else {
      for (const message of files) items.push(messageItem(message));
    }
    files = [];
  };
  const flushRun = () => {
    // one step on its own is cheaper to read than a fold that hides it
    if (run.length > 1) {
      const record = askedByRecord(run, asked);
      items.push({ kind: "run", id: `run:${run[0].id}`, messages: run, elapsedMs: stepSpan(run), ...(record ? { askedBy: record } : {}) });
    } else {
      for (const message of run) items.push(messageItem(message));
    }
    run = [];
  };
  const flush = () => {
    flushFiles();
    flushRun();
  };
  const join = (message: Message) => {
    const first = run[0];
    if (
      first &&
      (first.role !== message.role ||
        first.from?.botId !== message.from?.botId ||
        localDay(first.at) !== localDay(message.at))
    ) {
      flush();
    }
    run.push(message);
  };
  for (let index = 0; index < ordered.length; index += 1) {
    const message = ordered[index]!;
    // "On your computer" is stored for the server, never drawn.
    if (isHiddenStatusActivity(message)) continue;
    const fold = folds.byAnchorId.get(message.id);
    if (fold) {
      flush();
      const record = askedByRecord(fold.messages, asked);
      items.push({ kind: "run", id: `run:${fold.messages[0]!.id}`, messages: fold.messages, elapsedMs: fold.elapsedMs, ...(fold.closed ? { closed: true } : {}), ...(toolCard(message) ? { toolCard: true, cardStartedAt: fold.startedAt } : {}), ...(record ? { askedBy: record } : {}) });
      continue;
    }
    if (folds.hiddenIds.has(message.id)) continue;
    if (isToolStep(message)) {
      flushFiles();
      join(message);
      continue;
    }
    if (foldTurns && isFilesOnly(message)) {
      if (run.length) flushRun();
      if (message.reactions?.length) flushFiles();
      const lead = files[0];
      if (lead && !sameFileCard(lead, message)) flushFiles();
      files.push(message);
      continue;
    }
    // Same turn and sender: hold the files already seen, draw the sentence,
    // and let the later file join the same card. Each file keeps its message.
    const held = files[0];
    if (held && isProgressBetweenFiles(held, message) && laterFileOfCard(ordered, index + 1, held)) {
      if (run.length) flushRun();
      items.push(messageItem(message));
      continue;
    }
    flush();
    items.push(messageItem(message));
  }
  flush();
  return items;
}

export function groupActivityRuns(messages: Message[]): ActivityTranscriptItem[] {
  return group(messages, false);
}

export function groupTranscript(messages: Message[], toolCard?: (message: Message) => boolean): TranscriptItem[] {
  return group(messages, true, toolCard);
}

const MAX_NAMES = 3;

/** The tooltip of a group: how many steps and which tools did them. */
export function describeRun(messages: Message[]): string {
  const counts = new Map<string, number>();
  const steps = messages.filter((message) => isToolStep(message));
  for (const message of steps) {
    const name = message.tool?.name ?? "";
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const names = [...counts].map(([name, count]) => (count > 1 ? `${name} ×${count}` : name));
  const shown = names.slice(0, MAX_NAMES).join(", ");
  const rest = names.length > MAX_NAMES ? ` ${t("chat.run.more", { count: names.length - MAX_NAMES })}` : "";
  return t("chat.run.steps", { count: steps.length, tools: `${shown}${rest}` });
}
