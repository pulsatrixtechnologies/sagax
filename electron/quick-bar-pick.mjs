import { createQuickBarReader } from "./quick-bar-native.mjs";

function privateTarget(target) {
  return target?.kind === "privateBot" && target.roomId == null &&
    ["account", "viewer", "botId", "threadId"].every(key =>
      typeof target[key] === "string" && target[key].trim());
}

function content(kind, value) {
  if (!value?.app?.trim()) return null;
  const { app, text = "", title = "", png } = value;
  if (kind === "region") return png?.length ? { kind, app, png } : null;
  const pick = { kind, app, text, ...(value.icon ? { icon: value.icon } : {}), ...(value.window ? { window: value.window } : {}) };
  if (kind === "selection") return text.trim() ? pick : null;
  return title.trim() || text.trim() ? { ...pick, title } : null;
}

// Main only. Bind userAction to a trusted local gesture, never to a bot
// command. currentTarget is the host's live private conversation, including
// a revision that changes on navigation even if the person comes back.
export function createPickSession({ currentTarget, onPick, onClose, ...deps }) {
  const reader = createQuickBarReader(deps);
  if (!reader) return null;
  let active;
  function userAction(event, mode) {
    if (event?.isTrusted !== true || !["voice", "chat"].includes(mode)) return null;
    active?.cancel();
    const origin = currentTarget();
    if (!privateTarget(origin) || origin.revision == null) return null;
    const { account, viewer, botId, threadId, revision } = origin;
    const target = Object.freeze({ account, viewer, botId, threadId, revision });
    let pick, idle, hovering, drag;
    let choosing = false;
    const pending = new Set();

    function close(reason) {
      if (active !== session) return;
      active = null;
      clearTimeout(idle);
      for (const stop of pending) stop(null);
      pick?.close();
      onClose(reason);
    }
    function current() {
      if (active !== session) return false;
      const live = currentTarget();
      if (privateTarget(live) && Object.keys(target).every(key => live[key] === target[key])) return true;
      close("cancelled");
      return false;
    }
    function activity() {
      if (!current()) return false;
      clearTimeout(idle);
      idle = setTimeout(() => close("idle"), 15_000);
      return true;
    }
    async function read(operation) {
      if (!current()) return null;
      let stop;
      const cancelled = new Promise(resolve => { stop = resolve; });
      pending.add(stop);
      const timer = setTimeout(() => {
        if (current()) close("timeout");
      }, 750);
      try {
        return await Promise.race([operation(), cancelled]);
      } catch {
        if (current()) close("unavailable");
        return null;
      } finally {
        pending.delete(stop);
        clearTimeout(timer);
      }
    }
    // more: the person holds the add key, so a pick is delivered and the session goes on for the next one.
    // stays: asked when there was nothing to read; true keeps the session for another try (#11705).
    async function choose(kind, operation, more = false, stays = undefined) {
      if (choosing || !activity()) return;
      choosing = true;
      if (hovering) await hovering;
      const value = await read(operation);
      if (!current()) return;
      const result = content(kind, value);
      if (more && result) {
        choosing = false;
        onPick(target, result);
        return;
      }
      if (!result && stays?.()) {
        choosing = false;
        return;
      }
      try {
        if (result) onPick(target, result);
      } finally {
        close(result ? "picked" : "unavailable");
      }
    }
    const session = {
      cancel: () => close("cancelled"),
      keyDown(key) { if (key === "Escape") close("cancelled"); },
      activity,
      async hover(point) {
        if (choosing || drag || !activity() || hovering) return null;
        hovering = read(() => pick.hover(point));
        const frame = await hovering;
        hovering = null;
        return current() && !choosing && !drag ? frame : null;
      },
      // The app under the pointer (name and icon) and the element's title, between two hovers.
      async source(point) {
        if (choosing || drag || !current() || hovering) return null;
        const at = { ...point };
        hovering = read(() => pick.source(at));
        const found = await hovering;
        hovering = null;
        if (!current() || choosing || drag || typeof found?.app !== "string") return null;
        const { app, icon, title, window } = found;
        return { app, ...typeof icon === "string" ? { icon } : {}, ...typeof title === "string" ? { title } : {},
          ...typeof window === "string" ? { window } : {} };
      },
      element(point, more = false, stays = undefined) {
        const at = { ...point };
        if (!drag) return choose("element", () => pick.element(at), more === true, stays);
      },
      selection() {
        if (!drag) return choose("selection", () => pick.selection());
      },
      // Mouse-up can arrive before AX has identified the drag origin.
      startRegion(point) {
        if (choosing || drag || !activity()) return;
        const start = { ...point };
        drag = Promise.resolve(hovering).then(() => read(() => pick.startRegion(start)));
      },
      finishRegion(point) {
        if (!drag) return;
        const end = { ...point };
        return choose("region", async () => (await drag)?.(end));
      },
    };
    active = session;
    pick = reader.beginPick(current, () => close("secure"));
    if (!pick || !activity()) {
      close("unavailable");
      return null;
    }
    return session;
  }
  return { userAction };
}
