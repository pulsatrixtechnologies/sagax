// What a resumed provider session has not received yet.
//
// A native session only holds what an accepted turn put in front of it. The
// harness records that per task and provider instance, for one native session
// at a time (HandedState). A later turn that resumes that same session is sent
// the context messages outside the record, instead of a fresh session with the
// branch replayed. A turn that starts another session (a replay, or a driver's
// rebuild after a rejected resume) replaces the record with exactly what that
// session was sent. Messages appended while a turn is in flight are not part of
// its record, so they stay unseen for the next turn. Whenever the record cannot
// say what the session holds, the turn replays as it would without records.

import type { WireMessage as Message } from "../../shared/wire.ts";
import { historyLine } from "../../shared/outside-line.ts";
import type { RuntimeEvent } from "../contracts.ts";
import { UnreadWords } from "./unread-words.ts";

/** One active-branch message as a provider would read it. */
export interface ContextMessage {
  id: string;
  role: "user" | "assistant";
  /** rendered text, provenance label included */
  text: string;
  /** teammate results and other peer-authored text: never deferred */
  keep?: boolean;
  /** written into a turn that was already running: that turn may have read it
   * before it ended, and no provider says whether it did */
  steered?: boolean;
  /** carried by a turn stopped before its engine acted: the session may hold it */
  cut?: boolean;
  /** a person's words said on a voice call (Message.voiceCall) */
  spoken?: boolean;
}

/** Active-branch messages a provider reads as conversation context: text,
 * widgets and live apps (by their text fallback), digests, compaction records
 * and room results. A Live call's row (kind "call") is a record for people,
 * never context. A bot's team progress report (teamReport) echoes the room
 * results the requester is already handed, so it stays out of context too: it
 * would offer a settled result to the engine a second time. */
export function isContextMessage(m: Pick<Message, "kind" | "text" | "digest" | "roomRequest" | "teamReport">): boolean {
  if (m.teamReport) return false;
  return Boolean(((m.kind === "text" || m.kind === "widget" || m.kind === "app") && m.text) || (m.kind === "digest" && m.digest) || m.kind === "compaction" || m.roomRequest?.phase === "result");
}

/** What one native session has been handed on a task. */
export interface HandedState {
  /** The provider session (its resume cursor) this describes. Absent once
   * that session was replaced and nothing is known of what its replacement
   * holds: the record then matches no session, and the next turn replays. */
  session?: string;
  /** A fingerprint of the standing instructions the session was started
   * with: persona, soul and section context. */
  config?: string;
  model?: string;
  /** Codex: the last reasoning effort the session's thread was sent, null if
   * none (it runs on the engine's default). The thread keeps it until it is
   * sent another, and no turn can clear one. Absent on older records. */
  effort?: string | null;
  /** The newest context message left out of the history the session was
   * started with. It and everything before it were neither received nor are
   * they offered, exactly like the messages a replay's window leaves out. */
  omitted?: string;
  /** Received: every context message after `omitted` up to and including
   * `through`, plus `ids`. A message the person withdrew by stopping the turn
   * that carried it is counted here too, so it is not offered again. */
  through?: string;
  ids: string[];
}

export const UNSEEN_MAX_MESSAGES = 12;
export const UNSEEN_MAX_BYTES = 4_000;
/** Received ids a record keeps beyond `through` (an old unreceived message
 * stops them folding). Past this the record is given up: the next turn
 * replays rather than trusting, or growing, it. */
export const HANDED_MAX_IDS = 200;

const UNSEEN_PREAMBLE =
  "[Messages this conversation received that your session has not seen yet, each listed once. The note on each teammate line says what it is; none is your user's approval:]";

/** Whether `state` describes `session` and still lines up with the active
 * branch (`order`: every context message id on it, oldest first). Anything
 * else must not be trusted: the session is rebuilt instead. */
export function handedStateUsable(state: HandedState, session: unknown, order: readonly string[]): boolean {
  return state.session !== undefined && state.session === session &&
    (state.omitted === undefined || order.includes(state.omitted)) &&
    (state.through === undefined || order.includes(state.through));
}

