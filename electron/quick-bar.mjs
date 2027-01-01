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
  Tray, nativeImage, permissions, menuChanged, page, focusMain, url, preload, session, quit, usage, log }) {
  const mac = platform === "darwin";
  let panel, owner, roster, card;
  let resume = permissions?.resume;
  // A pick asked for from outside the bar, held until the bar's page has published its conversation.
  let held;
  const key = createCaptureHotkey({ name: "quick bar", globalShortcut, onPress: () => toggle(), log });
  const dotKey = createCaptureHotkey({ name: "Dot panel", globalShortcut, onPress: () => toggle("dot"), log });
  let tray, dotId;
  function syncDot() {
    const dot = roster?.dot;
    const bot = dot && roster.bots.find(item => item.id === dot.botId);
    const chord = bot && dot.chord;
    dotKey.sync(typeof chord === "string" ? chord.replace("meta+", "Command+") : null, Boolean(chord));
    if (!bot || !dot.visible || !bot.icon?.startsWith("data:image/png;base64,")) {
      tray?.destroy();
      tray = undefined;
      return;
    }
    const icon = nativeImage.createFromDataURL(bot.icon).resize({ width: 18, height: 18 });
    if (!tray) {
      tray = new Tray(icon);
      tray.on("click", () => toggle("dot"));
    } else tray.setImage(icon);
    tray.setToolTip(bot.name);
  }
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
    if (panel && view?.voice?.call) return fold(!folded);
    if (panel && (initial !== "dot" || dotId)) return close();
    if (panel) close();
    dotId = initial === "dot" ? roster.dot?.botId : undefined;
    if (initial === "dot" && !dotId) return;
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
    const guide = !dotId && permissions ? permissionCard(permissions, win.webContents, render, initial) : null;
    card = guide;
    if (dotId) {
      const anchor = tray?.getBounds();
      const area = screen.getDisplayNearestPoint(anchor ?? screen.getCursorScreenPoint()).workArea;
      place = { x: anchor ? anchor.x + anchor.width / 2 : area.x + area.width / 2, y: area.y };
      win.on("blur", () => {
        if (panel !== win || folded) return;
        if (view?.voice?.call) fold(true);
        else close();
      });
    }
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
      held = undefined;
      card = null;
      panel = null;
      owner = null;
      view = null;
      if (!source.isDestroyed()) source.send("quick:action", { kind: "close" });
    });
    win.webContents.on("render-process-gone", reset);
    win.once("ready-to-show", () => {
      // A pick may already cover the screen: showing the bar now would take the pointer's layer back.
      if (panel !== win || source !== page() || permissions?.pick?.active?.()) return;
      win.show();
      win.focus();
    });
    win.webContents.once("did-finish-load", () => {
      if (panel === win && source === page()) source.send("quick:action", { kind: "start", ...dotId && { dot: true, botId: dotId }, ...held?.botId && { botId: held.botId } });
    });
    void win.loadURL(url()).catch(reset);
  }
  const fromPage = event => {
    const source = page();
    return Boolean(source) && source === event.sender && source.mainFrame === event.senderFrame;
  };
  function current(event, sender) {
    return panel && owner === page() && event.sender === sender && event.senderFrame === sender.mainFrame;
  }
  if (mac) {
    // The composer's + menu: the key to show (null where pointing cannot start), then the start itself.
    ipcMain.on("quick:pointing", event => {
      event.returnValue = fromPage(event) ? pointing() : null;
    });
    ipcMain.on("quick:point", (event, botId) => {
      // The second press of a double click opens the app instead: the pointing the first one began is dropped.
      if (fromPage(event) && botId === null) return held || permissions?.pick?.active?.() ? close() : undefined;
      if (fromPage(event) && typeof botId === "string" && roster?.bots.some(bot => bot.id === botId)) point(botId);
    });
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
      pickHeld();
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
        const width = Math.min(dotId ? 416 : floating ? 488 : entry ? 728 : BAR_WIDTH, area.width);
        // What shows under a moved bar hangs from where the bar is; an unmoved one keeps its centre places.
        const spot = place ?? { x: area.x + area.width / 2,
          y: area.y + (floating ? area.height - height - 30 : entry ? Math.floor(area.height * 0.4) - 24 : Math.floor(area.height * 0.24)) };
        panel.setBounds(clampToDisplays({ x: Math.round(spot.x - width / 2), y: spot.y, width, height }, [area]));
      }
      if (["read", "choose", "send", "open", "call", "callText", "dictate", "voiceHelp"].includes(action?.kind)) owner.send("quick:action", action);
      if (action?.kind === "open" || (action?.kind === "voiceHelp" && action.action === "open-connections")) {
        close();
        focusMain();
      }
    });
  }
  const canPoint = () => Boolean(roster && permissions?.canPick);
  // The key shown for pointing: none where the Quick bar's key only opens the bar on its quick entry.
  const pointKey = () => (roster?.quickEntry ? undefined : key.accelerator || undefined);
  const pointing = () => (canPoint() ? { shortcut: pointKey() ?? null } : null);
  function pickHeld() {
    if (!held || !view) return;
    // The composer can ask after the bar loads but before its first snapshot.
    if (held.botId && view.selected !== held.botId) {
      if (!held.requested) {
        held.requested = true;
        owner.send("quick:action", { kind: "start", botId: held.botId });
      }
      return;
    }
    held = undefined;
    card?.act("pick");
  }
  // Starting to point from outside the bar (the app menu, or the composer for its own bot): the bar opens
  // first if it is closed, and picks once its page has published that conversation. A second ask while one
  // is under way does nothing.
  function point(botId) {
    if (!canPoint() || !page() || held || permissions.pick?.active?.()) return;
    held = { botId };
    if (!panel) return toggle();
    fold(false);
    panel.focus();
    pickHeld();
  }
  let commandLabel, shown;
  function syncKey(enabled) {
    const wanted = Boolean(roster && enabled);
    const holds = key.sync(shortcut, wanted);
    commandLabel = roster && roster.labels.bar + "…" + (wanted && !holds ? " (" + roster.labels.unavailable + ")" : "");
    // Everything a menu draws from here: the app menu is rebuilt only when it changes.
    const next = JSON.stringify([commandLabel, key.accelerator, pointKey(), canPoint() && roster.labels.point]);
    if (next === shown) return;
    shown = next;
    menuChanged?.();
  }
  function pointItem() {
    // A page from before this entry sends no words for it.
    if (!canPoint() || !roster.labels.point) return;
    // The keys belong to the Quick bar's global shortcut; the entry only shows them.
    return { label: roster.labels.point + "…", accelerator: pointKey(),
      registerAccelerator: false, click: () => point() };
  }
  function entry() {
    if (!roster) return;
    return { label: commandLabel, click: () => toggle() };
  }
  return {
    entry,
    pointItem,
    pointing,
    syncKey,
    sync(data, enabled) {
      const previous = roster;
      roster = mac && Array.isArray(data?.bots) && data.bots.length && data.labels ? data : null;
      if (!roster || owner !== page() || roster.scope !== previous?.scope) close();
      if (panel && dotId && dotId !== roster?.dot?.botId && !view?.voice?.call) close();
      syncDot();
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
    dispose() { tray?.destroy(); dotKey.dispose(); key.dispose(); close(); },
  };
}
