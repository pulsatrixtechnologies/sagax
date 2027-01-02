import type { RoutineRun } from "./routine-run-types.ts";

/** #10587: what a run's limit leaves out: the time its turns wait for a place
 * under the server's limit of turns at once. Kept on the run, so a restart
 * during the wait does not turn it into work. */
export class RunPlaceWaits {
  /** The waits open in this process, by run start. */
  private readonly open = new Map<string, number>();
  private readonly bootAt: number;
  private readonly runs: () => RoutineRun[];
  private readonly now: () => number;
  private readonly save: () => void;

  constructor(runs: () => RoutineRun[], now: () => number, save: () => void) {
    this.runs = runs;
    this.now = now;
    this.save = save;
    this.bootAt = now();
  }

  /** The run working on this thread waits for a place until the returned function runs. */
  hold(threadId: string): () => void {
    const run = this.runs().find((entry) => entry.threadId === threadId && (entry.status === "running" || entry.status === "waiting"));
    if (!run || run.startedAt == null) return () => {};
    const { id, startedAt } = run, key = `${id}:${startedAt}`;
    const holds = this.open.get(key) ?? 0;
    if (!holds) {
      run.placeWait = { startedAt, ms: this.waited(run, this.now()), since: this.now() };
      this.save();
    }
    this.open.set(key, holds + 1);
    return () => {
      const count = this.open.get(key);
      if (!count) return; // Cancel already closed this wait.
      const left = count - 1;
      if (left) { this.open.set(key, left); return; }
      const live = this.runs().find((entry) => entry.id === id && entry.startedAt === startedAt);
      if (live) live.placeWait = { startedAt, ms: this.waited(live, this.now()) };
      this.open.delete(key);
      if (live) this.save();
    };
  }

  /** Stamp the end and close any open wait at that same instant. */
  finish(run: RoutineRun): void {
    run.finishedAt = this.now();
    if (run.startedAt == null || run.placeWait?.since === undefined) return;
    const { startedAt } = run;
    run.placeWait = { startedAt, ms: this.waited(run, run.finishedAt) };
    this.open.delete(`${run.id}:${startedAt}`);
  }

  private waited(run: RoutineRun, now: number): number {
    const wait = run.placeWait;
    // A later start of the same run has its whole limit again.
    if (!wait || wait.startedAt !== run.startedAt) return 0;
    if (wait.since === undefined) return wait.ms;
    // Left open by a process that ended: the line ended with it.
    const until = this.open.has(`${run.id}:${run.startedAt}`) ? now : this.bootAt;
    return wait.ms + Math.max(0, until - wait.since);
  }

  /** Whether an active run used all the working time its routine allows. */
  pastLimit(run: RoutineRun, now: number): boolean {
    return run.status === "running" && run.startedAt != null && run.timeoutMinutes != null &&
      now - run.startedAt - this.waited(run, now) >= run.timeoutMinutes * 60_000;
  }
}
