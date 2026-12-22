import { setTimeout as delay } from "node:timers/promises";

type MaintenanceHooks = { idle: () => boolean; pause: () => void; resume: () => void; flush: () => Promise<void> };

/** How often a queued export looks for the end of the writes it waits on. */
const QUIET_CHECK_MS = 250;

/** A backup owns one quiet workspace. Never interrupt a turn to obtain it. */
export class WorkspaceBackupMaintenance {
  active = false;
  pendingRestore = false;
  private requests = 0;

  assertAvailable(): void {
    if (this.active) throw Object.assign(new Error(this.pendingRestore
      ? "A workspace restore is ready. Fully quit and reopen Sagax (or restart the hosted server) to finish."
      : "A workspace backup is in progress. Try again when it finishes."), { status: 503 });
  }

  request(): () => void {
    this.assertAvailable();
    this.requests++;
    return () => { this.requests--; };
  }

  /** An export waits for the writes in progress to finish instead of being
   * refused, and holds nothing while it waits. A restore (`keepLocked`) does
   * not queue. `signal` drops an export whose requester left. */
  async runWhenQuiet<T>(work: () => Promise<T>, hooks: MaintenanceHooks, keepLocked = false, signal?: AbortSignal): Promise<T> {
    if (keepLocked) return this.run(work, hooks, keepLocked);
    for (;;) {
      signal?.throwIfAborted();
      this.assertAvailable();
      if (!this.requests && hooks.idle()) {
        let started = false;
        try {
          return await this.run(() => { started = true; return work(); }, hooks);
        } catch (error) {
          // Work that showed up while flushing sends the export back to the queue.
          if (started || (error as { status?: number }).status !== 409) throw error;
        }
      }
      await delay(QUIET_CHECK_MS, undefined, { signal });
    }
  }

  async run<T>(work: () => Promise<T>, hooks: MaintenanceHooks, keepLocked = false): Promise<T> {
    this.assertAvailable();
    if (this.requests || !hooks.idle()) throw Object.assign(new Error("Wait for bot turns, approvals, sign-ins, and computer actions to finish before backing up or restoring."), { status: 409 });
    this.active = true;
    let committed = false;
    try {
      hooks.pause();
      await hooks.flush();
      if (!hooks.idle()) throw Object.assign(new Error("The workspace is still finishing background work. Try again shortly."), { status: 409 });
      const result = await work();
      committed = keepLocked;
      this.pendingRestore = keepLocked;
      return result;
    } finally {
      if (!committed) {
        this.active = false;
        hooks.resume();
      }
    }
  }
}