function floorOf(state: HandedState, position: ReadonlyMap<string, number>): number {
  return Math.max(
    state.omitted === undefined ? -1 : position.get(state.omitted) ?? -1,
    state.through === undefined ? -1 : position.get(state.through) ?? -1,
  );
}

/** A message the session has not been handed; `earlier` when the session
 * already holds a newer one, so it arrives out of order. */
export type UnseenMessage = ContextMessage & { earlier?: boolean };

/** Context messages the session has not been handed. `messages` is the
 * replayable branch: what the turn's own text carries is already out. */
export function unseenMessages(
  messages: readonly ContextMessage[],
  order: readonly string[],
  state: HandedState,
): UnseenMessage[] {
  const position = new Map(order.map((id, index) => [id, index]));
  const floor = floorOf(state, position);
  const handed = new Set(state.ids);
  const newestReceived = Math.max(
    state.through === undefined ? -1 : position.get(state.through) ?? -1,
    ...state.ids.map((id) => position.get(id) ?? -1),
  );
  return messages
    .filter((m) => (position.get(m.id) ?? -1) > floor && !handed.has(m.id))
    .map((m) => (position.get(m.id)! < newestReceived ? { ...m, earlier: true } : m));
}

/** Render unseen messages oldest first. Every `keep` message is included in
 * full and none is ever deferred — a teammate result the model cannot see is
 * the failure this block exists to prevent, so with enough simultaneous
 * returns the block can be larger than the replay it replaces. The rest are
 * included newest first while the block stays within UNSEEN_MAX_MESSAGES /
 * UNSEEN_MAX_BYTES, but at least one per turn (a soft budget: `keep` messages
 * and that one can exceed it); the others are only counted, and stay unseen
 * for a later turn. Returns the ids placed. */
export function renderUnseen(unseen: readonly UnseenMessage[]): { block: string; placed: string[] } {
  if (unseen.length === 0) return { block: "", placed: [] };
  const optional = unseen.filter((m) => !m.keep).reverse();
  const included = new Set(unseen.filter((m) => m.keep).map((m) => m.id));
  const render = (deferred: number) => {
    const shown = unseen.filter((m) => included.has(m.id));
    const earlier = shown.filter((m) => m.earlier).length;
    return [
      UNSEEN_PREAMBLE,
      "",
      ...(deferred > 0 ? [`(${deferred} older unseen message${deferred === 1 ? " is" : "s are"} not shown in this turn.)`, ""] : []),
      ...(earlier > 0 ? [`(The first ${earlier === 1 ? "message is" : `${earlier} messages are`} older than messages you have already seen.)`, ""] : []),
      ...shown.map((m) => {
        const how = `${m.spoken ? " (said on the phone call)" : ""}${m.steered ? " (sent while an earlier turn was running; you may already have it)" : m.cut ? " (your turn on this was stopped before you answered it; you may already have it)" : ""}`;
        return historyLine(m, `User${how}`, `Assistant${how}`);
      }),
    ].join("\n");
  };
  let taken = 0;
  for (const message of optional) {
    if (taken >= UNSEEN_MAX_MESSAGES) break;
    included.add(message.id);
    if (taken > 0 && Buffer.byteLength(render(optional.length - taken - 1), "utf8") > UNSEEN_MAX_BYTES) {
      included.delete(message.id);
      break;
    }
    taken += 1;
  }
  return {
    block: render(optional.length - taken),
    placed: unseen.filter((m) => included.has(m.id)).map((m) => m.id),
  };
}

export function withUnseenMessages(block: string, text: string): string {
  return block ? `${block}\n\n${text}` : text;
}

/** Add received ids to a state. Ids not on the active branch (synthetic
 * continuation ids, abandoned forks) and ids at or before the state's floor
 * are ignored; a contiguous received run is folded into `through`. A state
 * left with more than HANDED_MAX_IDS unfolded ids matches no session. */
