// What deleted conversations mean for routines (#5949), once per batch of
// them (Store's threads.deleted), never once per conversation: the server
// used to walk, and copy, every routine run for each deleted conversation,
// which made deleting a bot with thousands of them quadratic.
import type { RoutineRun } from "./routine-run-types.ts";

export interface RoutineThreadsHost {
  forgetRoutineRequestReceiptsForThread(threadIds: string | ReadonlySet<string>): number;
  listRunsRaw(): readonly RoutineRun[];
}

/** Their request receipts go; a run whose results or source conversation
 * went is synced (a copy of it) so it reports where it still can and no
 * approval is stranded in an internal task. */
export function routinesAfterThreadsDeleted(routines: RoutineThreadsHost | null | undefined, threadIds: readonly string[], sync: (run: RoutineRun) => unknown): void {
  if (!routines || !threadIds.length) return;
  const gone = new Set(threadIds);
  routines.forgetRoutineRequestReceiptsForThread(gone);
  for (const run of routines.listRunsRaw()) {
    if ([run.resultsThreadId, run.sourceThreadId].some((threadId) => threadId && gone.has(threadId))) sync(structuredClone(run));
  }
}
