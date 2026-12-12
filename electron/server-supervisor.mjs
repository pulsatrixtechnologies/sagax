// The desktop owns one child, including while its health probe is pending.
// Startup port selection stays with the caller; runtime recovery retries the
// established port so existing renderer and Companion connections can recover.
export function createServerSupervisor({
  restart,
  stop,
  onReady,
  onPort = () => {},
  onUnavailable,
  onExhausted,
  log = () => {},
  retryDelaysMs = [1_000, 2_000, 4_000],
  stableUptimeMs = 60_000,
  now = () => performance.now(),
}) {
  let current = null;
  let readySince = null;
  let stopped = false;
  let paused = false;
  let attempts = 0;
  let timer = null;
  let shutdownPromise = null;
  // A restart that still owns its child (the boot outlived the probe, #6833).
  // Recovery must not report the server stopped, and must not fork a sibling,
  // until that child answers or the caller gives up.
  let unreaped = false;
  // Ownership lasts from watch to exit, even after a switch claims the
  // child. A claim revokes adoption rights only, never ownership.
  let pending = false;
  let claimed = false;
  let generation = 0;
  const isCurrent = (proc) => !stopped && current !== null && current === proc;
  const pendingChild = () => pending ? current : null;

  function holdPending(proc) {
    if (!isCurrent(proc) || claimed || pending || readySince !== null) return false;
    pending = true;
    return true;
  }

  function claimForStop(proc) {
    if (!isCurrent(proc)) return false;
    pending = false;
    claimed = true;
    unreaped = false;
    return true;
  }

  function claimPending(proc) {
    return pending && claimForStop(proc);
  }

  function ready(proc, port) {
    if (!isCurrent(proc) || claimed || (pending && paused)) return false;
    if (readySince !== null) return true;
    pending = false;
    unreaped = false;
    readySince = now();
    if (port !== undefined) onPort(port);
    onReady(proc);
    return true;
  }

  function adoptPending(proc, port) {
    return pending && ready(proc, port);
  }

  function holdUnreaped() {
    if (stopped || paused || !current || readySince !== null) return false;
    unreaped = true;
    log("server recovery is waiting on the child that is still running");
    return true;
  }

  // The late probe also ran out. The child never became the server.
  function giveUp() {
    if (stopped || paused || !unreaped) return false;
    unreaped = false;
    onExhausted();
    return true;
  }

  function schedule() {
    if (stopped || paused) return;
    if (attempts === retryDelaysMs.length) {
      onExhausted();
      return;
    }
    const delay = retryDelaysMs[attempts++];
    log(`server recovery attempt ${attempts}/${retryDelaysMs.length} in ${delay}ms`);
    timer = setTimeout(async () => {
      timer = null;
      if (paused) return;
      const startedIn = generation;
      let result;
      try {
        result = await restart();
      } catch (error) {
        log(`server recovery failed: ${error?.message ?? error}`);
        // A thrown start with a still-owned child is not permission to fork
        // a sibling. The caller must reap failed probes before returning.
        result = { abort: current !== null };
      }
      if (stopped || paused || startedIn !== generation) return;
      if (result?.proc && ready(result.proc)) return;
      // Adopted while this restart was still returning: the child is the server.
      if (readySince !== null) return;
      // pending: the caller kept the child and will ready() or giveUp() it.
      // An exit before the hold spends the rest of the budget instead of the dialog.
      if (result?.abort && result?.pending) {
        if (holdUnreaped()) return;
        if (stopped || paused) return;
        if (!current) {
          schedule();
          return;
        }
      }
      if (result?.abort) onExhausted();
      else schedule();
    }, delay);
    timer.unref?.();
  }

  function watch(proc) {
    if (stopped || current) throw new Error("Cannot replace an owned server child");
    current = proc;
    proc.once("exit", () => {
      // Late exits from a failed boot must not clear a replacement's state.
      if (current !== proc) return;
      const wasReady = readySince !== null && !claimed;
      const wasHeld = unreaped;
      if (wasReady && now() - readySince >= stableUptimeMs) attempts = 0;
      current = null;
      readySince = null;
      unreaped = false;
      pending = false;
      claimed = false;
      if (!stopped) onUnavailable();
      // A child we were still waiting on is an outage too: keep spending the
      // budget. A child that never reached ready and was never held is the
      // initial boot's own failure, and that path must not also schedule.
      if (wasReady || wasHeld) schedule();
    });
  }

  // A deliberate child stop (an environment switch) is not an outage: pause
  // drops any queued retry and holds recovery off until resume(). Exits and
  // onUnavailable still publish while paused; only scheduling is gated.
  function pause() {
    if (stopped) return;
    paused = true;
    generation++;
    // An in-flight probe predating the switch must not adopt on resume.
    if (current && readySince === null) claimForStop(current);
    clearTimeout(timer);
    timer = null;
  }

  function resume() {
    paused = false;
  }

  function shutdown() {
    if (shutdownPromise) return shutdownPromise;
    stopped = true;
    clearTimeout(timer);
    timer = null;
    const proc = current;
    const graceful = readySince !== null;
    pending = false;
    readySince = null;
    unreaped = false;
    onUnavailable();
    shutdownPromise = Promise.resolve(stop(proc, { graceful }));
    return shutdownPromise;
  }

  return {
    watch, ready, isCurrent, isPaused: () => paused, ownedChild: () => current,
    pause, resume, shutdown, giveUp, pendingChild, claimPending, holdPending, adoptPending, claimForStop,
    isClaimed: (proc) => isCurrent(proc) && claimed,
  };
}