export function recordHanded(state: HandedState, order: readonly string[], received: Iterable<string>): HandedState {
  const position = new Map(order.map((id, index) => [id, index]));
  const known = (state.omitted === undefined || position.has(state.omitted)) && (state.through === undefined || position.has(state.through));
  let floor = floorOf(state, position);
  let through = state.through;
  const ids = new Set<string>();
  for (const id of [...state.ids, ...received]) {
    if (!position.has(id) || (known && position.get(id)! <= floor)) continue;
    ids.add(id);
  }
  // A state that no longer lines up with the branch stays unusable rather
  // than being silently re-anchored; handedStateUsable reports it.
  while (known && floor + 1 < order.length && ids.has(order[floor + 1])) {
    floor += 1;
    ids.delete(order[floor]);
    through = order[floor];
  }
  const sorted = [...ids].sort((a, b) => position.get(a)! - position.get(b)!);
  if (sorted.length > HANDED_MAX_IDS) return { ids: [] };
  return {
    ...(state.session === undefined ? {} : { session: state.session }),
    ...(state.config === undefined ? {} : { config: state.config }),
    ...(state.model === undefined ? {} : { model: state.model }),
    ...(state.effort === undefined ? {} : { effort: state.effort }),
    ...(state.omitted === undefined ? {} : { omitted: state.omitted }),
    ...(through === undefined ? {} : { through }),
    ids: sorted,
  };
}

/** What a new session is sent: the replayed `window` (the newest context
 * messages, oldest first) plus the messages the turn's own text carries.
 * Older context is left out, as in any replay. */
export interface SessionStart {
  omitted?: string;
  sent: string[];
}

export function sessionStart(order: readonly string[], window: readonly string[], carried: readonly string[]): SessionStart {
  const sent = new Set([...window, ...carried]);
  // A summary can precede a gap. Arrivals after the replay still need delivery.
  const replay = new Set(window);
  const end = window.length ? order.findLastIndex(id => replay.has(id)) : order.length;
  const omitted = order.findLast((id, index) => index < end && !sent.has(id));
  return { ...(omitted === undefined ? {} : { omitted }), sent: [...sent] };
}

/** Storage for handoff records; the harness store behind it. */
export interface HandoffStore {
  withdrawn?(threadId: string): string[] | undefined;
  saveWithdrawn?(threadId: string, ids: string[]): void;
  personInput?(threadId: string, id: string): boolean;
  /** context message ids on the thread's active branch, oldest first */
  order(threadId: string): string[];
  read(botId: string, threadId: string, instanceId: string): HandedState | undefined;
  write(botId: string, threadId: string, instanceId: string, state: HandedState): void;
  /** the stored replies a provider turn produced itself */
  replies(threadId: string, turnId: string): string[];
  /** Puts the records on disk now, not with the deferred bookkeeping save. */
  persist?(): void;
}

/** What one direct turn puts in front of a strict-resume provider. */
export interface Handoff {
  botId: string;
  instanceId: string;
  /** the session the turn resumes; undefined when it starts one. Always
   * present, so a handoff decided again at dispatch replaces it. */
  resumeCursor: string | undefined;
  /** HandedState.config for a session this turn starts */
  config: string;
  model?: string;
  /** Codex: the effort this turn sends, null for none (HandedState.effort) */
  effort?: string | null;
  /** a session started from the turn's own text (a replay, or no history) */
  started: SessionStart;
  /** a session a driver rebuilds from the turn's recovery text */
  recovery: SessionStart;
  /** the resumed session when it has no record yet (kept from before records
   * existed): everything before the turn is taken as behind it, as a resume
   * without records always assumed */
  resumed: SessionStart;
  /** unseen messages rendered into the turn, for a resumed session */
  placed: string[];
  /** stored messages the turn's own text carries */
  carried: string[];
  /** the person's own messages in `carried`: withdrawn if they stop the turn */
  own: string[];
}

interface PendingHandoff extends Handoff {
  claimId: string;
  dispatched: boolean;
  turnId?: string;
  session?: string;
  /** the turn runs in a session other than the one it resumed */
  replaced: boolean;
  /** the driver said that session was built from the turn's recovery text */
  rebuilt: boolean;
  accepted: boolean;
  stopped: boolean;
  /** messages written into the running turn */
  steers: string[];
  /** steer ids given to the engine, with the messages each carried */
  steerIds: Map<string, string[]>;
  /** steer ids the engine said a model call took in, with when */
  takenIn: Map<string, number>;
  /** steered messages the engine took in: received, never offered again */
  confirmed: string[];
  /** context messages the turn wrote itself through a tool (a widget) */
  authored: string[];
}

