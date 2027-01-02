// Starting to point from the app menu (#9687), through the real Quick bar and
// the real pointing starter: the bar may be closed, and a pick is only taken
// once the bar's page has published its conversation.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { createQuickBar } from "./quick-bar.mjs";
import { createPointing } from "./quick-bar-point.mjs";
import { createReadChannel } from "./quick-bar-read-channel.mjs";

const target = botId => ({ kind: "privateBot", account: "a", viewer: "ada", botId, threadId: "home-" + botId, revision: 1 });
const snapshot = botId => ({ bots: [{ id: botId, name: botId }], selected: botId, locale: "en", app: "Example", target: target(botId) });
const roster = { scope: "one", bots: [{ id: "wren", name: "Wren" }], labels: { bar: "Quick bar", point: "Point at the screen", unavailable: "taken" } };

function contents() {
  const page = new EventEmitter();
  Object.assign(page, { mainFrame: {}, sent: [], send: (...args) => page.sent.push(args),
    isDestroyed: () => false, setWindowOpenHandler() {} });
  return page;
}

function setup(t, { conflict = false, enabled = true, permissions = true, trusted = true } = {}) {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const ipcMain = new EventEmitter();
  const source = contents();
  const windows = [];
  const keys = new Map();
  const changes = [];
  class Win extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.webContents = contents();
      this.visible = false;
      this.bounds = { x: options.x, y: options.y, width: options.width, height: options.height };
      windows.push(this);
    }
    static fromWebContents(page) { return windows.find(win => win.webContents === page) ?? null; }
    get overlay() { return this.options.alwaysOnTop === true && this.options.movable === false; }
    getBounds() { return this.bounds; }
    setBounds(bounds) { this.bounds = bounds; }
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces() {}
    moveTop() {}
    blur() {}
    focus() {}
    show() { this.visible = true; }
    hide() { this.visible = false; }
    isDestroyed() { return Boolean(this.destroyed); }
    destroy() { this.destroyed = true; this.emit("closed"); }
    async loadURL() {}
  }
  const worker = new EventEmitter();
  worker.postMessage = () => {};
  worker.terminate = () => {};
  const screen = {
    getCursorScreenPoint: () => ({ x: 10, y: 10 }),
    getDisplayNearestPoint: () => ({ id: 1, bounds: { x: 0, y: 0, width: 800, height: 600 }, workArea: { x: 0, y: 0, width: 800, height: 600 } }),
    getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 800, height: 600 } }),
  };
  const common = { BrowserWindow: Win, screen, ipcMain, page: () => source, url: () => "app://bar", preload: "p.cjs", session: () => null };
  const pick = createPointing({ ...common, platform: "darwin", version: "27.1",
    load: () => ({ trusted: () => true, secure: () => false }), createChannel: () => createReadChannel(() => worker) });
  const bar = createQuickBar({
    ...common, platform: "darwin", log() {}, focusMain() {}, usage() {}, quit() {},
    nativeImage: {}, Menu: { buildFromTemplate: items => items }, menuChanged: () => changes.push(bar.pointItem()),
    globalShortcut: {
      register(key, fn) { if (conflict) return false; keys.set(key, fn); return true; },
      unregister(key) { keys.delete(key); },
    },
    permissions: permissions ? { canPick: true, pick, lists: [{ id: "accessibility" }], status: () => trusted ? "granted" : "denied",
      open: async () => {}, ask() {} } : undefined,
  });
  bar.sync(roster, enabled);
  const emit = (channel, sender, data) => {
    const event = { sender, senderFrame: sender.mainFrame };
    ipcMain.emit(channel, event, data);
    return event;
  };
  const overlays = () => windows.filter(win => win.overlay);
  const panels = () => windows.filter(win => !win.overlay);
  // What the real app does after a bar opens: it loads, shows, and the main page publishes.
  const load = (botId = "wren", order = "show-first") => {
    const panel = panels().at(-1);
    if (order === "show-first") panel.emit("ready-to-show");
    panel.webContents.emit("did-finish-load");
    emit("quick:snapshot", source, snapshot(botId));
    if (order !== "show-first") panel.emit("ready-to-show");
  };
  return { bar, keys, changes, windows, overlays, panels, load, emit, source, ipcMain };
}

