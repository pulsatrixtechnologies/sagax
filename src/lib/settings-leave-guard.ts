// One Settings leave guard: an editor inside Settings that holds an unsaved
// draft registers it. The paths that leave that editor (close, another
// section, sub-page back, search) ask it before dropping the draft.
type LeaveGuard = () => Promise<boolean>;

let guard: LeaveGuard | null = null;

export function setSettingsLeaveGuard(next: LeaveGuard | null): void {
  guard = next;
}

/** True when leaving is allowed (nothing holds a draft, or the person agreed). */
export function settingsLeaveAllowed(): Promise<boolean> {
  return guard ? guard() : Promise.resolve(true);
}

/** Runs `leave` immediately when no draft is held, otherwise after the person agrees. */
export function runAfterSettingsLeave(leave: () => void): void {
  if (!guard) {
    leave();
    return;
  }
  void guard().then((ok) => {
    if (ok) leave();
  });
}