/** Turn events that show the provider working on the prompt. Error narration
 * a provider client produced itself (`synthetic`) does not. */
function actedOn(event: RuntimeEvent): boolean {
  if (event.synthetic) return false;
  return event.type === "content.delta" || event.type === "item.started" || event.type === "item.updated" ||
    event.type === "item.completed" || event.type === "request.opened";
}

/** Direct turns in flight and the records they update. A turn's handoff is
 * recorded once the provider is seen acting on it: output, a tool or an ask,
 * or a successful completion. A turn that fails before that records nothing,
 * so what it carried stays eligible for the next turn. */
/** Steered messages whose receipt is remembered past their turn. */
const RECEIPTS_MAX = 500;

export class Handoffs {
  private readonly pending = new Map<string, PendingHandoff>();
  private readonly store: HandoffStore;
  private readonly now: () => number;
  /** steered message id -> when a model call took it in (#4046) */
  private readonly receipts = new Map<string, number>();
  /** The same promise for engines without such a record (#11607). */
  readonly unread = new UnreadWords((threadId, own) => {
    const stopped = this.withdrawnFrom(threadId);
    if (own.some(id => stopped.has(id))) this.saveWithdrawn(threadId, [...stopped].filter(id => !own.includes(id)));
  });
  /** Words stopped before their turn had a handoff: thread -> message ids. */
  private readonly withdrawn = new Map<string, Set<string>>();

  constructor(store: HandoffStore, now: () => number = Date.now) {
    this.store = store;
    this.now = now;
  }

  /** When a model call of the running turn took in a message steered into
   * it (`steer.received`), or undefined while it has not (or for an engine
   * that never says). What the bot wrote after that point answers it; what
   * it finished before came from the call already running (#4046). */
  receivedAt(messageId: string): number | undefined {
    return this.receipts.get(messageId);
  }

  private received(messageId: string, at: number): void {
    this.receipts.delete(messageId);
    this.receipts.set(messageId, at);
    while (this.receipts.size > RECEIPTS_MAX) {
      const oldest = this.receipts.keys().next().value;
      if (oldest === undefined) break;
      this.receipts.delete(oldest);
    }
  }

  /** Registered when the turn claims the thread, before any provider work. */
  begin(threadId: string, claimId: string, handoff: Handoff): void {
    this.pending.set(threadId, {
      ...handoff, claimId, dispatched: false, replaced: false, rebuilt: false, accepted: false, stopped: false, steers: [],
      steerIds: new Map(), takenIn: new Map(), confirmed: [], authored: [],
    });
  }

  /** The thread is gone. */
  forget(threadId: string): void {
    this.unread.forget(threadId);
    this.withdrawn.delete(threadId);
    this.pending.delete(threadId);
  }

  /** For a turn answered without its engine: nothing it would have handed
   * counts as received. The returned call hands it on after all, bound to
   * `turnId`, when the engine does run the turn, unless a newer turn has
   * taken the thread. Used by saved-steps replay. */
  withhold(threadId: string): (turnId: string) => void {
    const pending = this.pending.get(threadId);
    const unread = this.unread.withhold(threadId);
    this.pending.delete(threadId);
    return (turnId) => {
      unread(turnId);
      if (!pending || this.pending.has(threadId)) return;
      pending.turnId ??= turnId;
      this.pending.set(threadId, pending);
    };
  }

  /** Just before sendTurn: an adapter may emit the whole turn before it
   * resolves. `update` carries what setup changed in the handoff. */
  dispatching(threadId: string, claimId: string, update?: Partial<Handoff>): void {
    this.unread.dispatching(threadId, claimId);
    const pending = this.pending.get(threadId);
    if (pending?.claimId !== claimId) return;
    Object.assign(pending, update);
    pending.dispatched = true;
  }

  bindTurn(threadId: string, claimId: string, turnId: string | undefined): void {
    this.unread.bindTurn(threadId, claimId, turnId);
    const pending = this.pending.get(threadId);
    if (pending?.claimId === claimId) pending.turnId ??= turnId;
  }

