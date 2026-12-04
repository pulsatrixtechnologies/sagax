/** Pausing or deleting a routine ends its runs that have not started, and those waiting on the person, whose turns end too. */
import { ROUTINE_WAITING_ON_TEAMMATES } from "./routine-execution.ts";
import type { RoutineRun } from "./routine-run-types.ts";

export interface RoutineRunInterruptions {
  interruptTurn?: (botId: string, threadId: string) => Promise<void>;
  interruptGoal?: (
    groupId: string,
    threadId: string,
    outcome?: { status: "stopped" | "limit-reached"; detail: string },
  ) => Promise<void>;
  /** The thread's latest turn is one a person started there by typing (false when not known, e.g. after a restart). */
  personTurn?: (threadId: string) => boolean;
}

/** Whether a waiting run waits on its teammates' delegated work rather than on the person: that work ends on its own terms, its result settling the run. A run saved before `waitingOn` existed says so in its attention line. */
export function waitsOnTeammates(run: Pick<RoutineRun, "waitingOn" | "attention">): boolean {
  return run.waitingOn === "teammates" || run.attention === ROUTINE_WAITING_ON_TEAMMATES;
}

/** Cancels this routine's queued runs and those waiting on the person; returns them all, and the waiting ones apart.
 * A run that handed work to its teammates is left standing: that work is still going, and it settles the run. */
export function cancelUnfinishedRuns(runs: readonly RoutineRun[], routineId: string, now: number, change: "paused" | "deleted") {
  const cancelled: RoutineRun[] = [];
  const waited: RoutineRun[] = [];
  for (const run of runs) {
    if (run.routineId !== routineId || (run.status !== "queued" && run.status !== "waiting")) continue;
    if (run.status === "waiting") {
      if (waitsOnTeammates(run)) continue;
      run.error = `The routine was ${change} while this run waited for you`;
      if (run.target === "room-goal") run.goalStatus = "stopped";
      waited.push(run);
    } else if (change === "paused") run.error = "The routine was paused before this run started";
    run.status = "cancelled";
    run.attention = undefined;
    run.finishedAt = now;
    cancelled.push(run);
  }
  return { cancelled, waited };
}

/** Ends the turns of runs that stopped while their bot or room worked or waited, so their open cards stop and nothing shows them waiting.
 * A turn the person started in that conversation is theirs and keeps going, in a room as in a bot's own thread. */
export function interruptRunTurns(runs: readonly RoutineRun[], options: RoutineRunInterruptions) {
  for (const run of runs) {
    if (!run.threadId || options.personTurn?.(run.threadId)) continue;
    if (run.target === "room-goal" && run.groupId) void options.interruptGoal?.(run.groupId, run.threadId).catch(() => {});
    else void options.interruptTurn?.(run.botId, run.threadId).catch(() => {});
  }
}
