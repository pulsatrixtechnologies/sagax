import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { createPointing } from "./quick-bar-point.mjs";
import { createReadChannel } from "./quick-bar-read-channel.mjs";

const target = { kind: "privateBot", account: "a", viewer: "ada", botId: "wren", threadId: "home", revision: 1 };
const snapshot = { bots: [{ id: "wren", name: "Wren" }], selected: "wren", locale: "en", app: "Example", answer: { lines: [] }, target };
const found = { app: "Sheets", title: "Open tickets", text: "", role: "AXRow", frame: { x: 140, y: 260, width: 300, height: 40 } };

function contents() {
  const page = new EventEmitter();
  page.mainFrame = {};
  page.sent = [];
  page.send = (...args) => page.sent.push(args);
  page.isDestroyed = () => false;
  page.setWindowOpenHandler = () => {};
  return page;
}

function fixture(t, { platform = "darwin", answer = found, mascots, broken = false } = {}) {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const ipc = new EventEmitter();
  const source = contents();
  const state = { page: source, cursor: { x: 150, y: 270 }, reads: [], windows: [], secure: false };
  class Win extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.webContents = contents();
      this.calls = [];
      this.bounds = { x: options.x, y: options.y, width: options.width, height: options.height };
      state.windows.push(this);
    }
    static fromWebContents(page) { return state.panel?.webContents === page ? state.panel : null; }
    getBounds() { return this.bounds; }
    setBounds(bounds) { this.bounds = bounds; }
    isDestroyed() { return this.calls.includes("destroy"); }
    destroy() { this.calls.push("destroy"); this.emit("closed"); }
    async loadURL(url) {
      this.url = url;
      if (broken) throw new Error("ERR_FAILED");
    }
  }
  for (const name of ["show", "hide", "focus", "moveTop", "setAlwaysOnTop", "setVisibleOnAllWorkspaces"]) {
    Win.prototype[name] = function (...args) { this.calls.push(args.length ? [name, ...args] : name); };
  }
  const worker = new EventEmitter();
  worker.postMessage = request => {
    state.reads.push(request);
    queueMicrotask(() => worker.emit("message", state.answer === undefined ? JSON.stringify(answer) : state.answer));
  };
  worker.terminate = () => {};
  const displays = [{ id: 1, bounds: { x: 100, y: 200, width: 800, height: 600 } }, { id: 2, bounds: { x: 900, y: 0, width: 400, height: 300 } }];
  const start = createPointing({
    platform, version: "27.1", mascots, BrowserWindow: Win, ipcMain: ipc, page: () => state.page,
    url: () => "app://bar", preload: "preload.cjs", session: () => null,
    screen: {
      getCursorScreenPoint: () => ({ ...state.cursor }),
      getDisplayNearestPoint: point => displays.find(d => point.x >= d.bounds.x && point.x < d.bounds.x + d.bounds.width) ?? displays[0],
    },
    load: () => ({ trusted: () => true, secure: () => state.secure }),
    createChannel: () => createReadChannel(() => worker),
  });
  const panel = start && new Win({});
  state.windows.length = 0;
  state.panel = panel;
  const emit = (channel, sender, data) => ipc.emit(channel, { sender, senderFrame: sender.mainFrame }, data);
  const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
  const tick = async () => { t.mock.timers.tick(50); await settle(); };
  return { start, state, source, panel, emit, tick, settle, ipc };
}

test("there is no starter off the Mac", t => {
  const { start, ipc } = fixture(t, { platform: "win32" });
  assert.equal(start, undefined);
  assert.equal(ipc.listenerCount("quick:input"), 0);
});

