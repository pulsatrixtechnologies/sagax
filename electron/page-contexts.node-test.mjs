// One page per account in the main window (page-contexts.mjs): a switch
// shows the page already open, never loads it again, keeps each account on
// its own page, and closes only the page of the account that goes.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createDesktopAttention } from "./desktop-attention.mjs";
import { createBannerDelivery } from "./banner-delivery.mjs";
import environments from "./environments.cjs";
import { createPageContexts, isAccountHome } from "./page-contexts.mjs";

const PERSONAL = "http://127.0.0.1:8799";
const ORG = "https://org.example.test";
const OTHER = "https://other.example.test";

function contents(name, loads) {
  let destroyed = false;
  let url = "";
  return {
    name,
    focused: 0,
    isDestroyed: () => destroyed,
    loadURL: async (target) => { url = target; loads.push([name, target]); },
    getURL: () => url,
    focus() { this.focused++; },
    close: () => { destroyed = true; },
  };
}

function fixture({ maxPages } = {}) {
  const loads = [];
  const children = [];
  let made = 0;
  const own = contents("window", loads);
  const win = {
    webContents: own,
    destroyed: false,
    isDestroyed() { return this.destroyed; },
    getContentSize: () => [1200, 800],
    contentView: {
      addChildView: (view) => { const at = children.indexOf(view); if (at >= 0) children.splice(at, 1); children.push(view); },
      removeChildView: (view) => { const at = children.indexOf(view); if (at >= 0) children.splice(at, 1); },
    },
  };
  const created = [];
  const dropped = [];
  const pages = createPageContexts({
    window: () => win,
    createView: () => {
      const view = { webContents: contents(`view${++made}`, loads), visible: true, bounds: null,
        setVisible(on) { this.visible = on; }, setBounds(box) { this.bounds = box; } };
      return view;
    },
    onCreated: (page, origin) => created.push([page.name, origin]),
    onDropped: (page, origin) => dropped.push([page.name, origin]),
    ...(maxPages ? { maxPages } : {}),
  });
  const visible = () => children.filter((view) => view.visible).map((view) => view.webContents.name);
  return { pages, win, own, loads, children, created, dropped, visible };
}

test("the first account opens in the window's own page, the next in a view laid over it", () => {
  const f = fixture();
  const first = f.pages.show(PERSONAL);
  assert.equal(first.contents, f.own);
  assert.equal(first.reused, false);
  const second = f.pages.show(ORG, `${ORG}/pair`);
  assert.equal(second.reused, false);
  assert.notEqual(second.contents, f.own);
  assert.deepEqual(f.loads, [["window", PERSONAL], ["view1", `${ORG}/pair`]]);
  assert.deepEqual(f.created, [["view1", ORG]], "each new page gets the window's rules");
  assert.deepEqual(f.children[0].bounds, { x: 0, y: 0, width: 1200, height: 800 }, "the view covers the window's content");
  assert.deepEqual(f.visible(), ["view1"]);
  assert.equal(f.pages.activeContents(), second.contents);
  assert.equal(f.pages.originOf(second.contents), ORG);
  assert.equal(f.pages.originOf(f.own), PERSONAL);
});

test("a switch shows the page as it was: nothing loads again, nothing is signed out", () => {
  const f = fixture();
  f.pages.show(PERSONAL);
  const org = f.pages.show(ORG).contents;
  const loadsBefore = f.loads.length;
  for (let round = 0; round < 5; round++) {
    assert.deepEqual(f.pages.show(PERSONAL), { contents: f.own, reused: true });
    assert.deepEqual(f.visible(), [], "Personal's page shows: the organization's view is hidden, still open");
    assert.equal(f.pages.activeContents(), f.own);
    assert.deepEqual(f.pages.show(ORG), { contents: org, reused: true });
    assert.deepEqual(f.visible(), ["view1"]);
  }
  assert.equal(f.loads.length, loadsBefore, "no page was loaded again");
  assert.ok(f.own.focused > 0 && org.focused > 0, "the page shown takes the keyboard");
  assert.deepEqual(f.pages.openOrigins(), [PERSONAL, ORG]);
});

