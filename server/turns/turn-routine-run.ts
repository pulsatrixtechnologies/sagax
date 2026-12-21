// The routine run a conversation's turn belongs to. A conversation can hold
// several active runs at once (a trigger that keeps one conversation starts
// its next run there while an earlier one waits on a card), so neither "the
// active run of this conversation" nor "the run of the request before" says
// whose turn is under way. Closed by default: a turn belongs to a run only
// when it was started with that run itself (StartTurnOptions.routineRunId),
// and nothing is inherited. The run queue's own start carries it; so do the
// two continuations a turn makes itself, each handed the run by that turn:
// the wake of its background result, and the person's answer to a card it
// raised. Every other turn belongs to no run.
import { listedRun } from "../routines/routine-lookup.ts";
import type { RoutineRun } from "../routines/routine-run-types.ts";

/** The run a turn carries itself, as its admission records it with the
 * request (DirectRequestOwner.routineRunId): a text id, or none. */
export function carriedRoutineRun(carried: unknown): string | undefined {
  return typeof carried === "string" && carried.trim() ? carried : undefined;
}

export interface TurnRoutineRunHost {
  directRequestOwners: { get(threadId: string): { routineRunId?: string } | undefined };
  routines?: { listRuns(): RoutineRun[]; listedRun?(id: string): RoutineRun | undefined } | null;
}

/** That run, while it is still active on that conversation. */
function activeRunOn(host: Pick<TurnRoutineRunHost, "routines">, threadId: string, runId: string | undefined): RoutineRun | null {
  const run = runId ? listedRun(host.routines, runId) : undefined;
  return run && run.id === runId && run.threadId === threadId && (run.status === "running" || run.status === "waiting") ? run : null;
}

/** The run whose turn is under way on this conversation: the one the turn
 * carried at its admission, while it is still active there. Null when the
 * turn carried none, or the run it names is not this conversation's. */
export function turnRoutineRun(host: TurnRoutineRunHost, threadId: string): RoutineRun | null {
  return activeRunOn(host, threadId, host.directRequestOwners.get(threadId)?.routineRunId);
}

/** The run of the turn that raised each open card, by conversation and card
 * row. In memory only: after a restart a card belongs to no run. */
class CardRuns {
  private readonly runs = new Map<string, string>();
  /** A card row written while a turn is under way: `runId` is that turn's own. */
  raised(threadId: string, cardMessageId: string, runId: string | undefined): void {
    if (!runId) return;
    this.runs.set(`${threadId}:${cardMessageId}`, runId);
    if (this.runs.size > 2_000) this.runs.delete(this.runs.keys().next().value!);
  }
  of(threadId: string, cardMessageId: string): string | undefined {
    return this.runs.get(`${threadId}:${cardMessageId}`);
  }
}
export const cardRuns = new CardRuns();

/** The run the turn of a card's late answer carries: the run of the turn
 * that raised the card, only while that run is still active on the
 * conversation and the person who answers is the owner proved as its sender
 * (RoutineRun.ownerSender). Anything else: none. */
export function cardAnswerRun(host: Pick<TurnRoutineRunHost, "routines">, threadId: string, cardMessageId: string, answerer: string | null | undefined): string | undefined {
  const run = activeRunOn(host, threadId, cardRuns.of(threadId, cardMessageId));
  const same = (value: unknown) => (typeof value === "string" ? value.trim().toLowerCase() : "");
  return run && same(run.ownerSender) && same(run.ownerSender) === same(answerer) ? run.id : undefined;
}
