import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { createQuickBar } from "./quick-bar.mjs";

function setup(platform = "darwin", conflict = false, enabled = true, permissions) {
  const logs = [];
  const keys = new Map();
  const ipcMain = new EventEmitter();
  const calls = [];
  const windows = [];
  // One screen unless a test plugs in another; a point on no screen falls on the first.
  const displays = [{ workArea: { x: 0, y: 0, width: 1200, height: 900 } }];
  const on = point => displays.find(({ workArea: a }) => point &&
    point.x >= a.x && point.x < a.x + a.width && point.y >= a.y && point.y < a.y + a.height) ?? displays[0];
  const source = Object.assign(new EventEmitter(), {
    isDestroyed: () => false, mainFrame: {}, send: (...args) => calls.push(args),
  });
  class Panel extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.webContents = Object.assign(new EventEmitter(), {
        mainFrame: {}, setWindowOpenHandler() {}, send: (...args) => calls.push(args),
      });
      windows.push(this);
    }
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces() {}
    show() { this.visible = true; }
    blur() { this.focused = false; }
    setBounds(bounds) { this.bounds = bounds; Object.assign(this.options, bounds); }
    // A fresh rectangle on every read, as the real window gives: a caller may keep it across a later setBounds.
    getBounds() { const { x, y, width, height } = this.bounds ?? this.options; return { x, y, width, height }; }
    focus() { this.focused = true; }
    destroy() { this.closed = true; this.emit("closed"); }
    async loadURL() { this.webContents.emit("did-finish-load"); this.emit("ready-to-show"); }
  }
  const bar = createQuickBar({
    log: line => logs.push(line), nativeImage: { createFromDataURL: () => ({ resize: () => "image" }) },
    permissions, platform, BrowserWindow: Panel, ipcMain, page: () => source, session: () => null, url: () => "about:blank",
    Menu: { buildFromTemplate: items => items }, focusMain: () => calls.push("focus"), usage: () => calls.push("usage"),
    screen: {
      getDisplayMatching: box => on({ x: box.x + box.width / 2, y: box.y + box.height / 2 }),
      getCursorScreenPoint() {}, getDisplayNearestPoint: on,
    },
    globalShortcut: {
      register(key, fn) { if (conflict) return false; keys.set(key, fn); return true; },
      unregister(key) { keys.delete(key); },
    },
  });
  const roster = { scope: "one", bots: [{ id: "a", name: "Wren" }], labels: { bar: "Quick bar" } };
  bar.sync(roster, enabled);
  let items = [];
  const menu = () => { bar.click({ popUpContextMenu: entries => { items = entries; } }); return items; };
  const emit = (channel, sender, action) => ipcMain.emit(channel, { sender, senderFrame: sender.mainFrame }, action);
  return { logs, bar, keys, menu, calls, windows, emit, source, roster, displays };
}

test("the existing shortcut and tray toggle one focused panel, with a menu fallback on conflict", () => {
  const { keys, menu, windows, bar } = setup();
  keys.get("Alt+Space")();
  assert.equal(windows[0].focused, true);
  assert.equal(windows[0].options.x, 236);
  assert.equal(menu()[0].label, "Quick bar…");
  menu()[0].click();
  assert.equal(windows[0].closed, true);
  menu()[0].click();
  assert.equal(windows.length, 2);
  bar.dispose();
  assert.equal(keys.size, 0);
  const taken = setup("darwin", true);
  assert.equal(taken.menu()[0].accelerator, undefined);
  taken.menu()[0].click();
  assert.equal(taken.windows[0].visible, true);
});

test("only the current panel talks to its page, opening the conversation dismisses it", () => {
  const { menu, calls, windows, emit, source, bar, roster } = setup();
  menu().find(item => item.label === "Wren").click();
  assert.deepEqual(calls.shift(), ["quick:action", { kind: "start", botId: "a" }]);
  const sender = windows[0].webContents;
  const action = { kind: "send", botId: "a", text: "Hello" };
  emit("quick:input", source, action);
  emit("quick:input", sender, action);
  assert.deepEqual(calls, [["quick:action", action]]);
  emit("quick:snapshot", source, { selected: "a" });
  assert.equal(calls.at(-1)[0], "quick:view");
  emit("quick:input", sender, { kind: "open", botId: "a" });
  assert.equal(calls.at(-1), "focus");
  assert.ok(windows[0].closed);
  menu()[0].click();
  bar.sync({ ...roster, scope: "two" });
  assert.ok(windows[1].closed);
  bar.sync(null);
  assert.deepEqual(calls.at(-1), ["quick:action", { kind: "close" }]);
});