test("each account keeps its own page: two servers never share one", () => {
  const f = fixture();
  f.pages.show(PERSONAL);
  const org = f.pages.show(ORG).contents;
  const other = f.pages.show(OTHER).contents;
  assert.notEqual(org, other);
  assert.equal(f.pages.contentsFor(ORG), org);
  assert.equal(f.pages.contentsFor(OTHER), other);
  assert.equal(f.pages.contentsFor("https://unknown.example.test"), null);
  assert.equal(f.pages.isPage(org), true);
  assert.equal(f.pages.isPage({}), false);
  // the shown view is raised above every other child view (the two-desktop panes too)
  f.pages.show(ORG);
  assert.equal(f.children.at(-1).webContents, org);
});

test("signing out of one account closes its page only", () => {
  const f = fixture();
  f.pages.show(PERSONAL);
  const org = f.pages.show(ORG).contents;
  f.pages.show(OTHER);
  f.pages.drop(ORG);
  assert.equal(org.isDestroyed(), true);
  assert.deepEqual(f.dropped, [["view1", ORG]]);
  assert.equal(f.pages.contentsFor(ORG), null);
  assert.deepEqual(f.pages.openOrigins(), [PERSONAL, OTHER]);
  assert.equal(f.own.isDestroyed(), false, "Personal's page stays");
  // the next switch to that account opens a new page (its sign-in, now)
  const again = f.pages.show(ORG);
  assert.equal(again.reused, false);
  assert.notEqual(again.contents, org);
});

test("the window's own page, when its account goes, is emptied and belongs to the next account shown in it", async () => {
  const f = fixture();
  f.pages.show(ORG);
  f.pages.show(PERSONAL);
  f.pages.drop(ORG);
  assert.equal(f.pages.homeOrigin(), null);
  assert.equal(f.own.getURL(), "about:blank", "nothing of that account stays behind the other pages");
  assert.equal(f.pages.contentsFor(ORG), null);
  assert.equal(f.pages.activeContents(), f.pages.contentsFor(PERSONAL));
  assert.deepEqual(f.dropped, [["window", ORG]], "main forgets what it kept for that page");
});

test("an account that has its view keeps it when the window's own page is free: never two pages for one account", () => {
  const f = fixture();
  f.pages.show(ORG); // server mode: the server opens in the window's own page
  const personal = f.pages.show(PERSONAL).contents; // Personal, in a view
  f.pages.drop(ORG); // signed out of the server
  const again = f.pages.show(PERSONAL);
  assert.equal(again.contents, personal, "Personal's view, as it was");
  assert.equal(again.reused, true);
  assert.equal(f.pages.homeOrigin(), null, "the window's own page stays free");
  assert.equal(f.loads.filter(([name]) => name === "window").length, 2, "the window's page was only emptied, Personal never loaded into it");
  // the next account without a page takes the window's own page
  const other = f.pages.show(OTHER);
  assert.equal(other.contents, f.own);
  assert.equal(f.pages.homeOrigin(), OTHER);
});

test("past the limit the least recently shown page closes, never the one on screen nor the window's own", () => {
  const f = fixture({ maxPages: 3 });
  f.pages.show(PERSONAL);
  const org = f.pages.show(ORG).contents;
  const other = f.pages.show(OTHER).contents;
  f.pages.show(ORG);
  f.pages.show("https://third.example.test");
  assert.equal(other.isDestroyed(), true, "the least recently shown view closed");
  assert.equal(org.isDestroyed(), false);
  assert.equal(f.own.isDestroyed(), false);
  assert.deepEqual(f.pages.openOrigins(), [PERSONAL, ORG, "https://third.example.test"]);
});