test("a press hides the bar, outlines what is under the pointer, and a click brings the bar back with the pick", async t => {
  const { start, state, source, panel, emit, tick, settle } = fixture(t);
  emit("quick:snapshot", source, snapshot);
  start(panel.webContents);
  const [overlay] = state.windows;
  // The overlay covers the pointer's screen above everything, is never shown before it is ready, and the bar hides.
  assert.deepEqual([overlay.options.x, overlay.options.y, overlay.options.width, overlay.options.height], [100, 200, 800, 600]);
  assert.equal(overlay.options.show, false);
  assert.equal(overlay.options.webPreferences.preload, "preload.cjs");
  assert.deepEqual(overlay.calls[0], ["setAlwaysOnTop", true, "screen-saver"]);
  assert.equal(overlay.url, "app://bar");
  assert.deepEqual(panel.calls, ["hide"]);
  overlay.emit("ready-to-show");
  overlay.webContents.emit("did-finish-load");
  // The overlay also gets the page's voice and answer, so its bar can listen and say it is asking.
  assert.deepEqual(overlay.webContents.sent.at(-1), ["quick:view", { bots: snapshot.bots, selected: "wren", locale: "en", app: "Example", theme: undefined,
    voice: undefined, answer: snapshot.answer, picking: { frame: undefined, picked: [], pointer: { x: 50, y: 70 },
      bar: { x: 128, y: 144, width: 544 } } }]);
  // It carries the system's pointer inside the overlay, so the bot's arrow and name show from the first frame (D-20261215-017).
  await tick();
  await settle();
  // The point read is the system's, and the outline is placed inside the overlay.
  // A new outline also names its app, with its own read, for the tag above it.
  assert.deepEqual(state.reads, [["hover", 150, 270], ["source", 150, 270]]);
  // That read also gives the element's title (and the app's icon when the system has one) for the tag.
  assert.deepEqual(overlay.webContents.sent.at(-1)[1].picking, { frame: { x: 40, y: 60, width: 300, height: 40 }, role: "AXRow", app: "Sheets",
    title: "Open tickets", icon: undefined, picked: [], pointer: { x: 50, y: 70 }, bar: { x: 128, y: 144, width: 544 } });
  // A pointer that rests reads nothing more.
  await tick();
  assert.equal(state.reads.length, 2);
  // A click is taken at the system's pointer, whatever the page says.
  state.cursor = { x: 160, y: 280 };
  emit("quick:input", source, { kind: "pickAt" });
  emit("quick:input", panel.webContents, { kind: "pickAt" });
  assert.equal(state.reads.length, 2);
  emit("quick:input", overlay.webContents, { kind: "pickAt", x: 1, y: 1 });
  await settle();
  assert.deepEqual(state.reads.at(-1), ["element", 160, 280]);
  const { revision, account, viewer, botId, threadId } = target;
  // A plain click takes the element in place of this layer's earlier picks (D-20261215-017, mockup A state 3):
  // the layer stays with the outline filled, for the next step, instead of closing in the same tick.
  assert.deepEqual(source.sent, [
    ["quick:action", { kind: "picked", target: { account, viewer, botId, threadId, revision }, pick: { kind: "element", app: "Sheets", title: "Open tickets", text: "" }, pass: 1, replace: true }],
  ]);
  assert.ok(!overlay.isDestroyed());
  assert.deepEqual(overlay.webContents.sent.at(-1)[1].picking.picked, [{ x: 40, y: 60, width: 300, height: 40 }]);
  assert.deepEqual(panel.calls, ["hide"]);
  // Escape brings the bar back, the pick already with the page.
  emit("quick:input", overlay.webContents, { kind: "close" });
  assert.deepEqual(source.sent.at(-1), ["quick:action", { kind: "pickEnd", reason: "cancelled" }]);
  assert.ok(overlay.isDestroyed());
  assert.deepEqual(panel.calls, ["hide", "show", "focus"]);
  // Removing a chip comes from the bar only and goes to the page that owns it.
  emit("quick:input", overlay.webContents, { kind: "unpick", id: "p1" });
  emit("quick:input", panel.webContents, { kind: "unpick", id: 7 });
  assert.equal(source.sent.length, 2);
  emit("quick:input", panel.webContents, { kind: "unpick", id: "p1" });
  assert.deepEqual(source.sent.at(-1), ["quick:action", { kind: "unpick", id: "p1" }]);
});

