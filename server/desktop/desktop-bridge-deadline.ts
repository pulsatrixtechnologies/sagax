// A desktop call nobody polled (D-20261207-056). The bridge arms two timers:
// 10 seconds while the job is still unsent, then the action's own timeout
// once a poll has taken it. The unknown-outcome message stays the caller's.

/** A call no poll took within this long never ran. */
export const NOT_TAKEN_MS = 10_000;

/** Arm both deadlines. The returned function clears them and runs nothing. */
export function armDesktopDeadline(input: {
  timeoutMs: number;
  sent: () => boolean;
  onNotTaken: () => void;
  onUnknown: () => void;
}): () => void {
  let settled = false;
  const finish = (fire: () => void) => {
    if (settled) return;
    settled = true;
    clearTimeout(notTaken);
    clearTimeout(unknown);
    fire();
  };
  // Always the shorter of the two, so a tiny caller timeout is not stretched.
  const notTaken = setTimeout(() => {
    if (input.sent()) return;
    finish(input.onNotTaken);
  }, Math.min(NOT_TAKEN_MS, input.timeoutMs));
  const unknown = setTimeout(() => finish(input.onUnknown), input.timeoutMs);
  return () => finish(() => {});
}