test("a page prepared hidden is shown at once on the first switch", () => {
  const f = fixture();
  f.pages.show(PERSONAL);
  const prepared = f.pages.prepare(ORG);
  assert.ok(prepared);
  assert.deepEqual(f.visible(), [], "prepared hidden");
  assert.equal(f.pages.activeContents(), f.own, "Personal stays on screen");
  assert.equal(f.pages.prepare(ORG), null, "once");
  const shown = f.pages.show(ORG);
  assert.equal(shown.contents, prepared);
  assert.equal(shown.reused, true);
  assert.deepEqual(f.loads, [["window", PERSONAL], ["view1", ORG]], "loaded once, when prepared");
});

test("views follow the window's size, and go with the window", () => {
  const f = fixture();
  f.pages.show(PERSONAL);
  const org = f.pages.show(ORG).contents;
  f.win.getContentSize = () => [900, 600];
  f.pages.layout();
  assert.deepEqual(f.children[0].bounds, { x: 0, y: 0, width: 900, height: 600 });
  f.pages.reset();
  assert.equal(org.isDestroyed(), true);
  assert.deepEqual(f.pages.openOrigins(), []);
});

test("only the account root reuses the page without navigating", () => {
  assert.equal(isAccountHome(ORG, ORG), true);
  assert.equal(isAccountHome(ORG + "/", ORG), true);
  assert.equal(isAccountHome(ORG + "/settings", ORG), false);
  assert.equal(isAccountHome(ORG + "/?join=demo", ORG), false);
  assert.equal(isAccountHome(PERSONAL, ORG), false);
});

async function restoredDeny(scenario, timeoutMs) {
  const f = fixture({ maxPages: 3 });
  const ipc = new EventEmitter();
  let pages = scenario === "early" ? null : f.pages;
  f.pages.show(PERSONAL);
  if (scenario === "evicted") {
    f.pages.show(ORG);
    f.pages.show(OTHER);
    f.pages.show("https://fourth.example.test");
  }
  assert.equal(f.pages.contentsFor(ORG), null);
  const active = f.pages.activeContents();
  const visible = f.visible();
  const notes = [];
  class Note extends EventEmitter {
    static async getHistory() { return []; }
    show() { notes.push(this); }
  }
  const target = { threadId: "thread", requestId: "request" };
  let records = { notice: { id: "n1", origin: ORG, title: "Review", target,
    actions: [{ type: "button", text: "Deny" }], withdrawKey: "request" } };
  const bundles = [];
  const delivery = createBannerDelivery({
    ipc, pages: () => pages, allowed: origin => origin === ORG, timeoutMs,
    syncBundle: () => bundles.push([...delivery.loading]),
  });
  const attention = createDesktopAttention({
    platform: "darwin", Notification: Note, getWindow: () => f.win,
    store: { read: () => ({ records }), write: (value) => { records = value.records; } },
    onAction: delivery.deliver,
  });
  await attention.adoptDelivered();
  notes[0].emit("action", null, 0);
  notes[0].emit("close");
  assert.ok(records.notice, "keep the record until the posting page receives Deny");
  pages = f.pages;
  delivery.resume();
  return { f, pages, bundles, active, visible, ipc, notes, target, attention, record: () => records.notice };
}

for (const scenario of ["restored", "evicted", "early"]) {
  test(`Deny waits for the posting account without switching (${scenario})`, async () => {
    const { f, pages, bundles, active, visible, ipc, target, record } = await restoredDeny(scenario);
    const page = pages.contentsFor(ORG);
    assert.ok(page);
    assert.equal(page.focused, 0);
    assert.equal(pages.activeContents(), active);
    assert.deepEqual(f.visible(), visible);
    assert.ok(pages.openOrigins().length <= 3);
    const sent = [];
    page.mainFrame = { url: ORG, send: (...args) => sent.push(args) };
    const event = { sender: page, senderFrame: page.mainFrame };
    ipc.emit("desktop:notification-ready", event, true);
    assert.deepEqual(sent[0].slice(0, 4), ["desktop:notification-action", "n1", "deny", target]);
    assert.deepEqual(bundles, [[ORG]]);
    active.mainFrame = { url: pages.activeOrigin() };
    ipc.emit("desktop:notification-received", { sender: active, senderFrame: active.mainFrame }, sent[0][4]);
    await Promise.resolve();
    assert.ok(record());
    ipc.emit("desktop:notification-received", event, sent[0][4]);
    assert.deepEqual(bundles, [[ORG], []]);
    await Promise.resolve();
    assert.equal(record(), undefined);
  });
}