test("with the add key held each click adds a pick, the overlay stays and shows every picked outline", async t => {
  const { start, state, source, panel, emit, tick, settle } = fixture(t);
  emit("quick:snapshot", source, snapshot);
  start(panel.webContents);
  const [overlay] = state.windows;
  overlay.webContents.emit("did-finish-load");
  await tick();
  const picked = () => source.sent.filter(([, action]) => action.kind === "picked").length;
  emit("quick:input", overlay.webContents, { kind: "pickAt", more: true });
  await settle();
  assert.equal(picked(), 1);
  assert.ok(!overlay.isDestroyed());
  assert.deepEqual(panel.calls, ["hide"]);
  assert.deepEqual(overlay.webContents.sent.at(-1)[1].picking.picked, [{ x: 40, y: 60, width: 300, height: 40 }]);
  // Another element: its outline joins the first.
  state.answer = JSON.stringify({ ...found, icon: "iVBORw0KGgo=", frame: { x: 300, y: 400, width: 120, height: 30 } });
  state.cursor = { x: 310, y: 410 };
  await tick();
  await settle();
  emit("quick:input", overlay.webContents, { kind: "pickAt", more: true });
  await settle();
  assert.equal(picked(), 2);
  assert.equal(source.sent.at(-1)[1].pick.icon, "iVBORw0KGgo=");
  assert.deepEqual(overlay.webContents.sent.at(-1)[1].picking.picked,
    [{ x: 40, y: 60, width: 300, height: 40 }, { x: 200, y: 200, width: 120, height: 30 }]);
  assert.equal(source.sent.at(-1)[1].replace, undefined);
  // A plain click takes this one alone: the page drops the layer's other picks, the outlines follow, the layer stays.
  emit("quick:input", overlay.webContents, { kind: "pickAt" });
  await settle();
  assert.equal(picked(), 3);
  assert.equal(source.sent.at(-1)[1].replace, true);
  assert.deepEqual(overlay.webContents.sent.at(-1)[1].picking.picked, [{ x: 200, y: 200, width: 120, height: 30 }]);
  assert.ok(!overlay.isDestroyed());
});

test("a send empties the page's picks and their outlines leave the layer", async t => {
  const { start, state, source, panel, emit, tick, settle } = fixture(t);
  emit("quick:snapshot", source, snapshot);
  start(panel.webContents);
  const [overlay] = state.windows;
  overlay.webContents.emit("did-finish-load");
  await tick();
  emit("quick:input", overlay.webContents, { kind: "pickAt" });
  await settle();
  // A snapshot from before the page took the pick leaves the outline alone.
  emit("quick:snapshot", source, snapshot);
  assert.equal(overlay.webContents.sent.at(-1)[1].picking.picked.length, 1);
  emit("quick:snapshot", source, { ...snapshot, picks: [{ id: "p1", app: "Sheets", label: "Open tickets", quoted: false }] });
  assert.equal(overlay.webContents.sent.at(-1)[1].picking.picked.length, 1);
  emit("quick:snapshot", source, { ...snapshot, answer: { lines: [], busy: true } });
  assert.deepEqual(overlay.webContents.sent.at(-1)[1].picking.picked, []);
  assert.ok(!overlay.isDestroyed());
});

test("the same element taken twice with the add key gives one chip", async t => {
  const { start, state, source, panel, emit, tick, settle } = fixture(t);
  emit("quick:snapshot", source, snapshot);
  start(panel.webContents);
  const [overlay] = state.windows;
  overlay.webContents.emit("did-finish-load");
  await tick();
  for (let i = 0; i < 2; i++) {
    emit("quick:input", overlay.webContents, { kind: "pickAt", more: true });
    await settle();
  }
  assert.equal(source.sent.filter(([, action]) => action.kind === "picked").length, 1);
  assert.equal(overlay.webContents.sent.at(-1)[1].picking.picked.length, 1);
});

