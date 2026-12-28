import type { RoutineRun } from "./routine-run-types.ts";

/** How long a routine may be held up before it acts: a deferred run tells the owner, a waiting run gives way. */
export const ROUTINE_DEFERRAL_NOTICE_MS = 30 * 60_000;

/** What a routine says when its waiting run gives way to the next occurrence, or when an occurrence is skipped behind a wait. */
export const ROUTINE_SUPERSEDED = "Stopped waiting: the next scheduled run of this routine started instead";
export const ROUTINE_SKIPPED_WHILE_WAITING = "Skipped because the previous run of this routine is still waiting";
/** 2026-11-01: a new run (Run now, run_routine, a queued occurrence) held
 * behind a wait nobody answered within the notice window takes its place,
 * as a scheduled occurrence already did: it never waits forever. */
export const ROUTINE_SUPERSEDED_BY_NEW_RUN = "Stopped waiting: a new run of this routine started instead";
/** 2026-11-01: a running run whose turn is gone (nothing works on its
 * thread and no event came for this long) ends, saying so, instead of
 * holding its routine and its bot's queue forever. */
export const ROUTINE_TURN_LOST_MS = 30 * 60_000;
export const ROUTINE_TURN_LOST = "The run's turn ended without a result: nothing has worked on it for 30 minutes";
/** #5127: a queued flexible run that is still inside its late window, held
 * because the clock is outside the routine's allowed hours. */
export const ROUTINE_WAITING_FOR_WINDOW = "Waits for its allowed hours before it can start.";
/** #5127: a queued flexible run whose late window closed before it started. */
export const ROUTINE_FLEXIBLE_WINDOW_CLOSED = "This run's flexible window closed before it could start, so it did not run. The next one stays on the schedule.";
/** #5074: Run now on a routine whose schedule is off does not turn it back on. */
export const ROUTINE_SCHEDULE_STILL_OFF = "Started by hand. The schedule is still off, so this does not turn it back on.";
/** Waiting since a notice window before its routine's next occurrence came due, with no hand-off still open: that occurrence starts instead. */
export function supersededBy(dueAt: number, run: Pick<RoutineRun, "status" | "waitingSince" | "threadId">, handedOffWorkLive?: (threadId: string) => boolean): boolean {
  return run.status === "waiting" && run.waitingSince !== undefined && run.waitingSince <= dueAt - ROUTINE_DEFERRAL_NOTICE_MS &&
    !(run.threadId && handedOffWorkLive?.(run.threadId));
}

/** A room goal that asked the person, or that was paused, is waiting on purpose. The next occurrence replaces the wait. */
export function roomGoalAwaitsPerson(run: Pick<RoutineRun, "target" | "goalStatus">): boolean {
  return run.target === "room-goal" && (run.goalStatus === "needs-input" || run.goalStatus === "paused");
}

/** Once per wait: the first occurrence skipped after the waiting run blocking it passed the notice window. */
export function skipNeedsNotice(dueAt: number, waitingSince: number, previousSkipAt: number | undefined): boolean {
  const staleAt = waitingSince + ROUTINE_DEFERRAL_NOTICE_MS;
  return dueAt >= staleAt && (previousSkipAt === undefined || previousSkipAt < staleAt);
}