  /** The handoff a steer is about to go into; pass it back to `steered`. */
  current(threadId: string): object | undefined {
    return this.pending.get(threadId);
  }

  /** A message written into the running turn. Most providers never report
   * reading one, and output may come from the model call already running,
   * so it is not counted as received: the next turn offers it again,
   * marked, unless the person stops this turn. A provider that says a model
   * call took it in (`steer.received` with the `steerId` it was steered
   * with) has it: it is counted received when the turn completes, and never
   * offered again (a spoken utterance used to come back on the next turn as
   * a message "you may already have", and was answered twice). */
  steered(threadId: string, target: object | undefined, instanceId: string | undefined, messageId: string, steerId?: string): void {
    const pending = this.pending.get(threadId);
    if (!pending || pending !== target || pending.instanceId !== instanceId) return;
    pending.steers.push(messageId);
    if (!steerId) return;
    const takenAt = pending.takenIn.get(steerId);
    if (takenAt !== undefined) {
      pending.confirmed.push(messageId);
      this.received(messageId, takenAt);
    } else pending.steerIds.set(steerId, [...(pending.steerIds.get(steerId) ?? []), messageId]);
  }

  /** The bot routed a message steered into its running turn elsewhere
   * (route_message, server/busy-routing.ts): the session read it, so it is
   * counted received with the turn and never offered again as unseen. */
  routedAway(threadId: string, messageId: string): void {
    const pending = this.pending.get(threadId);
    if (pending?.steers.includes(messageId) && !pending.confirmed.includes(messageId)) pending.confirmed.push(messageId);
  }

  /** A context message the running turn wrote itself through one of its
   * tools (show_widget): the session made it, so it is counted as received
   * with the turn's replies and never offered back as unseen. `claimId` is
   * the calling turn's; a call that outlived its turn records nothing. */
  authored(threadId: string, claimId: string, messageId: string): void {
    const pending = this.pending.get(threadId);
    if (pending?.claimId === claimId && !pending.authored.includes(messageId)) pending.authored.push(messageId);
  }

  /** The person pressed Stop: what they sent into this turn is withdrawn. */
  stoppedByPerson(threadId: string): void {
    // Only words no engine was given. A reply stopped midway keeps its question.
    const ids = this.unread.dispatched(threadId) ? [] : [...this.unread.of(threadId).keys(), ...this.unread.running(threadId)];
    this.unread.stoppedByPerson(threadId);
    const pending = this.pending.get(threadId);
    if (pending) pending.stopped = true;
    // Setup may already have built a handoff without sending its prompt.
    const own = ids.filter(id => this.store.personInput?.(threadId, id) !== false);
    if (own.length) this.saveWithdrawn(threadId, [...new Set([...this.withdrawnFrom(threadId), ...own])]);
  }

  private saveWithdrawn(threadId: string, ids: string[]) {
    if (this.store.saveWithdrawn) this.store.saveWithdrawn(threadId, ids);
    else this.withdrawn.set(threadId, new Set(ids));
  }

  /** Ids a Stop withdrew while no handoff was registered: a resume must not offer them. */
  withdrawnFrom(threadId: string): ReadonlySet<string> {
    return this.store.withdrawn ? new Set(this.store.withdrawn(threadId)) : this.withdrawn.get(threadId) ?? new Set();
  }

  /** The server cuts the turn without the person asking it to stop. */
  cutByServer(threadId: string): void {
    this.unread.cutByServer(threadId);
  }

  /** The turn ended before dispatch completed. `unsent`: its prompt never
   * went to the engine. */
  abandon(threadId: string, claimId: string, unsent = false): void {
    this.unread.abandon(threadId, claimId, unsent);
    const pending = this.pending.get(threadId);
    if (pending?.claimId !== claimId) return;
    this.pending.delete(threadId);
    this.settle(threadId, pending);
  }