test("a second click while a pick is read keeps the first click's outline", async t => {
  const { start, state, source, panel, emit, tick, settle } = fixture(t);
  emit("quick:snapshot", source, snapshot);
  start(panel.webContents);
  const [overlay] = state.windows;
  overlay.webContents.emit("did-finish-load");
  await tick();
  await settle();
  emit("quick:input", overlay.webContents, { kind: "pickAt", more: true });
  // The pointer reaches another element before the first read ends, and the add key clicks again.
  state.answer = JSON.stringify({ ...found, frame: { x: 300, y: 400, width: 120, height: 30 } });
  emit("quick:input", overlay.webContents, { kind: "pickAt", more: true });
  await settle();
  assert.equal(source.sent.filter(([, action]) => action.kind === "picked").length, 1);
  assert.deepEqual(overlay.webContents.sent.at(-1)[1].picking.picked, [{ x: 40, y: 60, width: 300, height: 40 }]);
});

test("the overlay follows the page's voice and answer, and only its voice controls reach that page", async t => {
  const { start, state, source, panel, emit, tick, settle } = fixture(t);
  emit("quick:snapshot", source, snapshot);
  start(panel.webContents);
  const [overlay] = state.windows;
  overlay.webContents.emit("did-finish-load");
  await tick();
  await settle();
  const voice = { call: { phase: "listening" } };
  emit("quick:snapshot", source, { ...snapshot, voice, answer: { lines: [], busy: true } });
  assert.deepEqual(overlay.webContents.sent.at(-1)[1].voice, voice);
  assert.equal(overlay.webContents.sent.at(-1)[1].answer.busy, true);
  for (const action of [{ kind: "call", botId: "wren", action: "start" }, { kind: "dictate", botId: "wren", action: "start" }]) {
    emit("quick:input", overlay.webContents, action);
    assert.deepEqual(source.sent.at(-1), ["quick:action", action]);
  }
  const before = source.sent.length;
  // 2026-12-16 (M-20261216-001): what the person types in the layer's field reaches the page, as the
  // voice controls do; a call without a bot id and a call from the bar itself still reach nobody.
  emit("quick:input", overlay.webContents, { kind: "send", botId: "wren", text: "hi" });
  assert.deepEqual(source.sent.at(-1), ["quick:action", { kind: "send", botId: "wren", text: "hi" }]);
  emit("quick:input", overlay.webContents, { kind: "call", botId: 7, action: "start" });
  emit("quick:input", panel.webContents, { kind: "call", botId: "wren", action: "start" });
  assert.equal(source.sent.length, before + 1);
  // A live call keeps the pick open past the idle limit.
  t.mock.timers.tick(14_000);
  emit("quick:snapshot", source, { ...snapshot, voice });
  t.mock.timers.tick(14_000);
  await settle();
  assert.ok(!overlay.isDestroyed());
});

test("Tab turns to another bot: the layer stays and picks for that bot's conversation", async t => {
  const { start, state, source, panel, emit, tick, settle } = fixture(t);
  const two = { ...snapshot, bots: [...snapshot.bots, { id: "finch", name: "Finch" }] };
  emit("quick:snapshot", source, two);
  start(panel.webContents);
  const [overlay] = state.windows;
  overlay.webContents.emit("did-finish-load");
  await tick();
  emit("quick:input", overlay.webContents, { kind: "pickAt", more: true });
  await settle();
  // Tab goes through the bar's own switch on the page.
  emit("quick:input", overlay.webContents, { kind: "choose", botId: "finch" });
  assert.deepEqual(source.sent.at(-1), ["quick:action", { kind: "choose", botId: "finch" }]);
  // The page turns to that bot's conversation: the layer stays, without the other bot's outlines.
  emit("quick:snapshot", source, { ...two, selected: "finch", target: { ...target, botId: "finch" } });
  assert.ok(!overlay.isDestroyed());
  assert.ok(!source.sent.some(([, action]) => action.kind === "pickEnd"));
  assert.deepEqual(overlay.webContents.sent.at(-1)[1].picking.picked, []);
  await tick();
  await settle();
  // The next pick goes to that bot's conversation, from a new layer pass.
  emit("quick:input", overlay.webContents, { kind: "pickAt" });
  await settle();
  const last = source.sent.at(-1)[1];
  assert.equal(last.kind, "picked");
  assert.equal(last.target.botId, "finch");
  assert.equal(last.pass, 2);
  // A bot the page cannot pick for ends the layer as a moved conversation does.
  emit("quick:input", overlay.webContents, { kind: "choose", botId: "wren" });
  emit("quick:snapshot", source, { ...two, selected: "wren", target: null });
  assert.ok(overlay.isDestroyed());
  assert.deepEqual(source.sent.at(-1), ["quick:action", { kind: "pickEnd", reason: "cancelled" }]);
});