test("the menu entry reads the key the bar really holds, shown and never registered again", t => {
  const { bar } = setup(t);
  const item = bar.pointItem();
  assert.equal(item.label, "Point at the screen…");
  assert.equal(item.accelerator, "Alt+Space");
  assert.equal(item.registerAccelerator, false);
});

test("no key is shown with the shortcuts off or the key taken, and the menu is told when that changes", t => {
  assert.equal(setup(t, { enabled: false }).bar.pointItem().accelerator, undefined);
  t.mock.timers.reset();
  assert.equal(setup(t, { conflict: true }).bar.pointItem().accelerator, undefined);
  t.mock.timers.reset();
  const { bar, changes } = setup(t);
  bar.syncKey(false);
  assert.equal(changes.at(-1).accelerator, undefined);
  bar.syncKey(true);
  assert.equal(changes.at(-1).accelerator, "Alt+Space");
});

test("no entry where picking cannot work, or before the roster is there", t => {
  assert.equal(setup(t, { permissions: false }).bar.pointItem(), undefined);
  t.mock.timers.reset();
  const { bar } = setup(t);
  bar.sync(null);
  assert.equal(bar.pointItem(), undefined);
});

test("with the bar closed, the entry opens it and then the selector, once: no pick from the bar's page", t => {
  const { bar, overlays, panels, load } = setup(t);
  bar.pointItem().click();
  assert.equal(overlays().length, 0, "nothing to pick for yet");
  load();
  assert.equal(overlays().length, 1);
  assert.equal(panels()[0].visible, false);
});

test("a bar page that picks on opening does not open a second selector", t => {
  const { bar, overlays, panels, load, emit } = setup(t);
  bar.pointItem().click();
  load();
  emit("quick:input", panels()[0].webContents, { kind: "permission", action: "pick" });
  assert.equal(overlays().length, 1);
});

test("a bar that becomes ready after the pick stays hidden under the selector", t => {
  const { bar, overlays, panels, load } = setup(t);
  bar.pointItem().click();
  load("wren", "snapshot-first");
  assert.equal(overlays().length, 1);
  assert.equal(panels()[0].visible, false);
});

test("choosing the entry again, before or after the selector is up, opens nothing more", t => {
  const { bar, overlays, panels, load } = setup(t);
  bar.pointItem().click();
  bar.pointItem().click();
  assert.equal(panels().length, 1, "the second choice does not toggle the bar away");
  load();
  bar.pointItem().click();
  assert.equal(overlays().length, 1);
  assert.equal(panels().length, 1);
});

test("with the bar already open, the entry opens the selector at once", t => {
  const { bar, keys, overlays, load } = setup(t);
  keys.get("Alt+Space")();
  load();
  bar.pointItem().click();
  assert.equal(overlays().length, 1);
});

test("a bar closed before its page published leaves no pick waiting", t => {
  const { bar, keys, overlays, panels, load } = setup(t);
  bar.pointItem().click();
  panels()[0].destroy();
  keys.get("Alt+Space")();
  load();
  assert.equal(overlays().length, 0);
});

test("without the Mac permission the entry shows the bar's guide, not a selector", t => {
  const { bar, overlays, panels, load } = setup(t, { trusted: false });
  bar.pointItem().click();
  load();
  assert.equal(overlays().length, 0);
  assert.equal(panels()[0].webContents.sent.at(-1)[1].permission.state, "before");
});

// The composer's + menu (#9689) asks the same starter, for its own bot.
test("the app's page reads the key held, and no other sender learns anything", t => {
  const { bar, emit, source } = setup(t);
  assert.deepEqual(emit("quick:pointing", source).returnValue, { shortcut: "Alt+Space" });
  assert.equal(emit("quick:pointing", { mainFrame: {} }).returnValue, null);
  bar.syncKey(false);
  assert.deepEqual(emit("quick:pointing", source).returnValue, { shortcut: null });
  bar.sync(null);
  assert.equal(emit("quick:pointing", source).returnValue, null);
});

