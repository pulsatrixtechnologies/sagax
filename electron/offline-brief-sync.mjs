// One outstanding watch for the active organization. Fetch with the
// desktop session directly, never through the bundled page handler.
import { setTimeout as delay } from "node:timers/promises";

export function watchBriefSession(cookies, getOrigin, watchBriefs) {
  // Invalidate on session replacement before the identity request can finish.
  cookies.on("changed", (_event, cookie) => {
    const origin = getOrigin();
    if (!origin || !/_session_\d+_/.test(cookie.name)) return;
    if (cookie.domain?.replace(/^\./, "") === new URL(origin).hostname) watchBriefs(origin, null);
  });
}

export function createBriefWatcher({ load, dataDir, fetch }) {
  let active;
  let api;
  return (origin, person) => {
    const sameOrigin = origin && origin === active?.origin;
    if (sameOrigin && (person === undefined || (person && person === active.person))) return;
    active?.controller.abort();
    active = undefined;
    if (!origin) return;
    if (sameOrigin) api?.clearOfflineBriefScope(dataDir(), origin);
    const controller = new AbortController();
    active = { origin, controller, person };
    void follow(origin, controller.signal, sameOrigin).catch(() => {
      if (!controller.signal.aborted) active = undefined;
    });
  };

  async function follow(origin, signal, reset) {
    const loaded = await load();
    signal.throwIfAborted();
    if (!api && reset) loaded.clearOfflineBriefScope(dataDir(), origin);
    api = loaded;
    const sync = api.createOfflineBriefSync(dataDir(), origin, async (route) => {
      const response = await fetch(origin + route, {
        credentials: "include", redirect: "error", cache: "no-store", bypassCustomProtocolHandlers: true,
        headers: { origin, accept: "application/json" },
        signal: AbortSignal.any([signal, AbortSignal.timeout(35_000)]),
      });
      signal.throwIfAborted();
      if (response.status === 401 || response.status === 403 || response.status === 404) {
        if (route.startsWith("/api/bots?") || response.status === 401) {
          api.clearOfflineBriefScope(dataDir(), origin);
        }
        throw new api.BriefAccessDenied();
      }
      if (!response.ok) throw new Error("Brief unavailable");
      const body = await response.json();
      signal.throwIfAborted();
      if (route.startsWith("/api/bots?") && body?.person) active.person = body.person;
      return body;
    }, signal);
    while (!signal.aborted) {
      try { await sync(true); }
      catch { await delay(15_000, undefined, { signal }); }
    }
  }
}