test("the layer draws the bar where the Quick bar is, never in a corner, and where the bar opens on another screen", async t => {
  // D-20261217-017: the compact bar is the Quick bar, so the layer shows it at the Quick bar's own place
  // (the hidden window's, moved or not), inside the layer's screen.
  const { start, state, source, panel, emit, tick, settle } = fixture(t);
  panel.bounds = { x: 300, y: 400, width: 544, height: 112 };
  emit("quick:snapshot", source, snapshot);
  start(panel.webContents);
  const [overlay] = state.windows;
  overlay.webContents.emit("did-finish-load");
  const bar = () => overlay.webContents.sent.at(-1)[1].picking.bar;
  assert.deepEqual(bar(), { x: 200, y: 200, width: 544 });
  await tick();
  await settle();
  assert.deepEqual(bar(), { x: 200, y: 200, width: 544 });
  // The pointer takes the layer to the second screen: the bar shows at the place it opens on that screen
  // (centred, a quarter down), drawn again at once even when the element under the pointer is the same.
  state.cursor = { x: 1000, y: 100 };
  await tick();
  assert.deepEqual(overlay.bounds, { x: 900, y: 0, width: 400, height: 300 });
  assert.deepEqual(bar(), { x: 0, y: 72, width: 400 });
});

test("Escape, a moved conversation and a closed bar each end the pick, and the pointer follows to another screen", async t => {
  const { start, state, source, panel, emit, tick } = fixture(t);
  emit("quick:snapshot", source, snapshot);
  start(panel.webContents);
  const [first] = state.windows;
  // A second press while picking opens nothing more.
  start(panel.webContents);
  assert.equal(state.windows.length, 1);
  state.cursor = { x: 1000, y: 100 };
  await tick();
  assert.deepEqual(first.bounds, { x: 900, y: 0, width: 400, height: 300 });
  emit("quick:input", first.webContents, { kind: "close" });
  assert.deepEqual(source.sent, [["quick:action", { kind: "pickEnd", reason: "cancelled" }]]);
  assert.ok(first.isDestroyed());
  assert.deepEqual(panel.calls, ["hide", "show", "focus"]);

  start(panel.webContents);
  emit("quick:snapshot", source, { ...snapshot, target: { ...target, revision: 2 } });
  state.cursor = { x: 151, y: 271 };
  await tick();
  assert.deepEqual(source.sent.at(-1), ["quick:action", { kind: "pickEnd", reason: "cancelled" }]);
  assert.ok(state.windows[1].isDestroyed());

  start(panel.webContents);
  assert.equal(state.windows.length, 3);
  panel.webContents.emit("destroyed");
  assert.ok(state.windows[2].isDestroyed());
});

test("no private conversation, another page's word or a protected field never reads anything", async t => {
  const { start, state, source, panel, emit, tick } = fixture(t);
  // Nothing was said by the owning page: the press answers that picking is unavailable and the bar stays.
  start(panel.webContents);
  assert.equal(state.windows.length, 0);
  assert.deepEqual(panel.calls, []);
  assert.deepEqual(source.sent, [["quick:action", { kind: "pickEnd", reason: "unavailable" }]]);
  // A page that is not the owning one cannot name a conversation.
  const other = { mainFrame: {} };
  emit("quick:snapshot", other, snapshot);
  emit("quick:snapshot", { sender: source, mainFrame: {} }, snapshot);
  start(panel.webContents);
  assert.equal(state.windows.length, 0);
  // The page moved on to another one: its last word no longer counts.
  emit("quick:snapshot", source, snapshot);
  state.page = contents();
  start(panel.webContents);
  assert.equal(state.windows.length, 0);
  state.page = source;
  // Protected keyboard input ends the pick with its own reason and reads nothing.
  state.secure = true;
  start(panel.webContents);
  assert.equal(state.windows.length, 1);
  await tick();
  assert.deepEqual(state.reads, []);
  assert.deepEqual(source.sent.at(-1), ["quick:action", { kind: "pickEnd", reason: "secure" }]);
  assert.deepEqual(panel.calls.slice(-2), ["show", "focus"]);
});

