import { useEffect } from "react";

/** Browsers can release a screen lock while the tab is hidden. */
export function useScreenWake(active: boolean) {
  useEffect(() => {
    if (!active || !navigator.wakeLock) return;
    let held: WakeLockSentinel | undefined;
    let pending = false;
    let stopped = false;
    const acquire = async () => {
      if (stopped || pending || document.visibilityState !== "visible" || (held && !held.released)) return;
      pending = true;
      try {
        const lock = await navigator.wakeLock.request("screen");
        if (stopped) await lock.release();
        else held = lock;
      } catch {
        // Power saving or browser policy may deny the lock. Audio can continue.
      } finally {
        pending = false;
      }
    };
    document.addEventListener("visibilitychange", acquire);
    void acquire();
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", acquire);
      void held?.release().catch(() => undefined);
    };
  }, [active]);
}
