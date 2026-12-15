import { quickBarDragBundle, quickBarPermissions } from "./quick-bar-permission.mjs";

export function macCardOptions({ app, systemPreferences, status, open, relaunch, icon, pick }, runtime = process) {
  if (runtime.platform !== "darwin" || runtime.mas) return;
  const flag = "--resume-quick-bar";
  const index = runtime.argv.indexOf(flag);
  if (index > 0) runtime.argv.splice(index, 1);
  return {
    // The entry under the bar shows only once a press can start a pick: the
    // starter is called with the bar's page once nothing is left to grant.
    canPick: typeof pick === "function",
    pick,
    resume: index > 0,
    lists: quickBarPermissions(runtime.platform, runtime.getSystemVersion()),
    bundle: quickBarDragBundle(runtime.platform, app.isPackaged, runtime.execPath),
    ask: () => systemPreferences.isTrustedAccessibilityClient(true),
    status, open, icon,
    relaunch() {
      if (!runtime.argv.includes(flag)) runtime.argv.push(flag);
      relaunch();
    },
  };
}

// The OS may cache screen status until a relaunch. A drop is never proof of a grant.
export function permissionCard(options, contents, changed, initial = "entry") {
  const { lists, status, bundle } = options;
  let state = initial;
  let timer;
  let asked = false;
  let failed = false;
  let disposed = false;
  const granted = id => status(id) === "granted";
  const missing = () => lists.find(item => !granted(item.id));
  const page = () => lists.find(item => item.id === state);
  const screenWasOn = granted("screen");
  if (initial === "resume") state = missing() ? "closed" : "granted";
  if (initial === "before" && !missing()) state = "granted";

  function show(next) {
    clearInterval(timer);
    failed = false;
    state = next;
    if (page()) timer = setInterval(check, 1000);
    changed();
  }
  function check() {
    if (page() && granted(state)) advance();
  }
  function advance() {
    const next = missing();
    if (!next) return show("granted");
    open(next);
  }
  function open(item) {
    show(item.id);
    if (!asked && item.id === "accessibility" && !granted(item.id)) {
      asked = true;
      try { options.ask(); } catch { /* The system list also works without a prompt. */ }
    }
    // Requesting screen capture via desktopCapturer would read pixels before a pick.
    options.open(item.id, item.pane).catch(() => {
      if (!disposed && state === item.id) {
        failed = true;
        changed();
      }
    });
  }
  return {
    view: () => ({
      canPick: Boolean(options.canPick), state, failed, list: page()?.list, drag: Boolean(bundle),
      needs: Boolean(missing()), relaunch: !screenWasOn,
    }),
    act(action) {
      if (disposed) return;
      // A press on the bar's entry picks once nothing is left to grant. The guide
      // opened from Settings ("guide") never starts a pick.
      if (action === "pick" && options.canPick && !missing()) {
        if (state !== "entry") show("entry");
        return options.pick(contents);
      }
      if (action === "pick" || action === "guide") return show(missing() ? "before" : "granted");
      if (action === "dismiss" && state !== "entry") {
        return show(state === "granted" || state === "closed" ? "entry" : "closed");
      }
      if (action === "allow" && ["before", "closed"].includes(state)) return advance();
      if (action === "relaunch" && !screenWasOn && (state === "screen" || state === "granted")) {
        return options.relaunch();
      }
      if (!page()) return;
      if (action === "retry") return granted(state) ? advance() : open(page());
      const target = lists.find(item => item.id === action);
      if (target) return open(target);
      if (action === "drag" && bundle) {
        try { contents.startDrag({ file: bundle, icon: options.icon }); }
        catch { failed = true; changed(); }
      }
    },
    dispose() { disposed = true; clearInterval(timer); },
  };
}