test("no other platform gets the shortcut or the entry", () => {
  for (const platform of ["win32", "linux"]) {
    const { menu, keys, calls } = setup(platform);
    assert.deepEqual(menu(), []);
    assert.equal(keys.size, 0);
    assert.deepEqual(calls, ["usage"]);
  }
});

test("global shortcuts govern startup, preference changes and roster updates, independently of the tray", () => {
  const { bar, keys, roster, menu, windows } = setup("darwin", false, false);
  assert.equal(keys.size, 0);
  assert.equal(menu()[0].accelerator, undefined);
  bar.syncKey(true);
  assert.ok(keys.has("Alt+Space"));
  bar.syncKey(false);
  assert.equal(keys.size, 0);
  bar.sync(roster, false);
  assert.equal(keys.size, 0);
  bar.entry().click();
  assert.equal(windows.length, 1);
  bar.sync(null, true);
  bar.syncKey(true);
  assert.equal(keys.size, 0);
  assert.equal(bar.entry(), undefined);
});

test("a refused key is identified in the menu and log, and the app command still opens the bar", () => {
  const { bar, logs, roster, windows } = setup("darwin", true);
  bar.sync({ ...roster, labels: { ...roster.labels, unavailable: "Option Space unavailable" } }, true);
  assert.match(logs[0], /quick bar hotkey/i);
  assert.match(bar.entry().label, /Option Space unavailable/);
  bar.entry().click();
  assert.equal(windows.length, 1);
});

test("the tray explains bot selection and shows the mascot and unread state", () => {
  const { bar, roster, menu } = setup();
  bar.sync({ ...roster, labels: { ...roster.labels, heading: "Open with" },
    bots: [{ ...roster.bots[0], unread: true, icon: "data:image/png;base64,AAAA" }] }, true);
  const items = menu();
  assert.equal(items[2].label, "Open with");
  assert.equal(items[2].enabled, false);
  assert.equal(items[3].icon, "image");
  assert.equal(items[3].label, "Wren ●");
});

test("only the account page opens the guide and only its panel can authorize it", () => {
  let prompts = 0;
  const { emit, source, windows, calls, bar } = setup("darwin", false, true, {
    lists: [{ id: "accessibility", list: "accessibility" }], status: () => "denied",
    ask: () => prompts++, open: async () => {},
  });
  try {
    emit("quick:permissions", { mainFrame: {} });
    assert.equal(windows.length, 0);
    emit("quick:permissions", source);
    emit("quick:snapshot", source, { selected: "a" });
    assert.equal(calls.at(-1)[1].permission.state, "before");
    const allow = { kind: "permission", action: "allow" };
    emit("quick:input", source, allow);
    assert.equal(prompts, 0);
    emit("quick:input", windows[0].webContents, allow);
    assert.equal(prompts, 1);
    assert.equal(calls.at(-1)[1].permission.state, "accessibility");
    bar.sync(null);
    emit("quick:input", windows[0].webContents, allow);
    assert.equal(prompts, 1);
  } finally { bar.dispose(); }
});

test("a relaunch reopens once and the floating card returns to bar dimensions", () => {
  const { windows, emit, source, calls, bar, roster } = setup("darwin", false, true, {
    resume: true, lists: [{ id: "screen", list: "screen" }], status: () => "granted",
  });
  const win = windows[0];
  emit("quick:snapshot", source, { selected: "a" });
  assert.equal(calls.at(-1)[1].permission.state, "granted");
  emit("quick:input", win.webContents, { kind: "size", card: true, height: 300 });
  assert.equal(win.options.width, 488);
  assert.equal(win.options.y, 570);
  emit("quick:input", win.webContents, { kind: "size", card: false, height: 160 });
  assert.equal(win.options.width, 728);
  assert.equal(win.options.y, 216);
  win.destroy();
  bar.sync(roster, true);
  assert.equal(windows.length, 1);
  bar.dispose();
});