const two = { ...roster, bots: [{ id: "wren", name: "Wren" }, { id: "finch", name: "Finch" }] };

test("asked for a bot, the closed bar opens on it and the selector picks for it", t => {
  const { bar, overlays, panels, load, emit, source } = setup(t);
  bar.sync(two, true);
  emit("quick:point", source, "finch");
  panels()[0].webContents.emit("did-finish-load");
  assert.deepEqual(source.sent.at(-1), ["quick:action", { kind: "start", botId: "finch" }]);
  load("finch");
  assert.equal(overlays().length, 1);
});

test("a composer request between bar load and its first snapshot still selects the requested bot", t => {
  const { bar, keys, panels, overlays, emit, source } = setup(t);
  bar.sync(two, true);
  keys.get("Alt+Space")();
  panels()[0].webContents.emit("did-finish-load");
  emit("quick:point", source, "finch");
  emit("quick:snapshot", source, snapshot("wren"));
  assert.equal(overlays().length, 0);
  assert.deepEqual(source.sent.at(-1), ["quick:action", { kind: "start", botId: "finch" }]);
  emit("quick:snapshot", source, snapshot("finch"));
  assert.equal(overlays().length, 1);
});

test("asked for another bot than the open bar's, the pick waits for the bar to turn to it", t => {
  const { bar, keys, overlays, load, emit, source } = setup(t);
  bar.sync(two, true);
  keys.get("Alt+Space")();
  load("wren");
  emit("quick:point", source, "finch");
  assert.equal(overlays().length, 0);
  assert.deepEqual(source.sent.at(-1), ["quick:action", { kind: "start", botId: "finch" }]);
  emit("quick:snapshot", source, snapshot("finch"));
  assert.equal(overlays().length, 1);
});

test("a page that is not the app's, or a bot the bar does not list, starts nothing", t => {
  const { emit, source, panels } = setup(t);
  emit("quick:point", { mainFrame: {} }, "wren");
  emit("quick:point", source, "stranger");
  emit("quick:point", source, { id: "wren" });
  assert.equal(panels().length, 0);
});

test("a page that sends no words for the entry adds none", t => {
  const { bar } = setup(t);
  bar.sync({ ...roster, labels: { bar: "Quick bar" } }, true);
  assert.equal(bar.pointItem(), undefined);
});

test("where the key only opens the bar, the entry shows none and still starts pointing", t => {
  const { bar, changes, overlays, load } = setup(t);
  bar.sync({ ...roster, quickEntry: true }, true);
  assert.equal(changes.at(-1).accelerator, undefined, "the menu is rebuilt without the key");
  assert.equal(bar.pointItem().accelerator, undefined);
  bar.pointItem().click();
  load();
  assert.equal(overlays().length, 1);
  bar.sync(roster, true);
  assert.equal(changes.at(-1).accelerator, "Alt+Space", "and with it again in another layout");
});

// The two lines of main.mjs that put the entry in the real menu, run as written.
const main = readFileSync(new URL("./main.mjs", import.meta.url), "utf8");

test("the application menu is built with the pointing entry", () => {
  const source = main.match(/^function refreshApplicationMenu\(\) \{[\s\S]+?^\}/m)?.[0];
  assert.ok(source);
  const item = { label: "Point at the screen…" };
  let built;
  vm.runInNewContext(source + "\nrefreshApplicationMenu();", {
    Menu: { setApplicationMenu() {} }, buildApplicationMenu: input => (built = input),
    usageTray: { isShown: () => true }, quickBar: { entry: () => ({}), pointItem: () => item },
    artifactWindowsMenu: { entries: () => [] }, environmentsState: { environments: [] },
    settingsFileMenuActions: () => ({}), serverModeEnvironment: () => null, SERVER_PORT: 0, DESKTOP_MUTATION_HEADER: "", shell: {}, fs: {}, dialog: {},
    process: { platform: "darwin" },
  });
  assert.equal(built.pointItem, item);
});