test("a failed handoff restores the banner, and a second tap can deliver it", async () => {
  const { pages, ipc, notes, record } = await restoredDeny("restored");
  const page = pages.contentsFor(ORG);
  page.mainFrame = { url: ORG, send: () => { throw new Error("frame gone"); } };
  const event = { sender: page, senderFrame: page.mainFrame };
  ipc.emit("desktop:notification-ready", event, true);
  await Promise.resolve();
  assert.equal(notes.length, 2);
  assert.ok(record());
  page.mainFrame.send = (_channel, _id, _action, _target, key) => ipc.emit("desktop:notification-received", event, key);
  notes[1].emit("action", null, 0);
  await Promise.resolve();
  assert.equal(record(), undefined);
});

test("a page that never subscribes gets a visible retry, not a late denial", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { pages, ipc, notes, record } = await restoredDeny("restored", 100);
  t.mock.timers.tick(100);
  await Promise.resolve();
  assert.equal(notes.length, 2);
  assert.ok(record());
  const page = pages.contentsFor(ORG);
  let sends = 0;
  page.mainFrame = { url: ORG, send: () => { sends++; } };
  ipc.emit("desktop:notification-ready", { sender: page, senderFrame: page.mainFrame }, true);
  assert.equal(sends, 0);
});

test("withdrawal cancels a pending Deny without reposting it", async () => {
  const { pages, ipc, attention, notes, record } = await restoredDeny("restored");
  attention.withdraw("request");
  const page = pages.contentsFor(ORG);
  let sends = 0;
  page.mainFrame = { url: ORG, send: () => { sends++; } };
  ipc.emit("desktop:notification-ready", { sender: page, senderFrame: page.mainFrame }, true);
  await Promise.resolve();
  assert.equal(sends, 0);
  assert.equal(notes.length, 1);
  assert.equal(record(), undefined);
});

// What main.mjs really hands to its modules, run against a state the test can change.
function fromMain(pattern, world) {
  const main = readFileSync(new URL("./main.mjs", import.meta.url), "utf8").replaceAll("\r\n", "\n");
  const source = main.match(pattern)?.[1];
  assert.ok(source, `main.mjs has ${pattern}`);
  // Any other part of the app answers nothing.
  const absent = new Proxy(function () {}, { get: (_target, key) => (key === Symbol.toPrimitive ? () => "" : absent), apply: () => absent });
  const scope = new Proxy(world, {
    has: (target, key) => key in target || !(key in globalThis),
    get: (target, key) => (key === Symbol.unscopables ? undefined : key in target ? target[key] : absent),
  });
  return new Function("scope", `with (scope) { return (${source.replace(/^onReady/, "function onReady")}); }`)(scope);
}
const deliveryOptions = (world) => fromMain(/createBannerDelivery\((\{\n[\s\S]*?\n\})\);/, world);
function mainAllows(state, { localOrigin = PERSONAL, companion = null } = {}) {
  return deliveryOptions({ ...environments, environmentsState: state, desktopShutdownStarted: false, desktopRemoteAccess: companion, rendererOrigin: () => localOrigin }).allowed;
}
const SAVED = [{ id: "org", kind: "remote", name: "Org", origin: ORG, org: true }, { id: "other", kind: "remote", name: "Other", origin: OTHER }];