test("close and shortcut fold the same call, keep the controls live and release the keyboard", async () => {
  const { keys, windows, emit, source, calls } = setup();
  const toggle = async () => { keys.get("Alt+Space")(); await new Promise(resolve => setImmediate(resolve)); };
  await toggle();
  const win = windows[0];
  const view = { selected: "a", voice: { call: { phase: "listening" } } };
  emit("quick:snapshot", source, view);
  emit("quick:input", win.webContents, { kind: "close" });
  assert.equal(win.focused, false);
  assert.equal(win.bounds.width, 216);
  emit("quick:snapshot", source, view);
  assert.equal(calls.at(-1)[1].voice.folded, true);
  const mute = { kind: "call", botId: "a", action: "mute" };
  emit("quick:input", win.webContents, mute);
  assert.deepEqual(calls.at(-1), ["quick:action", mute]);
  await toggle();
  assert.equal(win.bounds.width, 728);
  assert.equal(win.focused, true);
  await toggle();
  emit("quick:input", win.webContents, { kind: "expand" });
  assert.equal(windows.length, 1);
  assert.equal(calls.at(-1)[1].voice.folded, false);
  await toggle();
  emit("quick:snapshot", source, { selected: "a" });
  assert.equal(win.closed, true);
});

test("a terminal failure restores the folded panel with the explanation and actions", () => {
  const { keys, windows, emit, source, calls } = setup();
  keys.get("Alt+Space")();
  const win = windows[0];
  emit("quick:snapshot", source, { voice: { call: { phase: "listening" } } });
  emit("quick:input", win.webContents, { kind: "fold" });
  const failure = { voice: { error: "Access denied", actions: ["add-key"] } };
  emit("quick:snapshot", source, failure);
  assert.equal(win.bounds.width, 728);
  assert.ok(!win.closed);
  assert.deepEqual(calls.at(-1), ["quick:view", failure]);
  emit("quick:input", win.webContents, { kind: "voiceHelp", action: "add-key", botId: "a" });
  assert.equal(calls.at(-1)[0], "quick:action");
});

test("a press on the bar drags it whole across the screens, never off them, and only its own page moves it", () => {
  const { keys, windows, emit, source, displays } = setup();
  keys.get("Alt+Space")();
  const win = windows[0];
  const page = win.webContents;
  const at = () => { const { x, y, width, height } = win.getBounds(); return { x, y, width, height }; };
  // A press reaches the bar while another app is in front, so the first drag already moves it.
  assert.equal(win.options.acceptFirstMouse, true);
  emit("quick:input", page, { kind: "move", x: 900, y: 700 });
  assert.deepEqual(at(), { x: 236, y: 216, width: 728, height: 112 });
  emit("quick:input", page, { kind: "grab", x: 300, y: 250 });
  emit("quick:input", source, { kind: "move", x: 900, y: 700 });
  emit("quick:input", page, { kind: "move", x: Number.NaN, y: 700 });
  assert.deepEqual(at(), { x: 236, y: 216, width: 728, height: 112 });
  emit("quick:input", page, { kind: "move", x: 349.6, y: 300.4 });
  assert.deepEqual(at(), { x: 286, y: 266, width: 728, height: 112 });
  // Held at an edge, the bar stays whole on the screen and follows again from the spot it was grabbed at.
  emit("quick:input", page, { kind: "move", x: -5000, y: -5000 });
  assert.deepEqual(at(), { x: 0, y: 0, width: 728, height: 112 });
  emit("quick:input", page, { kind: "move", x: 1199, y: 899 });
  assert.deepEqual(at(), { x: 472, y: 788, width: 728, height: 112 });
  emit("quick:input", page, { kind: "move", x: 320, y: 260 });
  assert.deepEqual(at(), { x: 256, y: 226, width: 728, height: 112 });
  // The pointer crosses to a second screen: the bar goes with it, inside that screen's work area.
  displays.push({ workArea: { x: 1200, y: 25, width: 1000, height: 775 } });
  emit("quick:input", page, { kind: "move", x: 1210, y: 30 });
  assert.deepEqual(at(), { x: 1200, y: 25, width: 728, height: 112 });
  emit("quick:input", page, { kind: "move", x: 1400, y: 400 });
  assert.deepEqual(at(), { x: 1336, y: 366, width: 728, height: 112 });
  emit("quick:input", page, { kind: "move", x: 2190, y: 790 });
  assert.deepEqual(at(), { x: 1472, y: 688, width: 728, height: 112 });
});