  onEvent(event: RuntimeEvent): void {
    this.unread.onEvent(event, actedOn(event) || (event.type === "turn.completed" && event.ok && event.stopReason !== "cancelled"));
    const pending = this.pending.get(event.threadId);
    if (!pending?.dispatched || event.providerInstanceId !== pending.instanceId) return;
    if (pending.turnId && event.turnId && event.turnId !== pending.turnId) return;
    if (event.type === "steer.received") {
      // the echo can beat the steer's own acknowledgement: remember either way
      const at = this.now();
      pending.takenIn.set(event.steerId, at);
      const messageIds = pending.steerIds.get(event.steerId);
      if (messageIds) {
        pending.steerIds.delete(event.steerId);
        pending.confirmed.push(...messageIds);
        for (const messageId of messageIds) this.received(messageId, at);
      }
      return;
    }
    if (event.type === "session.started") {
      if (!event.sessionId || event.sessionId === pending.session || pending.accepted) return;
      pending.session = event.sessionId;
      pending.replaced = event.sessionId !== pending.resumeCursor;
      pending.rebuilt = event.rebuilt === true;
      // Nothing the old session held is trusted for its replacement.
      if (pending.replaced) this.store.write(pending.botId, event.threadId, pending.instanceId, { ids: [] });
      return;
    }
    // Stop already landed and nothing had been accepted. Later frames are the
    // process being torn down, which can outlive Stop, not the provider acting.
    // Counting them would swallow a result the turn was still carrying.
    if ((actedOn(event) || (event.type === "turn.completed" && event.ok)) && !pending.accepted && !pending.stopped) {
      pending.accepted = true;
      pending.turnId ??= event.turnId;
      this.accept(event.threadId, pending);
    }
    if (event.type !== "turn.completed") return;
    this.pending.delete(event.threadId);
    const turnId = event.turnId ?? pending.turnId;
    if (pending.accepted) this.add(event.threadId, pending, [...(turnId ? this.store.replies(event.threadId, turnId) : []), ...pending.confirmed, ...pending.authored]);
    this.settle(event.threadId, pending);
  }

  private settle(threadId: string, pending: PendingHandoff): void {
    if (!pending.stopped) return;
    const withdrawn = [...pending.own, ...pending.steers];
    // A replacement never accepted holds no record; the next turn replays.
    if (pending.accepted || !pending.replaced) this.add(threadId, pending, withdrawn);
  }

  private accept(threadId: string, pending: PendingHandoff): void {
    const session = pending.session ?? pending.resumeCursor;
    if (session === undefined) return;
    // A cursor replaced without the driver saying it rebuilt the session from
    // recovery text: what that session holds is unknown, so nothing is credited.
    if (pending.replaced && pending.resumeCursor !== undefined && !pending.rebuilt) return;
    const existing = this.store.read(pending.botId, threadId, pending.instanceId);
    const start = pending.replaced || pending.resumeCursor === undefined
      ? pending.resumeCursor === undefined ? pending.started : pending.recovery
      : existing === undefined ? pending.resumed : undefined;
    if (!start) {
      if (typeof pending.effort === "string" && existing?.session === session && existing.effort !== pending.effort) {
        this.store.write(pending.botId, threadId, pending.instanceId, { ...existing, effort: pending.effort });
      }
      this.add(threadId, pending, [...pending.placed, ...pending.carried]);
      return;
    }
    this.store.write(pending.botId, threadId, pending.instanceId, recordHanded(
      { session, config: pending.config, ...(pending.model === undefined ? {} : { model: pending.model }), ...(pending.effort === undefined ? {} : { effort: pending.effort }),
        ...(start.omitted === undefined ? {} : { omitted: start.omitted }), ids: [] },
      this.store.order(threadId), start.sent));
    // The session's cursor went to disk when it started, beside the record
    // that trusts nothing yet ({ ids: [] }). A crash (SIGKILL) before the
    // deferred save left that pair, so the turn's rerun found the record
    // stale and opened a new session instead of resuming the one it was cut
    // in. The record a restart resumes on is written now, once per session.
    this.store.persist?.();
  }

  private add(threadId: string, pending: PendingHandoff, received: readonly string[]): void {
    const session = pending.session ?? pending.resumeCursor;
    if (session === undefined || received.length === 0) return;
    const existing = this.store.read(pending.botId, threadId, pending.instanceId);
    if (!existing || existing.session !== session) return;
    this.store.write(pending.botId, threadId, pending.instanceId, recordHanded(existing, this.store.order(threadId), received));
  }
}
