// The desktop owns one child, including while its health probe is pending.
// Startup port selection stays with the caller; runtime recovery retries the
// established port so existing renderer and Companion connections can recover.
export function createServerSupervisor({
  restart,
  stop,
  onReady,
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
  // Every child a start left behind that nobody reaped: a timed-out or stuck
  // boot, or the target child of a failed environment switch (#6833). No
  // caller may read the child as dead while one of these still lives, and a
  // new start must not fork a sibling onto a port one of them holds. Each
  // pending child carries the live claim token that ready() spends and that
  // its exit handler replaces with the string "dead".
  const pendingClaims = new Map();
  const claimToken = {};

  const isCurrent = (proc) => !stopped && current === proc;

  // A live child no start adopted yet. The switch's stopChild reads this, not
  // its own reference to a ready child: a child can be owned without being
  // ready (#6833).
  function pendingChild() {
    for (const [proc, claimed] of pendingClaims) if (claimed === claimToken && isCurrent(proc)) return proc;
    return null;
  }

  // Claim a pending child for this start (it becomes the start's child):
  // the claim is spent. A claim that is not the live token (the exit handler
  // already replaced it with "dead") reports false, so a late adoption of a
  // dead child never succeeds.
  function takePending(proc) {
    if (pendingClaims.get(proc) !== claimToken) return false;
    pendingClaims.delete(proc);
    return true;
  }

  function ready(proc) {
    if (!isCurrent(proc)) return false;
    takePending(proc);
    // A late adopt of the child startup already accepted must not run the
    // desktop's ready work a second time (identity, machine worker, reloads).
    if (readySince !== null) return true;
    readySince = now();
    onReady(proc);
    return true;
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
      let result;
      try {
        result = await restart();
      } catch (error) {
        log(`server recovery failed: ${error?.message ?? error}`);
        // A thrown start with a still-owned child is not permission to fork
        // a sibling. The caller must reap failed probes before returning.
        result = { abort: current !== null };
      }
      if (stopped || paused) return;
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
      const wasReady = readySince !== null;
      const wasHeld = unreaped;
      if (wasReady && now() - readySince >= stableUptimeMs) attempts = 0;
      current = null;
      readySince = null;
      unreaped = false;
      // The pending child is gone: its claim is "dead", so a late adoption
      // of it cannot claim, and a live sibling of a still-pending child
      // stays out of the map.
      if (pendingClaims.get(proc) === claimToken) pendingClaims.set(proc, "dead");
      onUnavailable();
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
    clearTimeout(timer);
    timer = null;
  }

  function resume() {
    paused = false;
  }

  // The caller (an environment switch) took this pending child over: it will
  // reap it or adopt it, and the supervisor stops tracking it as pending.
  function claimPending(proc) {
    return takePending(proc);
  }

  // A child a start left behind that nobody reaped: a timed-out or stuck boot,
  // or a failed switch's target child (#6833). Registering it before the next
  // start lets that start's watch() take its place and refuse to fork a
  // sibling onto the port the pending child still holds.
  function holdPending(proc) {
    if (stopped || pendingClaims.has(proc)) return false;
    pendingClaims.set(proc, claimToken);
    return true;
  }

  // A pending child the caller is done with (its start failed and its own
  // code reaped it): drop the claim so no later start trips over it.
  function forgetPending(proc) {
    pendingClaims.delete(proc);
  }

  function shutdown() {
    if (shutdownPromise) return shutdownPromise;
    stopped = true;
    clearTimeout(timer);
    timer = null;
    const proc = current;
    current = null;
    readySince = null;
    unreaped = false;
    onUnavailable();
    shutdownPromise = Promise.resolve(stop(proc));
    return shutdownPromise;
  }

  return { watch, ready, isCurrent, isPaused: () => paused, pause, resume, shutdown, giveUp, pendingChild, claimPending, holdPending, forgetPending };
}