test("what shows under a moved bar resizes from where the bar is, and comes back up when it would leave the screen", () => {
  const { keys, windows, emit } = setup();
  keys.get("Alt+Space")();
  const win = windows[0];
  const page = win.webContents;
  emit("quick:input", page, { kind: "grab", x: 300, y: 250 });
  emit("quick:input", page, { kind: "move", x: 350, y: 300 });
  emit("quick:input", page, { kind: "size", height: 300 });
  assert.deepEqual(win.bounds, { x: 286, y: 266, width: 728, height: 300 });
  // The permission card is narrower: it stays under the middle of the bar, at the bar's top.
  emit("quick:input", page, { kind: "size", card: true, height: 300 });
  assert.deepEqual(win.bounds, { x: 406, y: 266, width: 488, height: 300 });
  emit("quick:input", page, { kind: "size", card: false, height: 160 });
  assert.deepEqual(win.bounds, { x: 286, y: 266, width: 728, height: 160 });
  // An answer too tall for the room under the bar lifts it, and the bar returns to its spot after.
  emit("quick:input", page, { kind: "grab", x: 300, y: 270 });
  emit("quick:input", page, { kind: "move", x: 300, y: 604 });
  emit("quick:input", page, { kind: "size", height: 400 });
  assert.deepEqual(win.bounds, { x: 286, y: 500, width: 728, height: 400 });
  emit("quick:input", page, { kind: "size", height: 160 });
  assert.deepEqual(win.bounds, { x: 286, y: 600, width: 728, height: 160 });
});

test("a bar closed after a move opens again at the centre and forgets the place and the hold", async () => {
  const { keys, windows, emit } = setup();
  const toggle = async () => { keys.get("Alt+Space")(); await new Promise(resolve => setImmediate(resolve)); };
  await toggle();
  emit("quick:input", windows[0].webContents, { kind: "grab", x: 300, y: 250 });
  emit("quick:input", windows[0].webContents, { kind: "move", x: 400, y: 600 });
  assert.deepEqual([windows[0].bounds.x, windows[0].bounds.y], [336, 566]);
  await toggle();
  assert.ok(windows[0].closed);
  await toggle();
  const win = windows[1];
  assert.deepEqual([win.options.x, win.options.y], [236, 216]);
  emit("quick:input", win.webContents, { kind: "size", height: 300 });
  assert.deepEqual(win.bounds, { x: 236, y: 216, width: 728, height: 300 });
  emit("quick:input", win.webContents, { kind: "move", x: 900, y: 700 });
  assert.deepEqual(win.bounds, { x: 236, y: 216, width: 728, height: 300 });
});

test("a folded call keeps its pill at the top of the bar's screen and returns to where the bar was moved", () => {
  const { keys, windows, emit, source, displays } = setup();
  displays.push({ workArea: { x: 1200, y: 25, width: 1000, height: 775 } });
  keys.get("Alt+Space")();
  const win = windows[0];
  const page = win.webContents;
  emit("quick:snapshot", source, { selected: "a", voice: { call: { phase: "listening" } } });
  emit("quick:input", page, { kind: "grab", x: 300, y: 250 });
  emit("quick:input", page, { kind: "move", x: 1400, y: 400 });
  const moved = { x: 1336, y: 366, width: 728, height: 112 };
  assert.deepEqual(win.bounds, moved);
  emit("quick:input", page, { kind: "fold" });
  const pill = { x: 1592, y: 25, width: 216, height: 68 };
  assert.deepEqual(win.bounds, pill);
  // The pill is not the bar: a drag does not move it.
  emit("quick:input", page, { kind: "grab", x: 1600, y: 40 });
  emit("quick:input", page, { kind: "move", x: 1700, y: 300 });
  assert.deepEqual(win.bounds, pill);
  emit("quick:input", page, { kind: "expand" });
  assert.deepEqual(win.bounds, moved);
  emit("quick:input", page, { kind: "size", height: 200 });
  assert.deepEqual(win.bounds, { ...moved, height: 200 });
});
