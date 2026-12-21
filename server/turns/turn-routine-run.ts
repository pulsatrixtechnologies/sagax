// The routine run a conversation's turn belongs to. A conversation can hold
// several active runs at once (a trigger that keeps one conversation starts
// its next run there while an earlier one waits on a card), so "the active
// run of this conversation" does not say whose turn is under way. The run is
// recorded with the request when its turn is admitted (DirectRequestOwner),
// and read from there.
import { listedRun } from "../routines/routine-lookup.ts";
import type { RoutineRun } from "../routines/routine-run-types.ts";

/** The run an admitted request belongs to: the run that starts the turn; a
 * continuation of the same request (a card answer, a wake) keeps the run of
 * the request it continues. Any other turn belongs to no run. */
export function requestRoutineRun(input: { started?: string; continues: boolean; previous?: string }): string | undefined {
  return input.started || (input.continues ? input.previous : undefined) || undefined;
}

export interface TurnRoutineRunHost {
  directRequestOwners: { get(threadId: string): { routineRunId?: string } | undefined };
  routines?: { listRuns(): RoutineRun[]; listedRun?(id: string): RoutineRun | undefined } | null;
}

/** The run whose turn is under way on this conversation: the one recorded
 * with the conversation's current request, while it is still active there.
 * Null when the turn is no run's, or its run cannot be read. */
export function turnRoutineRun(host: TurnRoutineRunHost, threadId: string): RoutineRun | null {
  const runId = host.directRequestOwners.get(threadId)?.routineRunId;
  const run = runId ? listedRun(host.routines, runId) : undefined;
  return run && run.id === runId && run.threadId === threadId && (run.status === "running" || run.status === "waiting") ? run : null;
}
