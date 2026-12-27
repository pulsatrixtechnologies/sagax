import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { createQuickBar, workMark } from "./quick-bar.mjs";

function setup(platform = "darwin", conflict = false, enabled = true, permissions, Tray) {
  const logs = [];
  const keys = new Map();
  const ipcMain = new EventEmitter();
  const calls = [];
  const windows = [];
  // One screen unless a test plugs in another; a point on no screen falls on the first.
  const displays = [{ workArea: { x: 0, y: 0, width: 1200, height: 900 } }];
  // Where the pointer is on the screens: the shell reads it there, never from a page.
  let pointer;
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
    Tray, permissions, platform, BrowserWindow: Panel, ipcMain, page: () => source, session: () => null, url: () => "about:blank",
    Menu: { buildFromTemplate: items => items }, focusMain: () => calls.push("focus"), usage: () => calls.push("usage"),
    quit: () => calls.push("quit"),
    screen: {
      getDisplayMatching: box => on({ x: box.x + box.width / 2, y: box.y + box.height / 2 }),
      getCursorScreenPoint: () => pointer, getDisplayNearestPoint: on,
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
  // The pointer goes to a place, then a page says what it does there: it takes the bar, or it moves holding it.
  const point = (x, y, kind, sender = windows.at(-1).webContents) => {
    pointer = { x, y };
    if (kind) emit("quick:input", sender, { kind });
  };
  return { logs, bar, keys, menu, calls, windows, emit, source, roster, displays, point };
}

test("the existing shortcut and tray toggle one focused panel, with a menu fallback on conflict", () => {
  const { keys, menu, windows, bar } = setup();
  keys.get("Alt+Space")();
  assert.equal(windows[0].focused, true);
  assert.equal(windows[0].options.x, 328);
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

test("every entry opens the one Quick bar, compact, where the old bar opened: centred on the pointer's screen, a quarter down", async () => {
  // D-20261217-017 and D-20261217-018: one Quick bar, the compact one, at the place the large bar opened,
  // never in a corner. The window holds the compact bar (at most 495 px drawn) and what hangs under it.
  const { keys, menu, windows, bar, displays, point } = setup();
  displays.push({ workArea: { x: 1200, y: 25, width: 1000, height: 775 } });
  const shortcut = async () => { keys.get("Alt+Space")(); await new Promise(resolve => setImmediate(resolve)); };
  await shortcut();
  assert.deepEqual(windows[0].getBounds(), { x: 328, y: 216, width: 544, height: 112 });
  await shortcut();
  assert.ok(windows[0].closed);
  // The pointer is on the second screen: the tray and the app menu open it there.
  point(1500, 300);
  const there = { x: 1428, y: 211, width: 544, height: 112 };
  menu()[0].click();
  assert.deepEqual(windows[1].getBounds(), there);
  windows[1].destroy();
  bar.entry().click();
  assert.deepEqual(windows[2].getBounds(), there);
  assert.equal(windows.length, 3);
});

test("only the current panel talks to its page, opening the conversation dismisses it", () => {
  const { menu, calls, windows, emit, source, bar, roster } = setup();
  menu()[0].click();
  assert.deepEqual(calls.shift(), ["quick:action", { kind: "start" }]);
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

function fullMenu(bots, conflict = false) {
  const kit = setup("darwin", conflict);
  kit.bar.sync({ ...kit.roster, bots, labels: { bar: "Quick bar", unavailable: "Option Space unavailable",
    app: "Open Sagax", settings: "Settings", quit: "Quit Sagax", heading: "Open with", usage: "Usage" } }, true);
  return kit;
}
const rows = [
  { id: "a", name: "Wren", label: "Wren · Chief of staff" },
  { id: "b", name: "Finch", label: "Finch · Research, Writing", unread: true, icon: "data:image/png;base64,AAAA" },
  { id: "c", name: "Robin" },
];

test("the menu bar item lists the bar with its key, the bots, the app, Usage, Settings with its key, then Quit", () => {
  const items = fullMenu(rows).menu();
  assert.deepEqual(items.map(item => item.type === "separator" ? "-" : item.label), [
    "Quick bar…", "-",
    "Wren · Chief of staff", "Finch · Research, Writing ●", "Robin", "-",
    "Open Sagax", "Usage", "Settings…", "-",
    "Quit Sagax",
  ]);
  assert.deepEqual(items.map(item => item.accelerator ?? null), [
    "Alt+Space", null, null, null, null, null, null, null, "CmdOrCtrl+,", null, null]);
  // The keys are only shown there: the menu never takes them a second time.
  assert.equal(items[0].registerAccelerator, false);
  assert.equal(items[8].registerAccelerator, false);
  assert.ok(items.every(item => item.enabled !== false), "no heading line");
  assert.ok(items.every(item => item.label !== "Open with"));
});

test("a bot's row carries its avatar and its role: one role, two roles, none, and the unread mark after the text", () => {
  const items = fullMenu(rows).menu();
  assert.equal(items[2].label, "Wren · Chief of staff");
  assert.equal(items[2].icon, undefined);
  assert.equal(items[3].label, "Finch · Research, Writing ●");
  assert.equal(items[3].icon, "image");
  assert.equal(items[4].label, "Robin");
  // A row is one short line whatever the page wrote.
  const [long] = fullMenu([{ id: "a", name: "Wren", label: "Wren \n ·   " + "role ".repeat(40) }]).menu().slice(2);
  assert.equal(long.label.length, 60);
  assert.ok(long.label.startsWith("Wren · role role"));
});

test("a bot's row opens the app on that bot, never the bar; the app, Usage, Settings and Quit do what they say", () => {
  const { menu, calls, windows } = fullMenu(rows);
  const pick = label => menu().find(item => item.label === label).click();
  pick("Finch · Research, Writing ●");
  assert.deepEqual(calls.splice(0), ["focus", ["desktop:open-bot", { botId: "b" }]]);
  assert.equal(windows.length, 0);
  pick("Open Sagax");
  assert.deepEqual(calls.splice(0), ["focus"]);
  pick("Usage");
  assert.deepEqual(calls.splice(0), ["usage"]);
  pick("Settings…");
  assert.deepEqual(calls.splice(0), ["focus", ["app:open-settings"]]);
  pick("Quit Sagax");
  assert.deepEqual(calls.splice(0), ["quit"]);
  pick("Quick bar…");
  assert.equal(windows.length, 1);
});

test("a key another app holds: the first entry says so, shows no key and still opens the bar", () => {
  const { menu, windows } = fullMenu(rows, true);
  const items = menu();
  assert.equal(items[0].label, "Quick bar… (Option Space unavailable)");
  assert.equal(items[0].accelerator, undefined);
  assert.equal(items[8].accelerator, "CmdOrCtrl+,");
  items[0].click();
  assert.equal(windows.length, 1);
});

test("a menu left open across an account change does nothing for the account that left", () => {
  const { menu, calls, bar, roster } = fullMenu(rows);
  const stale = menu();
  bar.sync({ ...roster, scope: "two" }, true);
  stale[3].click();
  stale[6].click();
  stale[7].click();
  stale[8].click();
  assert.deepEqual(calls, []);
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
  assert.equal(win.options.width, 544);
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
  assert.equal(win.bounds.width, 544);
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
  assert.equal(win.bounds.width, 544);
  assert.ok(!win.closed);
  assert.deepEqual(calls.at(-1), ["quick:view", failure]);
  emit("quick:input", win.webContents, { kind: "voiceHelp", action: "add-key", botId: "a" });
  assert.equal(calls.at(-1)[0], "quick:action");
});

test("a press on the bar drags it whole across the screens, never off them, and only its own page moves it", () => {
  const { keys, windows, source, displays, point } = setup();
  keys.get("Alt+Space")();
  const win = windows[0];
  const at = () => win.getBounds();
  // A press reaches the bar while another app is in front, so the first drag already moves it.
  assert.equal(win.options.acceptFirstMouse, true);
  point(900, 700, "move");
  assert.deepEqual(at(), { x: 328, y: 216, width: 544, height: 112 });
  point(300, 250, "grab");
  point(900, 700, "move", source);
  assert.deepEqual(at(), { x: 328, y: 216, width: 544, height: 112 });
  point(350, 300, "move");
  assert.deepEqual(at(), { x: 378, y: 266, width: 544, height: 112 });
  // Held at an edge, the bar stays whole on the screen and follows again from the spot it was grabbed at.
  point(-5000, -5000, "move");
  assert.deepEqual(at(), { x: 0, y: 0, width: 544, height: 112 });
  point(1199, 899, "move");
  assert.deepEqual(at(), { x: 656, y: 788, width: 544, height: 112 });
  point(320, 260, "move");
  assert.deepEqual(at(), { x: 348, y: 226, width: 544, height: 112 });
  // The pointer crosses to a second screen: the bar goes with it, inside that screen's work area.
  displays.push({ workArea: { x: 1200, y: 25, width: 1000, height: 775 } });
  point(1210, 30, "move");
  assert.deepEqual(at(), { x: 1238, y: 25, width: 544, height: 112 });
  point(1400, 400, "move");
  assert.deepEqual(at(), { x: 1428, y: 366, width: 544, height: 112 });
  point(2190, 790, "move");
  assert.deepEqual(at(), { x: 1656, y: 688, width: 544, height: 112 });
});

test("the shell reads the pointer itself: a place written by a page moves nothing", () => {
  const { keys, windows, emit, point } = setup();
  keys.get("Alt+Space")();
  const win = windows[0];
  point(300, 250, "grab");
  point(350, 300);
  emit("quick:input", win.webContents, { kind: "move", x: 5000, y: 5000 });
  assert.deepEqual(win.getBounds(), { x: 378, y: 266, width: 544, height: 112 });
});

test("what shows under a moved bar resizes from where the bar is, and comes back up when it would leave the screen", () => {
  const { keys, windows, emit, point } = setup();
  keys.get("Alt+Space")();
  const win = windows[0];
  const page = win.webContents;
  point(300, 250, "grab");
  point(350, 300, "move");
  emit("quick:input", page, { kind: "size", height: 300 });
  assert.deepEqual(win.bounds, { x: 378, y: 266, width: 544, height: 300 });
  // The permission card is narrower: it stays under the middle of the bar, at the bar's top.
  emit("quick:input", page, { kind: "size", card: true, height: 300 });
  assert.deepEqual(win.bounds, { x: 406, y: 266, width: 488, height: 300 });
  // The width changed under the hold: the next move keeps the middle where the pointer holds it.
  point(360, 300, "move");
  assert.deepEqual(win.bounds, { x: 416, y: 266, width: 488, height: 300 });
  point(350, 300, "move");
  emit("quick:input", page, { kind: "size", card: false, height: 160 });
  assert.deepEqual(win.bounds, { x: 378, y: 266, width: 544, height: 160 });
  // An answer too tall for the room under the bar lifts it, and the bar returns to its spot after.
  point(300, 270, "grab");
  point(300, 604, "move");
  emit("quick:input", page, { kind: "size", height: 400 });
  assert.deepEqual(win.bounds, { x: 378, y: 500, width: 544, height: 400 });
  emit("quick:input", page, { kind: "size", height: 160 });
  assert.deepEqual(win.bounds, { x: 378, y: 600, width: 544, height: 160 });
});

test("a bar closed after a move opens again at the centre of the pointer's screen and forgets the place and the hold", async () => {
  const { keys, windows, emit, displays, point } = setup();
  displays.push({ workArea: { x: 1200, y: 25, width: 1000, height: 775 } });
  const toggle = async () => { keys.get("Alt+Space")(); await new Promise(resolve => setImmediate(resolve)); };
  await toggle();
  point(300, 250, "grab");
  point(400, 600, "move");
  assert.deepEqual([windows[0].bounds.x, windows[0].bounds.y], [428, 566]);
  await toggle();
  assert.ok(windows[0].closed);
  await toggle();
  const win = windows[1];
  assert.deepEqual([win.options.x, win.options.y], [328, 216]);
  emit("quick:input", win.webContents, { kind: "size", height: 300 });
  assert.deepEqual(win.bounds, { x: 328, y: 216, width: 544, height: 300 });
  point(900, 700, "move");
  assert.deepEqual(win.bounds, { x: 328, y: 216, width: 544, height: 300 });
  // Left on the second screen, it opens at that screen's centre place, not where it was left.
  point(900, 700, "grab");
  point(2000, 700, "move");
  assert.deepEqual(win.bounds, { x: 1428, y: 216, width: 544, height: 300 });
  await toggle();
  await toggle();
  assert.deepEqual([windows[2].options.x, windows[2].options.y], [1428, 211]);
});

test("a folded call keeps its pill at the top of the bar's screen and returns to where the bar was moved", () => {
  const { keys, windows, emit, source, displays, point } = setup();
  displays.push({ workArea: { x: 1200, y: 25, width: 1000, height: 775 } });
  keys.get("Alt+Space")();
  const win = windows[0];
  const page = win.webContents;
  emit("quick:snapshot", source, { selected: "a", voice: { call: { phase: "listening" } } });
  point(300, 250, "grab");
  point(1400, 400, "move");
  const moved = { x: 1428, y: 366, width: 544, height: 112 };
  assert.deepEqual(win.bounds, moved);
  emit("quick:input", page, { kind: "fold" });
  const pill = { x: 1592, y: 25, width: 216, height: 68 };
  assert.deepEqual(win.bounds, pill);
  // The pill is not the bar: a drag does not move it.
  point(1600, 40, "grab");
  point(1700, 300, "move");
  assert.deepEqual(win.bounds, pill);
  emit("quick:input", page, { kind: "expand" });
  assert.deepEqual(win.bounds, moved);
  emit("quick:input", page, { kind: "size", height: 200 });
  assert.deepEqual(win.bounds, { ...moved, height: 200 });
});

test("the conversation field uses the wider frame only while its layout requests it", () => {
  const { menu, windows, emit, source } = setup();
  menu()[0].click();
  const win = windows[0];
  const size = () => emit("quick:input", win.webContents, { kind: "size", height: 200 });
  emit("quick:snapshot", source, { entry: { recent: [] } });
  size();
  assert.deepEqual(win.getBounds(), { x: 236, y: 336, width: 728, height: 200 });
  emit("quick:snapshot", source, {});
  size();
  assert.equal(win.getBounds().width, 544);
});

test("the menu keeps work, approval and unread signs and opens usage from its figure", () => {
  const { bar, roster, calls } = setup();
  const bots = [{ name: "Wren", busy: true }, { name: "Pico", waiting: true, unread: true }];
  assert.equal(workMark(bots.slice(0, 1)), "…");
  assert.equal(workMark(bots), "!");
  assert.equal(workMark([]), "");
  bar.sync({ ...roster, bots, labels: { ...roster.labels, usage: "Usage" } });
  let items;
  const tray = { popUpContextMenu: entries => { items = entries; } };
  bar.click(tray, "44%");
  assert.ok(items.some(item => item.label === "Wren …"));
  assert.ok(items.some(item => item.label === "Pico ! ●"));
  items.find(item => item.label === "Usage · 44%").click();
  assert.deepEqual(calls, ["usage"]);
  bar.click(tray);
  assert.ok(items.some(item => item.label === "Usage"));
});

test("the hidden Dot icon leaves the assigned key live and a close folds the call", async () => {
  const { keys, bar, roster, windows, calls, emit, source } = setup();
  const dot = { botId: "a", visible: false, chord: "meta+." };
  bar.sync({ ...roster, dot }, true);
  keys.get("Command+.")();
  await Promise.resolve();
  assert.deepEqual(calls.at(-1), ["quick:action", { kind: "start", dot: true, botId: "a" }]);
  const win = windows.at(-1);
  emit("quick:snapshot", source, { selected: "a", voice: { call: { phase: "listening" } } });
  emit("quick:input", win.webContents, { kind: "close" });
  assert.equal(win.closed, undefined);
  assert.equal(calls.at(-1)[1].voice.folded, true);
  bar.sync({ ...roster, dot: { ...dot, chord: "meta+shift+d" } }, true);
  assert.equal(keys.has("Command+."), false);
  assert.equal(keys.has("Command+shift+d"), true);
  bar.sync(roster, true);
  assert.equal(keys.has("Command+shift+d"), false);
  bar.dispose();
});

test("the profile tray opens beneath the icon, and changing layouts retires the panel", () => {
  const trays = [];
  class Icon extends EventEmitter {
    constructor(image) { super(); this.image = image; trays.push(this); }
    setImage(image) { this.image = image; }
    setToolTip(name) { this.name = name; }
    getBounds() { return { x: 770, y: 0, width: 20, height: 20 }; }
    destroy() { this.closed = true; }
  }
  const { bar, roster, windows, emit, keys } = setup("darwin", false, true, undefined, Icon);
  const dot = { botId: "a", visible: true, chord: "meta+." };
  const data = { ...roster, bots: [{ ...roster.bots[0], icon: "data:image/png;base64,AA==" }], dot };
  bar.sync(data, true);
  bar.sync(data, true);
  assert.equal(trays.length, 1);
  assert.equal(trays[0].name, "Wren");
  trays[0].emit("click");
  const win = windows[0];
  emit("quick:input", win.webContents, { kind: "size", height: 200 });
  assert.equal(win.bounds.x + win.bounds.width / 2, 780);
  assert.equal(win.bounds.y, 0);
  bar.sync(roster, true);
  assert.equal(trays[0].closed, true);
  assert.equal(win.closed, true);
  assert.equal(keys.has("Command+."), false);
  bar.dispose();
});
