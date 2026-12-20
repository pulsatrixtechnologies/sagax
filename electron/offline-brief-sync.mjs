// One outstanding watch for the active organization. Fetch with the
// desktop session directly, never through the bundled page handler.
import { setTimeout as delay } from "node:timers/promises";

export function createBriefWatcher({ load, dataDir, fetch }) {
  let active;
  return (origin) => {
    if (origin === active?.origin) return;
    active?.controller.abort();
    active = undefined;
    if (!origin) return;
    const controller = new AbortController();
    active = { origin, controller };
    void follow(origin, controller.signal).catch(() => {
      if (!controller.signal.aborted) active = undefined;
    });
  };

  async function follow(origin, signal) {
    const { createOfflineBriefSync } = await load();
    const sync = createOfflineBriefSync(dataDir(), origin, async (route) => {
      const response = await fetch(origin + route, {
        credentials: "include", redirect: "error", cache: "no-store", bypassCustomProtocolHandlers: true,
        headers: { origin, accept: "application/json" },
        signal: AbortSignal.any([signal, AbortSignal.timeout(35_000)]),
      });
      if (!response.ok) throw new Error("Brief unavailable");
      const body = await response.json();
      signal.throwIfAborted();
      return body;
    });
    while (!signal.aborted) {
      try { await sync(true); }
      catch { await delay(15_000, undefined, { signal }); }
    }
  }
}
