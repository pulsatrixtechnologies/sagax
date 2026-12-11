import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const exposed = new Map();
const invoked = [];
const listeners = new Map();
const fakeElectron = {
  ipcRenderer: {
    on: (channel, handler) => {
      if (!listeners.has(channel)) listeners.set(channel, new Set());
      listeners.get(channel).add(handler);
    },
    removeListener: (channel, handler) => { listeners.get(channel)?.delete(handler); },
    invoke: async (...args) => { invoked.push(args); return args[0] === "window:fullscreen-state" ? { fullscreen: false } : true; },
    send: () => undefined,
  },
  contextBridge: {
    exposeInMainWorld: (name, api) => { exposed.set(name, api); },
  },
};
const entry = require.resolve("electron");
require.cache[entry] = { id: entry, filename: entry, loaded: true, exports: fakeElectron };
require("./artifact-window-preload.cjs");

test("artifact window preload exposes always-on-top, fit-to-content, the app window and the drawn record for a record, and OS fullscreen", async () => {
  assert.deepEqual([...exposed.keys()].sort(), ["artifactWindowSelf", "ogb"]);
  const self = exposed.get("artifactWindowSelf");
  assert.deepEqual(Object.keys(self).sort(), ["fitContent", "isAlwaysOnTop", "onPointer", "ready", "setAlwaysOnTop", "showMain"]);
  assert.equal(await self.isAlwaysOnTop(), true);
  assert.equal(await self.setAlwaysOnTop(true), true);
  assert.equal(await self.fitContent({ width: 640, height: 360 }), true);
  // a record's own window brings the app's window forward (M-20261210-006): no argument, one channel
  assert.equal(await self.showMain("ignored"), true);
  // and says its record is drawn so the window shows, never blank (D-20261210-023): no argument either
  assert.equal(await self.ready("ignored"), true);
  assert.deepEqual(invoked.splice(0), [
    ["artifact-window:get-top"],
    ["artifact-window:set-top", { on: true }],
    ["artifact-window:fit-content", { width: 640, height: 360 }],
    ["artifact-window:show-main"],
    ["artifact-window:ready"],
  ]);

  const controls = exposed.get("ogb").windowFullscreen;
  assert.deepEqual(Object.keys(controls).sort(), ["onChanged", "set", "state"]);
  await controls.set(true);
  await controls.state();
  assert.deepEqual(invoked, [
    ["window:set-fullscreen", true],
    ["window:fullscreen-state"],
  ]);
  const seen = [];
  const stop = controls.onChanged((fullscreen) => { seen.push(fullscreen); });
  for (const handler of listeners.get("window:fullscreen-changed") ?? []) handler({}, true);
  stop();
  assert.deepEqual(seen, [true]);
});

test("on macOS a page window lists and uninstalls installed apps, and installs none (#6602)", async () => {
  const installed = exposed.get("ogb").installedApps;
  if (process.platform !== "darwin") {
    assert.equal(installed, undefined);
    return;
  }
  assert.deepEqual(Object.keys(installed).sort(), ["list", "uninstall"]);
  invoked.length = 0;
  await installed.list();
  await installed.uninstall({ appId: "Rk3_x-9QpZ", extra: "dropped" });
  assert.deepEqual(invoked, [["installed-apps:list"], ["installed-apps:uninstall", { appId: "Rk3_x-9QpZ" }]]);
});

test("a page window gets the platform and its own caption controls; other windows do not (M-20261207-027)", async () => {
  const { PAGE_WINDOW_ARG } = await import("./artifact-window.mjs");
  // the window loaded above had no page window argument: nothing of the chrome
  assert.equal(exposed.get("ogb").platform, undefined);
  assert.equal(exposed.get("ogb").windowControls, undefined);

  const preloadPath = require.resolve("./artifact-window-preload.cjs");
  delete require.cache[preloadPath];
  process.argv.push(PAGE_WINDOW_ARG);
  try {
    require("./artifact-window-preload.cjs");
  } finally {
    process.argv.splice(process.argv.indexOf(PAGE_WINDOW_ARG), 1);
  }
  const ogb = exposed.get("ogb");
  assert.equal(ogb.platform, process.platform);
  const controls = ogb.windowControls;
  assert.deepEqual(Object.keys(controls).sort(), ["close", "minimize", "onMaximizedChanged", "state", "toggleMaximize"]);
  invoked.length = 0;
  await controls.minimize();
  await controls.toggleMaximize();
  await controls.close();
  await controls.state();
  // the main page's own channels: main acts on the sender's window only
  assert.deepEqual(invoked, [["window:minimize"], ["window:toggle-maximize"], ["window:close"], ["window:state"]]);
  const seen = [];
  const stop = controls.onMaximizedChanged((maximized) => { seen.push(maximized); });
  for (const handler of listeners.get("window:maximized-changed") ?? []) handler({}, true);
  stop();
  for (const handler of listeners.get("window:maximized-changed") ?? []) handler({}, false);
  assert.deepEqual(seen, [true]);
  // the rest of the surface is the same as any artifact window's
  assert.deepEqual(Object.keys(exposed.get("artifactWindowSelf")).sort(), ["fitContent", "isAlwaysOnTop", "onPointer", "ready", "setAlwaysOnTop", "showMain"]);
  assert.deepEqual(Object.keys(ogb.windowFullscreen).sort(), ["onChanged", "set", "state"]);
});

test("only a detached chat gets the narrow record open request", async () => {
  assert.equal(exposed.get("artifactWindowSelf").requestRecordOpen, undefined);
  const preloadPath = require.resolve("./artifact-window-preload.cjs");
  const chatArg = "--sagax-chat-window=1";
  delete require.cache[preloadPath];
  process.argv.push(chatArg);
  try {
    require("./artifact-window-preload.cjs");
  } finally {
    process.argv.splice(process.argv.indexOf(chatArg), 1);
  }
  invoked.length = 0;
  const request = { personId: "pr_ada", record: { product: "nimbus_desk", kind: "ticket", id: "42" } };
  await exposed.get("artifactWindowSelf").requestRecordOpen(request);
  assert.deepEqual(invoked, [["artifact-window:request-record-open", request]]);
  assert.equal(exposed.get("ogb").artifactWindow, undefined);
});