test("server mode: a Deny on Personal's banner reaches Personal, on screen or hidden, and no other account", async () => {
  for (const activeId of ["local", "org"]) {
    const state = { environments: SAVED, activeId, serverModeId: "org", personal: true };
    const f = fixture();
    f.pages.show(ORG);
    f.pages.show(PERSONAL);
    if (activeId === "org") f.pages.show(ORG);
    const ipc = new EventEmitter();
    const sent = [];
    for (const origin of [ORG, PERSONAL]) {
      const page = f.pages.contentsFor(origin);
      page.mainFrame = { url: `${origin}/`, send: (...args) => {
        sent.push([origin, args[1]]);
        ipc.emit("desktop:notification-received", { sender: page, senderFrame: page.mainFrame }, args[4]);
      } };
    }
    const delivery = createBannerDelivery({ ipc, pages: () => f.pages, allowed: mainAllows(state), syncBundle: () => true });
    for (const origin of [ORG, PERSONAL]) {
      const page = f.pages.contentsFor(origin);
      ipc.emit("desktop:notification-ready", { sender: page, senderFrame: page.mainFrame }, true);
    }
    const deny = (id, origin) => delivery.deliver(id, "deny", { threadId: "t", requestId: "r" }, () => origin, new AbortController().signal);
    assert.equal(await deny("mine", PERSONAL), true, `Personal's Deny is delivered (${activeId} on screen)`);
    assert.equal(await deny("org", ORG), true);
    assert.equal(await deny("other", OTHER), false);
    assert.deepEqual(sent, [[PERSONAL, "mine"], [ORG, "org"]]);
  }
});

test("a Deny only reaches the accounts this app opens in its current mode", () => {
  const all = [PERSONAL, ORG, OTHER, "https://unknown.example.test"];
  const reached = (state, options) => all.filter(mainAllows(state, options));
  assert.deepEqual(reached({ environments: SAVED, activeId: "local" }), [PERSONAL, ORG, OTHER]);
  assert.deepEqual(reached({ environments: SAVED, activeId: "org", serverModeId: "org" }), [PERSONAL, ORG]);
  assert.deepEqual(reached({ environments: SAVED, activeId: "local" }, { companion: {} }), [PERSONAL]);
});

/** The main process around one restored banner, wired by main.mjs's own code.
 * Every page acknowledges at once, whoever answers at its address. */
async function restoredInMain(notice, state, changes = {}) {
  const f = fixture();
  f.pages.show(ORG);
  const ipc = new EventEmitter();
  const sent = [];
  const notes = [];
  let records = { notice: { title: "Review", withdrawKey: "request", target: { threadId: "t", requestId: "r" },
    actions: [{ type: "button", text: "Deny" }], id: "n1", ...notice } };
  const world = {
    ...environments, environmentsState: state, desktopShutdownStarted: false, desktopRemoteAccess: null, serverReady: false,
    rendererOrigin: () => world.localOrigin, localOrigin: PERSONAL, runningDataDir: "/data/a", desktopDataDir: () => "/data/a",
    ipcMain: ipc, pageContexts: f.pages, syncBundledUi: () => true, process: { platform: "darwin" }, mainWindow: f.win,
    Notification: class extends EventEmitter {
      static async getHistory() { return []; }
      show() { notes.push(this); }
    },
    deliveredNotificationStore: { read: () => ({ records }), write: (value) => { records = value.records; } },
    BrowserWindow: { getAllWindows: () => [] }, localPage: () => null,
    ...changes,
  };
  world.bannerDelivery = createBannerDelivery(deliveryOptions(world));
  const attention = createDesktopAttention(fromMain(/createDesktopAttention\((\{\n[\s\S]*?\n\})\);/, world));
  await attention.adoptDelivered();
  const settled = () => new Promise((resolve) => setImmediate(resolve));
  return {
    world, f, notes, sent, record: () => records.notice,
    tap: async () => { notes.at(-1).emit("action", null, 0); await settled(); },
    /** createServerSupervisor's onReady, as main.mjs wrote it. */
    ready: async () => { fromMain(/\n  (onReady\(proc\) \{\n[\s\S]*?\n  \}),\n/, world)({ pid: 1 }); await settled(); },
    subscribe: async (origin) => {
      const page = f.pages.contentsFor(origin);
      page.mainFrame = { url: `${origin}/`, send: (...args) => {
        sent.push([origin, args[1]]);
        ipc.emit("desktop:notification-received", { sender: page, senderFrame: page.mainFrame }, args[4]);
      } };
      ipc.emit("desktop:notification-ready", { sender: page, senderFrame: page.mainFrame }, true);
      await settled();
    },
  };
}
const SERVER_MODE = { environments: SAVED, activeId: "org", serverModeId: "org" };
const MINE = { origin: PERSONAL, local: "/data/a" };

