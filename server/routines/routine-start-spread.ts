import { flexibleStartAt } from "../../shared/routine-timing.ts";
import type { RoutineRun } from "./routine-run-types.ts";

const WINDOW_MS = 30_000;

/** Set the queue's existing admission deadline in the same write as the
 * schedule cursor. Neither a restart nor a shrinking queue changes the slots. */
export function spreadScheduledStarts(runs: RoutineRun[], now: number): void {
  const groups = new Map<number, RoutineRun[]>();
  for (const run of runs) {
    if (run.status !== "queued") continue;
    const second = Math.floor(run.scheduledFor / 1000);
    const group = groups.get(second) ?? [];
    group.push(run);
    groups.set(second, group);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    // Rank by the timing hash so collisions never overload a slot. Break ties
    // by stable routine ID, independent of storage order and run IDs.
    const ranked = group.map(run => ({
      run, offset: flexibleStartAt(run.routineId, 0, 0, WINDOW_MS / 60_000),
    })).sort((a, b) => a.offset - b.offset ||
      (a.run.routineId < b.run.routineId ? -1 : a.run.routineId > b.run.routineId ? 1 : 0));
    // Keep individual starts up to one per second. Larger bursts share ten
    // wakes, so 300 starts land in ten groups below the 32-row commit limit.
    const slots = group.length <= WINDOW_MS / 1000 ? group.length : 10;
    ranked.forEach(({ run }, index) => {
      const slot = Math.floor(index * slots / group.length);
      run.admitAfter = now + Math.floor((slot + 0.5) * WINDOW_MS / slots);
    });
  }
}
