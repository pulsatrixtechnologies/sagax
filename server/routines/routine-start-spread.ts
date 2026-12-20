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
    const slots = Math.max(WINDOW_MS / 100, group.length);
    const taken = new Set<number>();
    group.sort((a, b) => a.routineId < b.routineId ? -1 : a.routineId > b.routineId ? 1 : 0);
    for (const run of group) {
      // A fixed nominal time makes the existing flexible timing hash depend
      // only on the routine. Resolve ties in ID order, independent of storage.
      const offset = flexibleStartAt(run.routineId, 0, 0, WINDOW_MS / 60_000);
      let slot = Math.floor(offset * slots / (WINDOW_MS + 1));
      while (taken.has(slot)) slot = (slot + 1) % slots;
      taken.add(slot);
      run.admitAfter = now + Math.floor((slot + 0.5) * WINDOW_MS / slots);
    }
  }
}