test("an element with nothing to read ends the pick and says so", async t => {
  const { start, state, source, panel, emit, settle } = fixture(t, { answer: { ...found, title: "" } });
  emit("quick:snapshot", source, snapshot);
  start(panel.webContents);
  emit("quick:input", state.windows[0].webContents, { kind: "pickAt" });
  await settle();
  assert.deepEqual(source.sent, [["quick:action", { kind: "pickEnd", reason: "unavailable" }]]);
});

// Point and chat from the desktop mascot (#11705).
function withMascot(t, options = {}) {
  const calls = [];
  const mascots = { stands: id => id === "wren", hide: id => calls.push("hide " + id), show: id => calls.push("show " + id) };
  const made = fixture(t, { mascots, ...options });
  made.emit("quick:snapshot", made.source, snapshot);
  made.start(made.panel.webContents);
  const [overlay] = made.state.windows;
  return { ...made, calls, overlay, press: action => made.emit("quick:input", overlay.webContents, action),
    ready() { overlay.webContents.emit("did-finish-load"); overlay.emit("ready-to-show"); } };
}
const reasonOf = source => source.sent.filter(([, action]) => action.kind === "pickEnd").map(([, action]) => action.reason);

test("the mascot leaves the desktop once the layer shows, and follows the pointer there", async t => {
  const { calls, ready, overlay, press } = withMascot(t);
  assert.deepEqual(calls, []);
  ready();
  assert.deepEqual(calls, ["hide wren"]);
  assert.equal(overlay.webContents.sent.at(-1)[1].picking.mascot, true);
  press({ kind: "close" });
  assert.deepEqual(calls, ["hide wren", "show wren"]);
});

test("Escape ends the whole mode: the bar goes too, and the mascot is back", t => {
  const { ready, press, panel, overlay, source, calls } = withMascot(t);
  ready();
  press({ kind: "close" });
  assert.ok(overlay.isDestroyed());
  assert.deepEqual(panel.calls, ["hide", "destroy"]);
  assert.deepEqual(reasonOf(source), ["cancelled"]);
  assert.equal(calls.at(-1), "show wren");
});

test("a press where there is nothing to take ends it; a press on something keeps it", async t => {
  const { ready, press, panel, overlay, state, tick, settle, calls } = withMascot(t);
  ready();
  await tick();
  press({ kind: "pickAt" });
  await settle();
  assert.ok(!overlay.isDestroyed());
  // Off every outline, with no word typed: a press elsewhere.
  state.answer = "null";
  state.cursor = { x: 700, y: 700 };
  await tick();
  press({ kind: "pickAt" });
  await settle();
  assert.ok(overlay.isDestroyed());
  assert.deepEqual(panel.calls, ["hide", "destroy"]);
  assert.equal(calls.at(-1), "show wren");
});

test("a press on something that cannot be read keeps the earlier picks, and says so until the pointer is elsewhere", async t => {
  const { ready, press, overlay, source, state, tick, settle } = withMascot(t);
  const picking = () => overlay.webContents.sent.at(-1)[1].picking;
  ready();
  await tick();
  press({ kind: "pickAt" });
  await settle();
  // An outline is there, but nothing in it can be read.
  state.answer = JSON.stringify({ ...found, title: "", frame: { x: 300, y: 400, width: 120, height: 30 } });
  state.cursor = { x: 310, y: 410 };
  await tick();
  press({ kind: "pickAt" });
  await settle();
  assert.ok(!overlay.isDestroyed());
  assert.deepEqual(reasonOf(source), []);
  assert.equal(picking().missed, true);
  assert.deepEqual(picking().picked, [{ x: 40, y: 60, width: 300, height: 40 }]);
  // Another try works: the same layer goes on, and no longer says it.
  state.answer = JSON.stringify({ ...found, title: "Closed tickets", frame: { x: 140, y: 500, width: 300, height: 40 } });
  state.cursor = { x: 160, y: 520 };
  await tick();
  assert.equal(picking().missed, undefined);
  press({ kind: "pickAt", more: true });
  await settle();
  assert.equal(source.sent.filter(([, action]) => action.kind === "picked").length, 2);
});

