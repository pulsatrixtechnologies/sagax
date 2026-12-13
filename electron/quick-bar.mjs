export { macCardOptions } from "./quick-bar-card.mjs";
import { permissionCard } from "./quick-bar-card.mjs";
import { createCaptureHotkey } from "./screen-capture-hotkey.mjs";

const shortcut = "Alt+Space";

// One panel per visible account. Only its page has the store and can send.
export function createQuickBar({ platform, BrowserWindow, Menu, screen, ipcMain, globalShortcut,
  nativeImage, permissions, menuChanged, page, focusMain, url, preload, session, quit, usage, log }) {
  const mac = platform === "darwin";
  let panel, owner, roster, card, snapshot;
  let resume = permissions?.resume;
  function render() {
    if (snapshot && panel && owner === page()) {
      panel.webContents.send("quick:view", { ...snapshot, permission: card?.view() });
    }
  }
  const key = createCaptureHotkey({ name: "quick bar", globalShortcut, onPress: () => toggle(), log });
  function close() {
    panel?.destroy();
  }
  function toggle(botId, initial) {
    if (!mac || !roster || !page()) return;
    if (panel) {
      if (!botId) return close();
      close();
    }
    const source = page();
    owner = source;
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    const width = Math.min(728, area.width);
    const y = area.y + Math.floor(area.height * 0.24);
    const win = new BrowserWindow({
      x: area.x + Math.round((area.width - width) / 2), y, width, height: 112,
      show: false, frame: false, transparent: true, hasShadow: false, resizable: false,
      focusable: true, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true,
      webPreferences: { preload, session: session() ?? undefined, sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    panel = win;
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
      snapshot = card = null;
      panel = null;
      owner = null;
      if (!source.isDestroyed()) source.send("quick:action", { kind: "close" });
    });
    win.webContents.on("render-process-gone", reset);
    win.once("ready-to-show", () => {
      if (panel !== win || source !== page()) return;
      win.show();
      win.focus();
    });
    win.webContents.once("did-finish-load", () => {
      if (panel === win && source === page()) source.send("quick:action", { kind: "start", botId });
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
        card.act("pick");
        panel.focus();
      } else toggle(undefined, "before");
    });
    ipcMain.on("quick:snapshot", (event, data) => {
      if (!current(event, owner)) return;
      if (!data) return close();
      snapshot = data;
      render();
    });
    ipcMain.on("quick:input", (event, action) => {
      if (!current(event, panel?.webContents)) return;
      if (action?.kind === "permission") return card?.act(action.action);
      if (action?.kind === "close") return close();
      if (action?.kind === "size" && Number.isFinite(action.height)) {
        const bounds = panel.getBounds();
        const area = screen.getDisplayMatching(bounds).workArea;
        const floating = action.card === true;
        const height = Math.max(112, Math.min(Math.ceil(action.height), area.height));
        const top = floating ? area.height - height - 30 : Math.floor(area.height * 0.24);
        const width = Math.min(floating ? 488 : 728, area.width);
        panel.setBounds({ width, height, x: area.x + Math.round((area.width - width) / 2),
          y: area.y + Math.max(0, Math.min(top, area.height - height)) });
      }
      if (["choose", "send", "open"].includes(action?.kind)) owner.send("quick:action", action);
      if (action?.kind === "open") {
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
  return {
    entry,
    syncKey,
    sync(data, enabled) {
      const previous = roster;
      roster = mac && Array.isArray(data?.bots) && data.bots.length && data.labels ? data : null;
      if (!roster || owner !== page() || roster.scope !== previous?.scope) close();
      syncKey(enabled);
      if (resume && roster && page()) {
        resume = false;
        toggle(undefined, "resume");
      }
    },
    click(tray) {
      if (!roster) return usage();
      const { labels, bots, scope } = roster;
      const target = page();
      const here = fn => () => { if (target === page() && roster?.scope === scope) fn(); };
      tray.popUpContextMenu(Menu.buildFromTemplate([
        { ...entry(), accelerator: key.accelerator || undefined, registerAccelerator: false, click: here(() => toggle()) },
        { type: "separator" },
        { label: labels.heading, enabled: false },
        ...bots.map(bot => ({
          label: String(bot.name).replace(/\s+/g, " ").trim().slice(0, 60) + (bot.unread ? " ●" : ""),
          icon: typeof bot.icon === "string" && bot.icon.startsWith("data:image/png;base64,")
            ? nativeImage.createFromDataURL(bot.icon).resize({ width: 18, height: 18 }) : undefined,
          click: here(() => toggle(bot.id)),
        })),
        { type: "separator" },
        { label: labels.app, click: here(focusMain) },
        { label: labels.usage, click: here(usage) },
        { label: labels.settings, click: here(() => { focusMain(); target.send("app:open-settings"); }) },
        { label: labels.quit, click: quit },
      ]));
    },
    dispose() { key.dispose(); close(); },
  };
}
