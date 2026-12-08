// A desktop call nobody polled (D-20261207-056). The bridge arms two timers:
// 10 seconds while the job is still unsent and no poll is waiting for one,
// then the action's own timeout once a poll has taken it. A poll parked in
// the queue behind a job of the computer's own is a real poll: it answers
// the call when that job finishes, so the 10 seconds do not run against it.
// The unknown-outcome message stays the caller's.

/** A call no poll took within this long never ran. */
export const NOT_TAKEN_MS = 10_000;

/** Arm both deadlines. `watching`: a poll is waiting for a job right now.
 * The returned function clears them and runs nothing. */
export function armDesktopDeadline(input: {
  timeoutMs: number;
  sent: () => boolean;
  watching: () => boolean;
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
  // While a poll waits, re-arm after each quiet 10-second window: a poll
  // parked behind a long job of the computer's own takes the call later.
  let notTaken: NodeJS.Timeout | undefined;
  const arm = () => {
    notTaken = setTimeout(() => {
      if (input.sent()) return;
      if (input.watching()) arm();
      else finish(input.onNotTaken);
    }, Math.min(NOT_TAKEN_MS, input.timeoutMs));
  };
  arm();
  const unknown = setTimeout(() => finish(input.onUnknown), input.timeoutMs);
  return () => finish(() => {});
}
