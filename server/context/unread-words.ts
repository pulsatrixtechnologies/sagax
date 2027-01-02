// Words of a turn that ended before its engine acted on them (#11607).
//
// A person's message starts a turn. When a second one arrives before the
// engine can take words into that turn, the turn is cut at once (safe-point
// preempt) and the second message starts the next one. An engine with
// `strictResume` keeps a record of what its session was handed, so the first
// message is offered again as unseen. The others resume their session with
// the new message only: nobody had given them the first one, and nothing
// said so. This keeps those ids, in memory, until a turn carries them.

import type { RuntimeEvent } from "../contracts.ts";

interface Turn {
  claimId: string;
  instanceId: string;
  turnId?: string;
  /** handed to the driver: the session may hold the words, unless the driver
   * says at the end that the prompt never went out (#11653) */
  dispatched: boolean;
  acted: boolean;
  stopped: boolean;
  /** the server ended it to read other words, not the engine by itself */
  cut: boolean;
  /** the stored messages its text holds, its own included */
  carried: Set<string>;
}

export class UnreadWords {
  private readonly onBegin?: (threadId: string, own: string[]) => void;

  constructor(onBegin?: (threadId: string, own: string[]) => void) {
    this.onBegin = onBegin;
  }

  private readonly turns = new Map<string, Turn>();
  /** thread -> message id -> whether the session may hold it already */
  private readonly unread = new Map<string, Map<string, boolean>>();

  /** The thread's unread messages; true: its session may hold it already. */
  of(threadId: string): ReadonlyMap<string, boolean> {
    return this.unread.get(threadId) ?? new Map();
  }

  /** The messages of the turn that has the thread now. */
  running(threadId: string): string[] {
    return [...this.turns.get(threadId)?.carried ?? []];
  }

  /** The running turn's words went to its engine. */
  dispatched(threadId: string): boolean {
    return this.turns.get(threadId)?.dispatched === true;
  }

  /** The turn has the thread. `own`: the stored messages it was started for. */
  begin(threadId: string, claimId: string, instanceId: string, own: string[]): void {
    this.onBegin?.(threadId, own);
    this.turns.set(threadId, { claimId, instanceId, dispatched: false, acted: false, stopped: false, cut: false, carried: new Set(own) });
  }

  /** Earlier unread messages the turn's text holds as well. */
  carry(threadId: string, claimId: string, ids: readonly string[]): void {
    const turn = this.turns.get(threadId);
    if (turn?.claimId === claimId) for (const id of ids) turn.carried.add(id);
  }

  dispatching(threadId: string, claimId: string): void {
    const turn = this.turns.get(threadId);
    if (turn?.claimId === claimId) turn.dispatched = true;
  }

  bindTurn(threadId: string, claimId: string, turnId: string | undefined): void {
    const turn = this.turns.get(threadId);
    if (turn?.claimId === claimId) turn.turnId ??= turnId;
  }

  /** The person pressed Stop: what they sent into this turn is withdrawn. */
  stoppedByPerson(threadId: string): void {
    const turn = this.turns.get(threadId);
    if (turn) turn.stopped = true;
    this.unread.delete(threadId);
  }

  /** The server ends the turn while its engine works: for waiting words, a
   * busy computer, another engine. */
  cutByServer(threadId: string): void {
    const turn = this.turns.get(threadId);
    if (turn) turn.cut = true;
  }

  /** The turn ended before dispatch completed. `unsent`: its prompt never
   * went to the engine. */
  abandon(threadId: string, claimId: string, unsent = false): void {
    if (this.turns.get(threadId)?.claimId === claimId) this.end(threadId, unsent);
  }

  forget(threadId: string): void {
    this.turns.delete(threadId);
    this.unread.delete(threadId);
  }

  /** A turn answered without its engine: see Handoffs.withhold. */
  withhold(threadId: string): (turnId: string) => void {
    const turn = this.turns.get(threadId);
    this.turns.delete(threadId);
    return (turnId) => {
      if (!turn || this.turns.has(threadId)) return;
      turn.turnId ??= turnId;
      this.turns.set(threadId, turn);
    };
  }

  /** `acted`: the event shows the engine working on the prompt. */
  onEvent(event: RuntimeEvent, acted: boolean): void {
    const turn = this.turns.get(event.threadId);
    if (!turn?.dispatched || event.providerInstanceId !== turn.instanceId) return;
    if (turn.turnId && event.turnId && event.turnId !== turn.turnId) return;
    if (acted) turn.acted = true;
    if (event.type === "turn.completed") this.end(event.threadId, event.promptUnsent === true);
  }

  private end(threadId: string, unsent: boolean): void {
    const turn = this.turns.get(threadId);
    if (!turn) return;
    this.turns.delete(threadId);
    const unread = new Map(this.unread.get(threadId));
    const sent = turn.dispatched && !unsent;
    // A sent turn that failed by itself is not offered again: the person saw
    // the error, and the resumed session owns what it was sent (#11646).
    const settled = turn.acted || turn.stopped || (sent && !turn.cut);
    for (const id of turn.carried) {
      if (settled) unread.delete(id);
      else unread.set(id, sent || unread.get(id) === true);
    }
    if (unread.size > 0) this.unread.set(threadId, unread);
    else this.unread.delete(threadId);
  }
}