test("a change to the entry rebuilds the menu, with the menu bar icon shown too", () => {
  const source = main.match(/^const quickBar = createQuickBar\(\{[\s\S]+?^\}\);/m)?.[0];
  assert.ok(source);
  let options, rebuilt = 0;
  vm.runInNewContext(source, {
    createQuickBar: input => (options = input), macCardOptions: () => undefined, createPointing: () => undefined,
    quickBarPage: {}, refreshApplicationMenu: () => rebuilt++, usageTray: { isShown: () => true },
    app: {}, systemPreferences: {}, osPermissionStatus() {}, openPermissionPane() {}, relaunchAfterDesktopRemoteChange() {},
    APP_ICON: "", desktopCapturer: {}, Tray: class {}, nativeImage: {}, process: { platform: "darwin" }, Menu: {}, globalShortcut: {},
    focusShell() {}, openUsageDetail() {}, slog() {},
  });
  options.menuChanged();
  assert.equal(rebuilt, 1);
});

test("the composer row is given no key where it only opens the bar", t => {
  const { bar, emit, source } = setup(t);
  bar.sync({ ...roster, quickEntry: true }, true);
  assert.deepEqual(emit("quick:pointing", source).returnValue, { shortcut: null });
  bar.sync(roster, true);
  assert.deepEqual(emit("quick:pointing", source).returnValue, { shortcut: "Alt+Space" });
});

// The page's side of the two methods, loaded as written and wired to the real Quick bar.
const preload = readFileSync(new URL("./preload.cjs", import.meta.url), "utf8");
function bridge(ipcMain, source, { mas = false } = {}) {
  let api;
  const event = () => ({ sender: source, senderFrame: source.mainFrame });
  vm.runInNewContext(preload, {
    process: { platform: "darwin", mas, argv: ["--omb-local-origin=http://127.0.0.1:1"] },
    location: { origin: "http://127.0.0.1:1" }, navigator: {},
    require: () => ({
      ipcRenderer: {
        on() {}, removeListener() {}, invoke: async () => {},
        send: (channel, data) => { ipcMain.emit(channel, event(), data); },
        sendSync: channel => { const sent = event(); ipcMain.emit(channel, sent); return sent.returnValue; },
      },
      contextBridge: { exposeInMainWorld: (_name, value) => { api = value; } },
      webUtils: { getPathForFile: () => "" },
    }),
  });
  return api.quickBar;
}

test("the page's bridge reads the pointing key and starts pointing for its bot", t => {
  const { ipcMain, source, overlays, load } = setup(t);
  const page = bridge(ipcMain, source);
  assert.equal(page.pointing()?.shortcut, "Alt+Space");
  page.point("wren");
  load();
  assert.equal(overlays().length, 1);
});

test("the Mac App Store build's bridge offers neither", t => {
  const { ipcMain, source } = setup(t);
  const page = bridge(ipcMain, source, { mas: true });
  assert.equal(page.pointing, undefined);
  assert.equal(page.point, undefined);
});

test("a null bot drops the pointing under way, and leaves a bar that is not pointing alone (#11705)", t => {
  const { panels, overlays, load, emit, source } = setup(t);
  emit("quick:point", source, "wren");
  load();
  assert.equal(overlays().length, 1);
  emit("quick:point", source, null);
  assert.ok(panels()[0].isDestroyed());
  // Electron tells the page it is gone; the selector goes with it.
  panels()[0].webContents.emit("destroyed");
  assert.ok(overlays()[0].isDestroyed());
  emit("quick:point", source, "wren");
  load();
  emit("quick:input", overlays().at(-1).webContents, { kind: "close" });
  emit("quick:point", source, null);
  assert.ok(!panels().at(-1).isDestroyed());
});
