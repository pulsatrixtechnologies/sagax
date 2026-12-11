// @ts-nocheck
/** probeEngines (#1388). Pure move from server/index.ts. */
export type Host = Record<string, any>;

/** Between two engines' checks the loop turns once (setImmediate): the
 * timers and the I/O that waited run before the next process starts. No
 * fixed pause: 10 ms before each of twenty checks made the first read last
 * about 0.4 s instead of its slowest check. A routine's failed turn is held
 * until this read finishes (index-leaves/limitProbeHold.ts), the same wait
 * a chat backup already does, so a limit that lands in this window still
 * sees a second account that is signed in. */
const nextLoopTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

export function createProbeEngines(getHost: () => Host): any {
function probeEngines() {
  const host = getHost();

  host.engineProbeFlight ??= (async () => {
    const next = new Map<string, EngineProbe>();
    const check = async (entry) => {
      const at = Date.now();
      const pinned = host.selfCheckedEngine(entry.instanceId);
      if (pinned) {
        next.set(entry.instanceId, host.engineProbeOf(entry.instanceId, pinned, at));
        return;
      }
      if (!entry.live) {
        next.set(entry.instanceId, { instanceId: entry.instanceId, driver: entry.shadow.driverKind, installed: false, at });
        return;
      }
      const live = entry.live;
      let snapshot: { state: string; reason?: string; version?: string | null; authenticated?: boolean };
      try {
        snapshot = await Promise.race([
          live.snapshot(),
          new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error("probe timed out")), host.ENGINE_PROBE_TIMEOUT_MS).unref()),
        ]);
      } catch (error) {
        snapshot = { state: "unknown", reason: error instanceof Error ? error.message : String(error) };
      }
      const installed = snapshot.state === "available" || !host.CLI_MISSING.test(snapshot.reason ?? "");
      const ready = snapshot.state === "available" && snapshot.authenticated !== false;
      next.set(live.instanceId, { instanceId: live.instanceId, driver: live.driverKind, installed, ready, ...(snapshot.version ? { version: snapshot.version } : {}), at });
    };
    // The checks start one after the other, one turn of the loop apart
    // (#3598). Started all at once, every CLI was launched in one
    // synchronous stretch of the main thread: twenty process starts, 38 to
    // 252 ms during which the server did nothing else, often the moment a
    // turn was starting (a stale list is read again when Auto picks a
    // turn's model). The checks still run side by side; only their starts
    // are spread, each with the loop given back before the next.
    const checks: Promise<void>[] = [];
    for (const entry of host.registry.entries()) {
      if (checks.length && entry.live && !host.selfCheckedEngine(entry.instanceId)) await nextLoopTurn();
      const started = check(entry);
      // a failure is the flight's to report (Promise.all below), never an
      // unhandled rejection while the later starts are still being spread
      started.catch(() => {});
      checks.push(started);
    }
    await Promise.all(checks);
    // #3315: an engine a probe read signed out reads signed in now: its sign-out ends.
    for (const [instanceId, probe] of next) {
      if (probe.ready === true && host.engineProbes.get(instanceId)?.ready === false) host.engineSignedIn?.(instanceId);
    }
    host.engineProbes = next;
  })().finally(() => { host.engineProbeFlight = null; });
  return host.engineProbeFlight;

}
  return probeEngines;
}
