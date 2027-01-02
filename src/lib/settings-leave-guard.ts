// Advanced can hold both a daily log and export settings. Each editor
// removes only its own registration. One discard prompt covers the page.
type LeaveGuard = () => Promise<boolean>;
const guards = new Set<LeaveGuard>();

export function registerSettingsLeaveGuard(guard: LeaveGuard): () => void {
  guards.add(guard);
  return () => { guards.delete(guard); };
}

export function hasSettingsDraft(): boolean {
  return guards.size > 0;
}

/** True when leaving is allowed (nothing holds a draft, or the person agreed). */
export function settingsLeaveAllowed(): Promise<boolean> {
  const guard = guards.values().next().value;
  return guard ? guard() : Promise.resolve(true);
}

/** Runs `leave` immediately when no draft is held, otherwise after the person agrees. */
export function runAfterSettingsLeave(leave: () => void): void {
  if (!hasSettingsDraft()) {
    leave();
    return;
  }
  void settingsLeaveAllowed().then((ok) => {
    if (ok) leave();
  });
}