test("a Personal Deny opens no page while this computer's server is not running, then goes out when it is ready", async () => {
  const m = await restoredInMain(MINE, SERVER_MODE);
  await m.tap();
  assert.equal(m.f.pages.contentsFor(PERSONAL), null, "whatever answers at the local address is not Personal");
  assert.ok(m.record());
  await m.ready();
  await m.subscribe(PERSONAL);
  assert.deepEqual(m.sent, [[PERSONAL, "n1"]]);
  assert.equal(m.record(), undefined);
});

test("a Personal page already open gets no Deny while this computer's server is down", async () => {
  const m = await restoredInMain(MINE, SERVER_MODE);
  m.f.pages.show(PERSONAL);
  await m.subscribe(PERSONAL);
  await m.tap();
  assert.deepEqual(m.sent, []);
  assert.ok(m.record());
});

test("a Personal Deny whose server never starts comes back as a banner", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const m = await restoredInMain(MINE, SERVER_MODE);
  await m.tap();
  t.mock.timers.tick(30_000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(m.f.pages.contentsFor(PERSONAL), null);
  assert.equal(m.notes.length, 2);
  assert.ok(m.record());
});

test("a waiting Personal Deny follows the port its server starts on", async () => {
  const moved = "http://127.0.0.1:8800";
  const m = await restoredInMain(MINE, SERVER_MODE);
  await m.tap();
  m.world.localOrigin = moved;
  await m.ready();
  assert.equal(m.f.pages.contentsFor(PERSONAL), null);
  await m.subscribe(moved);
  assert.deepEqual(m.sent, [[moved, "n1"]]);
  assert.equal(m.record(), undefined);
});

for (const [when, serverReady] of [["waiting for the server", false], ["waiting for its page", true]]) {
  test(`a Personal Deny ${when} never reaches another data folder at the same address`, async () => {
    const m = await restoredInMain(MINE, { environments: SAVED, activeId: "org" }, { serverReady });
    await m.tap();
    m.world.runningDataDir = "/data/b";
    await m.ready();
    if (m.f.pages.contentsFor(PERSONAL)) await m.subscribe(PERSONAL);
    assert.deepEqual(m.sent, []);
    assert.ok(m.record());
    assert.equal(m.notes.length, 2, "the banner is back");
  });
}

test("a saved server's Deny never reaches Personal when this computer's server took its address", async () => {
  const state = { environments: [...SAVED, { id: "near", kind: "remote", name: "Near", origin: PERSONAL }], activeId: "org" };
  const m = await restoredInMain({ origin: PERSONAL }, state, { serverReady: true });
  m.f.pages.show(PERSONAL);
  await m.subscribe(PERSONAL);
  await m.tap();
  assert.deepEqual(m.sent, []);
  assert.ok(m.record());
});

test("a companion window delivers its own Deny only, once its relay runs", async () => {
  const companion = { desktopRemoteAccess: { endpoint: "one" } };
  const state = { environments: SAVED, activeId: "local" };
  const mine = { origin: PERSONAL, local: "companion:one" };
  for (const [notice, serverReady, sent] of [[mine, true, 1], [mine, false, 0], [{ ...mine, local: "companion:two" }, true, 0], [{ origin: ORG }, true, 0]]) {
    const m = await restoredInMain(notice, state, { ...companion, serverReady });
    m.f.pages.show(PERSONAL);
    await m.subscribe(ORG);
    await m.subscribe(PERSONAL);
    await m.tap();
    assert.equal(m.sent.length, sent);
    assert.equal(Boolean(m.record()), !sent);
  }
});
