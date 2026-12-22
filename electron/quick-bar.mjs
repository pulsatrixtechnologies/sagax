export { macCardOptions } from "./quick-bar-card.mjs";
import { permissionCard } from "./quick-bar-card.mjs";
import { clampToDisplays } from "./retro-assistant-window.mjs";
import { createCaptureHotkey } from "./screen-capture-hotkey.mjs";

export function workMark(bots) {
  if (!Array.isArray(bots)) return "";
  if (bots.some(bot => bot?.waiting)) return "!";
  return bots.some(bot => bot?.busy) ? "…" : "";
}

const shortcut = "Alt+Space";
// The Quick bar's window: the compact bar at its widest (440 at 112.5 %, so 495) in a frame of 24 on each side,
// with what hangs under it (D-20261217-018).
const BAR_WIDTH = 544;

/** Where the Quick bar opens on a screen's work area (D-20261217-017): centred, a quarter down, as the
 * large bar did. The point layer draws the bar there too, never in a corner. */
export function barPlace(area) {
  const width = Math.min(BAR_WIDTH, area.width);
  return { x: area.x + Math.round((area.width - width) / 2), y: area.y + Math.floor(area.height * 0.24), width };
}

// One panel per visible account. Only its page has the store and can send.
export function createQuickBar({ platform, BrowserWindow, Menu, screen, ipcMain, globalShortcut,
  nativeImage, permissions, menuChanged, page, focusMain, url, preload, session, quit, usage, log }) {
  const mac = platform === "darwin";
  let panel, owner, roster, card;
  let resume = permissions?.resume;
  const key = createCaptureHotkey({ name: "quick bar", globalShortcut, onPress: () => toggle(), log });
  let view, expanded;
  let folded = false;
  // Where the person dragged this bar (its top and its middle), and the pointer's hold on it.
  // A new bar has neither: it always opens at the centre.
  let place, grip;
  // The page's view goes out with the guide's state beside it, when this Mac has a guide.
  function send(data) {
    panel.webContents.send("quick:view", card ? { ...data, permission: card.view() } : data);
  }
  function render() {
    if (view && panel && owner === page()) send(folded ? { ...view, voice: { ...view.voice, folded } } : view);
  }
  function fold(next) {
    if (!panel || (next && !view?.voice?.call) || next === folded) return;
    folded = next;
    if (next) expanded = panel.getBounds();
    const area = screen.getDisplayMatching(expanded).workArea;
    const width = Math.min(216, area.width);
    panel.setBounds(next
      ? { x: area.x + Math.round((area.width - width) / 2), y: area.y, width, height: 68 }
      : expanded);
    send(view.voice.call ? { ...view, voice: { ...view.voice, folded } } : view);
    if (next) panel.blur();
    else panel.focus();
  }
  function close() {
    panel?.destroy();
  }
  // The page says when the pointer takes the bar and when it moves; the shell reads where the pointer is,
  // in the points the window's bounds use. The bar follows by the spot it was grabbed at (kept from its middle,
  // so a change of width under the hold moves nothing), whole inside the work area of the screen the pointer
  // is on: it crosses to any screen and never leaves them all.
  function drag(kind) {
    if (folded) return;
    const { x, y } = screen.getCursorScreenPoint();
    const bounds = panel.getBounds();
    if (kind === "grab") grip = { x: bounds.x + bounds.width / 2 - x, y: bounds.y - y };
    else if (grip) {
      const next = clampToDisplays({ ...bounds, x: x + grip.x - bounds.width / 2, y: y + grip.y },
        [screen.getDisplayNearestPoint({ x, y }).workArea]);
      place = { x: next.x + next.width / 2, y: next.y };
      panel.setBounds(next);
    }
  }
  function toggle(initial) {
    if (!mac || !roster || !page()) return;
    if (panel) return view?.voice?.call ? fold(!folded) : close();
    const source = page();
    owner = source;
    const { x, y, width } = barPlace(screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea);
    const win = new BrowserWindow({
      x, y, width, height: 112,
      show: false, frame: false, transparent: true, hasShadow: false, resizable: false,
      focusable: true, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, acceptFirstMouse: true,
      webPreferences: { preload, session: session() ?? undefined, sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    panel = win;
    folded = false;
    view = null;
    place = grip = undefined;
    const guide = permissions && permissionCard(permissions, win.webContents, render, initial);
    card = guide;
    win.setAlwaysOnTop(true, "floating");
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", event => event.preventDefault());
    const reset = () => { if (win === panel) close(); };
    source.once("did-start-loading", reset);
    source.once("destroyed", reset);
    win.once("closed", () => {
      source.removeListener("did-start-loading", reset);
      source.removeListener("destroyed", reset);
      guide?.dispose();
      if (panel !== win) return;
      card = null;
      panel = null;
      owner = null;
      view = null;
      if (!source.isDestroyed()) source.send("quick:action", { kind: "close" });
    });
    win.webContents.on("render-process-gone", reset);
    win.once("ready-to-show", () => {
      if (panel !== win || source !== page()) return;
      win.show();
      win.focus();
    });
    win.webContents.once("did-finish-load", () => {
      if (panel === win && source === page()) source.send("quick:action", { kind: "start" });
    });
    void win.loadURL(url()).catch(reset);
  }
  function current(event, sender) {
    return panel && owner === page() && event.sender === sender && event.senderFrame === sender.mainFrame;
  }
  if (mac) {
    ipcMain.on("quick:permissions", event => {
      const source = page();
      if (!permissions || !source || source !== event.sender || source.mainFrame !== event.senderFrame) return;
      if (panel) {
        if (owner !== source) return;
        fold(false);
        card.act("guide");
        panel.focus();
      } else toggle("before");
    });
    ipcMain.on("quick:snapshot", (event, data) => {
      if (!current(event, owner)) return;
      if (!data) return close();
      view = data;
      if (folded && !data.voice?.call) {
        if (!data.voice?.error) return close();
        return fold(false);
      }
      render();
    });
    ipcMain.on("quick:input", (event, action) => {
      if (!current(event, panel?.webContents)) return;
      if (action?.kind === "permission") return card?.act(action.action);
      if (action?.kind === "expand") return fold(false);
      if (action?.kind === "fold") return fold(true);
      if (action?.kind === "close") return view?.voice?.call ? fold(true) : close();
      if (action?.kind === "grab" || action?.kind === "move") return drag(action.kind);
      if (!folded && action?.kind === "size" && Number.isFinite(action.height)) {
        const bounds = panel.getBounds();
        const area = screen.getDisplayMatching(bounds).workArea;
        const floating = action.card === true;
        const height = Math.max(112, Math.min(Math.ceil(action.height), area.height));
        const entry = view?.entry && !view.voice?.call && !floating;
        const width = Math.min(floating ? 488 : entry ? 728 : BAR_WIDTH, area.width);
        // What shows under a moved bar hangs from where the bar is; an unmoved one keeps its centre places.
        const spot = place ?? { x: area.x + area.width / 2,
          y: area.y + (floating ? area.height - height - 30 : entry ? Math.floor(area.height * 0.4) - 24 : Math.floor(area.height * 0.24)) };
        panel.setBounds(clampToDisplays({ x: Math.round(spot.x - width / 2), y: spot.y, width, height }, [area]));
      }
      if (["choose", "send", "open", "call", "callText", "dictate", "voiceHelp"].includes(action?.kind)) owner.send("quick:action", action);
      if (action?.kind === "open" || (action?.kind === "voiceHelp" && action.action === "open-connections")) {
        close();
        focusMain();
      }
    });
  }
  let commandLabel;
  function syncKey(enabled) {
    const wanted = Boolean(roster && enabled);
    const held = key.sync(shortcut, wanted);
    const label = roster && roster.labels.bar + "…" + (wanted && !held ? " (" + roster.labels.unavailable + ")" : "");
    if (label === commandLabel) return;
    commandLabel = label;
    menuChanged?.();
  }
  function entry() {
    if (!roster) return;
    return { label: commandLabel, click: () => toggle() };
  }
  // The app menu's Point at screen entry: the pick the bar's own entry starts,
  // opened straight away. A bar that is not open opens first and hides under
  // the layer; the starter refuses to run twice (its own active guard).
  function startPointing() {
    if (!mac || !roster || !page()) return;
    if (!panel) toggle();
    card?.act("pick");
  }
  return {
    entry,
    startPointing,
    syncKey,
    sync(data, enabled) {
      const previous = roster;
      roster = mac && Array.isArray(data?.bots) && data.bots.length && data.labels ? data : null;
      if (!roster || owner !== page() || roster.scope !== previous?.scope) close();
      syncKey(enabled);
      if (resume && roster && page()) {
        resume = false;
        toggle("resume");
      }
    },
    // The menu of the menu bar item: the bar with its key, the bots, the app, Usage, Settings, then Quit. A bot's row
    // reads "Name · Role" as the page wrote it and opens the app on that bot. The keys are shown, never taken here.
    click(tray, figure = "") {
      if (!roster) return usage();
      const { labels, bots, scope } = roster;
      const target = page();
      const here = fn => () => { if (target === page() && roster?.scope === scope) fn(); };
      tray.popUpContextMenu(Menu.buildFromTemplate([
        { ...entry(), accelerator: key.accelerator || undefined, registerAccelerator: false, click: here(() => toggle()) },
        { type: "separator" },
        ...bots.map(bot => ({
          label: String(bot.label ?? bot.name).replace(/\s+/g, " ").trim().slice(0, 60) + (bot.waiting || bot.busy ? " " + workMark([bot]) : "") + (bot.unread ? " ●" : ""),
          icon: typeof bot.icon === "string" && bot.icon.startsWith("data:image/png;base64,")
            ? nativeImage.createFromDataURL(bot.icon).resize({ width: 18, height: 18 }) : undefined,
          click: here(() => { focusMain(); target.send("desktop:open-bot", { botId: bot.id }); }),
        })),
        { type: "separator" },
        { label: labels.app, click: here(focusMain) },
        { label: figure ? `${labels.usage} · ${figure}` : labels.usage, click: here(usage) },
        { label: labels.settings + "…", accelerator: "CmdOrCtrl+,", registerAccelerator: false,
          click: here(() => { focusMain(); target.send("app:open-settings"); }) },
        { type: "separator" },
        { label: labels.quit, click: quit },
      ]));
    },
    dispose() { key.dispose(); close(); },
  };
}
