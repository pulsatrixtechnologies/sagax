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
    getBounds() { return this.bounds ?? this.options; }
    focus() { this.focused = true; }
    destroy() { this.closed = true; this.emit("closed"); }
    async loadURL() { this.webContents.emit("did-finish-load"); this.emit("ready-to-show"); }
  }
  const bar = createQuickBar({
    log: line => logs.push(line), nativeImage: { createFromDataURL: () => ({ resize: () => "image" }) },
    permissions, platform, BrowserWindow: Panel, ipcMain, page: () => source, session: () => null, url: () => "about:blank",
    Menu: { buildFromTemplate: items => items }, focusMain: () => calls.push("focus"), usage: () => calls.push("usage"),
    screen: { getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1200, height: 900 } }), getCursorScreenPoint() {}, getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1200, height: 900 } }) },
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
  return { logs, bar, keys, menu, calls, windows, emit, source, roster };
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

test("with both grants on, the entry starts the pick with the bar's own page and the Settings guide only shows the guide", () => {
  const started = [];
  const { emit, source, windows, calls, keys, bar } = setup("darwin", false, true, {
    lists: [{ id: "accessibility", list: "accessibility" }], status: () => "granted",
    canPick: true, pick: contents => started.push(contents), open: async () => {},
  });
  try {
    keys.get("Alt+Space")();
    emit("quick:snapshot", source, { selected: "a" });
    assert.equal(calls.at(-1)[1].permission.canPick, true);
    emit("quick:permissions", source);
    assert.equal(calls.at(-1)[1].permission.state, "granted");
    assert.deepEqual(started, []);
    emit("quick:input", windows[0].webContents, { kind: "permission", action: "pick" });
    assert.deepEqual(started, [windows[0].webContents]);
    assert.equal(calls.at(-1)[1].permission.state, "entry");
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
