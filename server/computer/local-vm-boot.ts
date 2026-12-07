// The boot of a Local VM's desktop: the moment its container was started, as
// its runtime reports it (ContainerComputerStatus.started_at). Absent when
// the desktop is stopped, or on a runtime that reports none.
//
// Two things hang on it (docs/code/computers.md):
// - The readiness walk (five commands inside the desktop and a whole
//   screenshot) passes once per boot for a caller that only mounts the
//   desktop's tools (containerComputerStatus `sameBootDesktop`). The first
//   screen call still walks the desktop before it acts (readyLocalVmForTurn).
// - The boot rides the bridge's launch, so an engine process kept from the
//   turn before is started fresh once the desktop was stopped and started
//   again (its bridge died with that boot), and is kept while it stays up.

/** runtime and container -> the boot its readiness walk last passed on */
const passed = new Map<string, string>();

/** One desktop's walk on the boot just inspected. */
export function desktopWalk(runtime: string | null, containerName: string, boot: string | null | undefined) {
  const key = `${runtime}\0${containerName}`;
  return {
    /** The walk already passed on this boot. Never true without a boot. */
    passedOnThisBoot: (): boolean => Boolean(boot) && passed.get(key) === boot,
    /** A walk just ended. A failed one is forgotten: the next mount walks again. */
    note: (ok: boolean): void => {
      if (ok && boot) passed.set(key, boot);
      else passed.delete(key);
    },
  };
}

/** The boot's share of the bridge's launch environment. */
export function bootLaunchEnv(boot: string | undefined): Record<string, string> {
  return boot ? { SAGAX_COMPUTER_BOOT: boot } : {};
}