test("a press that reads nothing never drops the words being written, on an outline or off it", async t => {
  const { ready, press, overlay, state, settle } = withMascot(t, { answer: null });
  ready();
  press({ kind: "typing", on: true });
  press({ kind: "pickAt" });
  await settle();
  assert.ok(!overlay.isDestroyed());
  assert.equal(overlay.webContents.sent.at(-1)[1].picking.missed, true);
  // The words gone, the same press is a press elsewhere again.
  press({ kind: "typing", on: false });
  press({ kind: "pickAt" });
  await settle();
  assert.ok(overlay.isDestroyed());
  assert.equal(state.reads.length, 2);
});

test("a layer whose page does not load, or dies, brings the bar back with the reason", async t => {
  for (const how of ["load", "gone"]) {
    await t.test(how, async t => {
      const { ready, overlay, panel, source, calls, settle } = withMascot(t, how === "load" ? { broken: true } : {});
      if (how === "gone") {
        ready();
        overlay.webContents.emit("render-process-gone");
      }
      await settle();
      assert.ok(overlay.isDestroyed());
      assert.deepEqual(reasonOf(source), ["layer"]);
      assert.deepEqual(panel.calls, ["hide", "show", "focus"]);
      assert.equal(calls.at(-1), "show wren");
    });
  }
});

test("a send reaches the page, ends the mode and leaves the bar for the answer", t => {
  const { ready, press, panel, overlay, source, calls } = withMascot(t);
  ready();
  press({ kind: "send", botId: "wren", text: "  " });
  assert.ok(!overlay.isDestroyed());
  press({ kind: "send", botId: "wren", text: "What is this?" });
  assert.ok(overlay.isDestroyed());
  assert.deepEqual(source.sent.slice(-2).map(([, action]) => action.kind), ["send", "pickEnd"]);
  assert.deepEqual(reasonOf(source), ["sent"]);
  assert.deepEqual(panel.calls, ["hide", "show", "focus"]);
  assert.equal(calls.at(-1), "show wren");
});

test("the bar comes back for dictated words, and when pointing stopped working by itself", async t => {
  const { ready, press, panel, emit, source } = withMascot(t);
  ready();
  emit("quick:snapshot", source, { ...snapshot, voice: { dictation: { phase: "idle", text: "these rows" } } });
  press({ kind: "close" });
  assert.deepEqual(panel.calls, ["hide", "show", "focus"]);
});

test("a secure field closes the layer and the bar says why", async t => {
  const { ready, tick, state, panel, source, calls } = withMascot(t);
  ready();
  state.secure = true;
  await tick();
  assert.deepEqual(reasonOf(source), ["secure"]);
  assert.deepEqual(panel.calls, ["hide", "show", "focus"]);
  assert.equal(calls.at(-1), "show wren");
});

test("words being written keep the layer open while the pointer rests; without them it closes by itself", async t => {
  const { ready, press, overlay, tick } = withMascot(t);
  ready();
  press({ kind: "typing", on: true });
  for (let i = 0; i < 700; i++) await tick();
  assert.ok(!overlay.isDestroyed());
  press({ kind: "typing", on: false });
  for (let i = 0; i < 310; i++) await tick();
  assert.ok(overlay.isDestroyed());
});

test("a bot with no mascot on the desktop keeps the bar's own way: nothing hides, Escape brings the bar back", t => {
  const calls = [];
  const { start, emit, source, panel, state } = fixture(t, { mascots: { stands: () => false, hide: () => calls.push("hide"), show: () => calls.push("show") } });
  emit("quick:snapshot", source, snapshot);
  start(panel.webContents);
  const [overlay] = state.windows;
  overlay.emit("ready-to-show");
  emit("quick:input", overlay.webContents, { kind: "close" });
  assert.deepEqual(calls, []);
  assert.deepEqual(panel.calls, ["hide", "show", "focus"]);
});
