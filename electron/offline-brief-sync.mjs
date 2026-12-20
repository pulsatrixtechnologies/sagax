// One outstanding watch for the active organization. Fetch with the
// desktop session directly, never through the bundled page handler.
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

// The organization server sends the session cookie again with every signed-in
// answer, and the cookie store reports each of those as a removal followed by
// an insertion of the same value. Only a session that really changed may
// invalidate: compare the cookie's value, never the event alone.
export function watchBriefSession(cookies, getOrigin, watchBriefs, { settleMs = 250 } = {}) {
  const known = new Map();
  const pending = new Map();
  const mark = value => createHash("sha256").update(String(value ?? "")).digest("hex");
  const invalidate = (host) => {
    const origin = getOrigin();
    if (origin && new URL(origin).hostname === host) watchBriefs(origin, null);
  };
  const settle = (key) => {
    clearTimeout(pending.get(key));
    pending.delete(key);
  };
  cookies.on("changed", (_event, cookie, cause, removed) => {
    if (!/_session_\d+_/.test(cookie.name)) return;
    const host = cookie.domain?.replace(/^\./, "") ?? "";
    const key = JSON.stringify([host, cookie.path ?? "/", cookie.name]);
    if (removed) {
      // The removed cookie carries the value the session had until now.
      if (!known.has(key)) known.set(key, mark(cookie.value));
      if (cause !== "overwrite") {
        settle(key);
        known.set(key, null);
        invalidate(host);
        return;
      }
      // An overwrite is followed by its insertion. Wait for it: the same
      // value is a renewal, and no insertion at all is a session that ended.
      settle(key);
      const timer = setTimeout(() => {
        pending.delete(key);
        known.set(key, null);
        invalidate(host);
      }, settleMs);
      timer.unref?.();
      pending.set(key, timer);
      return;
    }
    settle(key);
    const value = mark(cookie.value);
    if (cause === "inserted-no-value-change-overwrite" && !known.has(key)) known.set(key, value);
    if (known.get(key) === value) return;
    known.set(key, value);
    invalidate(host);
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
