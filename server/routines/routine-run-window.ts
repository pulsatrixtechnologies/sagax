import { createCronRunPreview } from "../../shared/routine-schedule.ts";
import { nextOccurrence, type RoutineSchedule } from "./routine-scheduling.ts";
import { isRoutineProblemRun, routineRunTime } from "../../shared/routines.ts";
import type { RoutineRun } from "./routine-run-types.ts";

/** However old they are, each automation keeps at least this many of its newest runs in the app's window. */
export const NEWEST_RUNS_PER_AUTOMATION = 5;

const ACTIVE = new Set<RoutineRun["status"]>(["queued", "running", "waiting"]);

/** The runs the app loads at start (`GET /api/routines?since=`): those scheduled since `since`, and, whatever their age,
 * every unfinished run, every failed or missed run not yet seen, and each automation's newest runs back to its newest
 * settled run that was no problem, so its status, its run of failures and its latest runs read as with every run loaded.
 * `newestFirst` is ordered by scheduledFor, newest first. */
export function appRunWindow(newestFirst: readonly RoutineRun[], since: number): RoutineRun[] {
  const reach = new Map<string, { count: number; settled: boolean }>();
  return newestFirst.filter((run) => {
    const own = reach.get(run.routineId) ?? { count: 0, settled: false };
    reach.set(run.routineId, own);
    const reached = own.count < NEWEST_RUNS_PER_AUTOMATION || !own.settled;
    own.count += 1;
    if (run.status !== "cancelled" && !ACTIVE.has(run.status) && !isRoutineProblemRun(run)) own.settled = true;
    return reached || run.scheduledFor >= since || ACTIVE.has(run.status) || (isRoutineProblemRun(run) && !run.seenAt);
  });
}

/** `since` asks for the app's window; `from` and `to` for exactly the runs scheduled in that range; `thread` for the
 * runs that worked in one conversation; `run` for one run by id (#2272: its window opens on a run older than the
 * app's window); nothing, for every run. */
export function routineRunsFor(listRuns: (from?: number, to?: number) => RoutineRun[], query: URLSearchParams): RoutineRun[] {
  const time = (name: string) => {
    const raw = query.get(name);
    const value = raw === null ? Number.NaN : Number(raw);
    return Number.isFinite(value) ? value : undefined;
  };
  const since = time("since"), perRoutine = time("perRoutine"), thread = query.get("thread"), runId = query.get("run");
  if (runId) return listRuns().filter((run) => run.id === runId);
  if (thread) return listRuns().filter((run) => run.threadId === thread);
  if (since !== undefined) return appRunWindow(listRuns(), since);
  const ranged = listRuns(time("from"), time("to"));
  return perRoutine !== undefined && perRoutine > 0 ? newestPerRoutine(ranged, Math.floor(perRoutine)) : ranged;
}

/** `perRoutine=N` bounds a range read to what a trend draws: each routine's N newest runs that reached a mark (a queued
 * or cancelled run is none), whatever the range holds, so seven bars never cost eight weeks of runs. */
export function newestPerRoutine(runs: readonly RoutineRun[], count: number): RoutineRun[] {
  const taken = new Map<string, number>();
  return [...runs].sort((a, b) => routineRunTime(b) - routineRunTime(a)).filter((run) => {
    if (run.status === "queued" || run.status === "cancelled") return false;
    const own = taken.get(run.routineId) ?? 0;
    taken.set(run.routineId, own + 1);
    return own < count;
  });
}

/** What a save keeps of the run list, in place. Active receipts own cancellation, timeout, and provider-event
 * routing; evicting one would strand live work. So `max` is a soft history cap: only the oldest settled receipts
 * go, and an unusually large active queue may exceed it until work settles. `dropped` hears each run that left,
 * with the index it left from. */
export function trimSettledRuns(runs: RoutineRun[], max: number, dropped: (run: RoutineRun, index: number) => void): void {
  let excess = runs.length - max;
  for (let index = 0; index < runs.length && excess > 0;) {
    const run = runs[index]!;
    if (ACTIVE.has(run.status)) {
      index += 1;
      continue;
    }
    runs.splice(index, 1);
    dropped(run, index);
    excess -= 1;
  }
}

/** The scheduled slot of the routine's newest settled run the person already saw (not missed, not cancelled, not
 * still queued): a missed count starts after this slot, so an occurrence a real run covered is never counted as
 * missed again. Undefined until a routine has a settled run. */
export function lastSeenRunSlot(runs: readonly RoutineRun[], routineId: string): number | undefined {
  let latest: number | undefined;
  for (const run of runs) {
    if (run.routineId !== routineId || ACTIVE.has(run.status) || run.status === "missed" || run.status === "cancelled") continue;
    if (latest === undefined || run.scheduledFor > latest) latest = run.scheduledFor;
  }
  return latest;
}

/** The pending slot is already due. Count subsequent slots through the wake
 * instant using the scheduler's calendar, including its time zone and end. */
export function elapsedOccurrences(schedule: RoutineSchedule, pending: number, now: number, zone?: string): number {
  if (pending >= now) return 1;
  if (schedule.type === "interval" && !schedule.weekdays && !schedule.window) {
    return 1 + Math.floor((Math.min(now, schedule.endsAt ?? now) - pending) / (schedule.everyMinutes * 60_000));
  }
  if (schedule.type === "cron" && now - pending < 60_000) return 1;
  const preview = schedule.type === "cron" ? createCronRunPreview(schedule) : undefined;
  let count = 1;
  let cursor = pending;
  while (cursor < now) {
    const next = preview ? preview(cursor, 1)[0] : nextOccurrence(schedule, cursor, zone);
    if (next == null || next > now) break;
    count++;
    cursor = next;
  }
  return count;
}
