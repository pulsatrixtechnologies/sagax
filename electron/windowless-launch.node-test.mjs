// The windowless launch of the desktop app (Refs #6555): the wiring in main,
// the mode, main's own createWindow played for an ordinary launch and for the
// helper, the way back to the window, and a simulated helper that registers
// the bridge once, runs a command and then a file listing, and keeps that one
// registration when the app window opens.
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { EventEmitter } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { runInNewContext } from "node:vm";
import test from "node:test";
import { tmpdir } from "node:os";
import path, { join } from "node:path";
import { createDesktopBridge } from "./desktop-bridge.mjs";
import { loginLaunchHidesWindow, loginLaunchVerdict } from "./open-at-login.mjs";
import * as windowless from "./windowless-launch.mjs";

const MAIN = readFileSync(new URL("./main.mjs", import.meta.url), "utf8");

/** The source of one top-level function of main.mjs. */
function mainFunction(name) {
  const start = MAIN.indexOf(`\nfunction ${name}(`);
  const end = MAIN.indexOf("\n}\n", start);
  assert.ok(start >= 0 && end > start, `main.mjs has ${name}`);
  return MAIN.slice(start, end + 2);
}

test("main decides the mode once at boot, and the bridge never reaches it", () => {
  assert.match(MAIN, /const windowlessLaunch = createWindowlessLaunch\(\);/);
  assert.equal(MAIN.match(/windowlessLaunch\.arm\(/g)?.length, 1, "one arm");
  assert.match(MAIN, /app\.whenReady\(\)\.then\(async \(\) => \{[\s\S]*windowlessLaunch\.arm\(\{ app, userDataDir: app\.getPath\("userData"\) \}\);\n  startupPhase\("reading saved credentials"\);/);
  // desktopBridge() runs at boot and again from the model picker and the
  // local model settings: building or reading the bridge changes nothing of
  // the launch mode, the Dock icon or the boot window.
  assert.doesNotMatch(mainFunction("desktopBridge"), /windowlessLaunch/);
  // Boot opens the window, except for the helper.
  assert.match(MAIN, /\n  if \(!windowlessLaunch\.bootOpensWindow\(\)\) slog\("windowless helper launch: no window at boot \(#6555\)"\);\n  else if \(!restoredOrganizationEntry && !deliveredOrganizationEntry && \(!mainWindow \|\| mainWindow\.isDestroyed\(\)\)\) createWindow\(\);\n/);
  // Every window main opens goes through createWindow, which asks first.
  assert.match(mainFunction("createWindow"), /const quietLogin = !windowlessLaunch\.windowOpens\(\) && firstWindowPending && !deferNavigation && quietLoginHidesFirstWindow\(app, app\.getPath\("userData"\)\);\n  firstWindowPending = false;/);
  // The activate event and the link opener come from the module.
  assert.match(MAIN, /openWindowForLink = installWindowReopen\(\{ app, mainWindow: \(\) => mainWindow, allWindows: \(\) => BrowserWindow\.getAllWindows\(\), createWindow \}\);/);
  assert.doesNotMatch(MAIN, /app\.on\("activate"/);
  // The module holds only what main wires and the mode rule: no boot error
  // reporter that main would not call.
  assert.deepEqual(Object.keys(windowless).sort(), ["createWindowlessLaunch", "installWindowReopen", "launchMode", "launchModeAtLogin"]);
  // The rules these comments carry stay in main.
  assert.match(MAIN, /only "Restart to update", the person's click, installs/);
  assert.match(MAIN, /the window the red button hid \(macOS\) comes back as it was/);
  assert.match(MAIN, /drop the orphaned secret rather than\n  \/\/ keep a third-party key at rest with no way to remove it\./);
});

test("the mode is the login window decision, and both modules read one rule", () => {
  const { launchMode, launchModeAtLogin } = windowless;
  const login = { platform: "darwin", choice: "on", wasOpenedAtLogin: true };
  assert.equal(launchMode(login), "helper");
  assert.equal(loginLaunchHidesWindow(login), true, "the window decision of the same launch");
  assert.equal(launchMode({ ...login, wasOpenedAtLogin: false }), "window", "a hand launch");
  assert.equal(launchMode({ ...login, choice: "unset" }), "window", "the choice never made");
  assert.equal(launchMode({ ...login, choice: "off" }), "window", "the person turned it off");
  assert.equal(launchMode({ ...login, platform: "win32" }), "helper");
  assert.equal(launchMode({ ...login, platform: "linux" }), "window");
  const dir = mkdtempSync(join(tmpdir(), "helper-mode-"));
  try {
    writeFileSync(join(dir, "open-at-login.json"), JSON.stringify({ choice: "on" }));
    const opened = { getLoginItemSettings: () => ({ wasOpenedAtLogin: true }) };
    const hand = { getLoginItemSettings: () => ({ wasOpenedAtLogin: false }) };
    assert.equal(launchModeAtLogin(opened, dir, { platform: "darwin" }), "helper");
    assert.equal(launchModeAtLogin(hand, dir, { platform: "darwin" }), "window");
    assert.equal(launchModeAtLogin(opened, dir, { platform: "win32" }), "helper");
    assert.equal(launchModeAtLogin(opened, dir, { platform: "linux" }), "window", "no helper on Linux");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  // One rule: the windowless module names the login window decision, it does
  // not copy it (open-at-login.mjs).
  const helper = readFileSync(new URL("./windowless-launch.mjs", import.meta.url), "utf8");
  assert.match(helper, /loginLaunchHidesWindow\(\{ platform, choice, wasOpenedAtLogin: openedAtLogin \}\) \? "helper" : "window";/);
  assert.doesNotMatch(helper, /platform === "darwin" && choice === "on" && openedAtLogin === true/);
});

/** One launch on a Mac whose person turned on opening at sign-in: the app
 * (its Dock spied on), the windowless launch armed as main arms it, and
 * main's own createWindow up to its visibility decision, with no native UI. */
function launchFixture(t, { openedAtLogin, platform = "darwin" }) {
  const dir = mkdtempSync(join(tmpdir(), "helper-launch-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "open-at-login.json"), JSON.stringify({ choice: "on" }));
  const dock = { hidden: 0, shown: 0, hide() { this.hidden += 1; }, show() { this.shown += 1; return Promise.resolve(); } };
  const app = { getPath: () => dir, getLoginItemSettings: () => ({ wasOpenedAtLogin: openedAtLogin }), dock };
  const launch = windowless.createWindowlessLaunch();
  launch.arm({ app, userDataDir: dir, platform });
  let quietReads = 0;
  const start = MAIN.indexOf("function mainPageWebPreferences()");
  const end = MAIN.indexOf("const primary = screen.getPrimaryDisplay()", start);
  assert.ok(start >= 0 && end > start);
  const createWindow = runInNewContext(MAIN.slice(start, end) + "return !stayHidden; } createWindow", {
    process: { platform },
    app,
    windowlessLaunch: launch,
    mainHiddenForPageLink: false,
    openWindowForLink: null,
    // main's quiet-login decision for this launch (open-at-login.mjs)
    quietLoginHidesFirstWindow(a, userDataDir) {
      quietReads += 1;
      return loginLaunchHidesWindow(loginLaunchVerdict(a, userDataDir, { platform }));
    },
  });
  return { launch, app, dock, createWindow, quietReads: () => quietReads };
}

test("an ordinary launch keeps main's behaviour: boot opens the window, shown, and the Dock is never touched", (t) => {
  for (const [name, options] of [["a hand launch", { openedAtLogin: false }], ["a sign-in launch on Linux", { openedAtLogin: true, platform: "linux" }]]) {
    const { launch, dock, createWindow, quietReads } = launchFixture(t, options);
    assert.equal(dock.hidden, 0, `${name}: the Dock icon stays at boot`);
    assert.equal(launch.bootOpensWindow(), true, `${name}: boot opens the window`);
    assert.equal(createWindow(), true, `${name}: the first window shows`);
    assert.equal(createWindow(), true, `${name}: a later window shows`);
    assert.equal(quietReads(), 1, `${name}: main's quiet-login decision is read once, for the first window`);
    assert.deepEqual([dock.hidden, dock.shown], [0, 0], `${name}: the Dock icon stays as on main`);
  }
});

test("the helper hides the Dock once at boot; its first window after a sign-in launch is visible with its Dock icon", (t) => {
  const { launch, dock, createWindow, quietReads } = launchFixture(t, { openedAtLogin: true });
  assert.equal(dock.hidden, 1, "the Dock icon (and the menu bar) went at boot");
  assert.equal(launch.bootOpensWindow(), false, "boot opens no window, whatever the bridge does");
  // A second arm, here with what a hand launch would read, decides nothing.
  launch.arm({ app: { getLoginItemSettings: () => ({ wasOpenedAtLogin: false }), dock }, userDataDir: tmpdir(), platform: "darwin" });
  assert.equal(dock.hidden, 1, "hidden once");
  assert.equal(launch.bootOpensWindow(), false, "still the helper: decided once");
  // The person opens the app (activate) or a link: main's createWindow.
  assert.equal(createWindow(), true, "the helper's first window shows: it is the person's, not a quiet login");
  assert.equal(dock.shown, 1, "the Dock icon and the menu bar came back with it");
  assert.equal(quietReads(), 0, "the sign-in launch's quiet login never hides the helper's window");
  assert.equal(createWindow(), true, "a later window shows too");
  assert.deepEqual([dock.hidden, dock.shown], [1, 1], "the icon is shown once and stays");
});

test("the way back to the window: the hidden window comes back as it was; with none, a new one opens", () => {
  const app = new EventEmitter();
  let win = null;
  let windows = [];
  const opened = [];
  const openLink = windowless.installWindowReopen({
    app,
    mainWindow: () => win,
    allWindows: () => windows,
    createWindow: () => { opened.push("window"); },
  });
  // The helper: no window yet. The Dock icon or the app opened again opens one.
  app.emit("activate");
  assert.deepEqual(opened, ["window"]);
  // The window the red button hid (macOS), minimized before.
  const calls = [];
  win = { isDestroyed: () => false, isMinimized: () => true, restore: () => calls.push("restore"), show: () => calls.push("show"), focus: () => calls.push("focus") };
  windows = [win];
  app.emit("activate");
  assert.deepEqual(calls, ["restore", "show", "focus"]);
  assert.deepEqual(opened, ["window"], "no second window");
  openLink();
  assert.deepEqual(opened, ["window"], "a link reuses the open window");
  // Another window is open (an artifact window), the main one is gone.
  win = null;
  windows = [{}];
  app.emit("activate");
  assert.deepEqual(opened, ["window"], "activate leaves the other windows be");
  openLink();
  assert.deepEqual(opened, ["window", "window"], "a link opens the main window");
});

/** A stub server that records the bridge registrations, answers a poll once
 * per queued job and the result calls, and records the disconnects. */
async function stubServer({ jobs = [], home }) {
  const state = { connects: [], jobs: [...jobs], served: [], results: [], disconnects: [] };
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const send = (value) => { if (!res.writableEnded) { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(value)); } };
    if (req.url === "/api/auth/session") return send({ kind: "session", identity: "perspicax" });
    if (req.url === "/api/me/preferences") return send({ preferences: {} });
    if (req.url === "/api/desktop-bridge/connect") { state.connects.push(JSON.parse(body)); return send({ ok: true }); }
    if (req.url.endsWith("/poll")) {
      if (!state.jobs.length) { await delay(100); return send({ job: null }); }
      const id = state.jobs.shift();
      // One of two: a command, then a file listing, in that order.
      const operation = state.served.length === 0
        ? { action: "run_command", command: "pwd", cwd: home }
        : { action: "list_files", path: home };
      state.served.push(operation.action);
      return send({ job: { id, operation } });
    }
    if (req.url.endsWith("/result")) { state.results.push(JSON.parse(body)); return send({ ok: true }); }
    if (req.url.endsWith("/disconnect")) { state.disconnects.push(req.url); return send({ ok: true }); }
    // The bridge also reports its system facts, its Apple apps and its local
    // models; the stub answers all of them.
    return send({ ok: true });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const close = () => new Promise((resolve) => { server.closeAllConnections(); server.close(() => resolve()); });
  return { state, close, origin: `http://127.0.0.1:${server.address().port}` };
}

/** Waits, without blocking the event loop the stub server answers on, until
 * `ready()` holds or the time is up. */
async function until(ready, ms = 5_000) {
  for (const stop = Date.now() + ms; !ready() && Date.now() < stop;) await delay(20);
  return ready();
}

test("a simulated helper runs a command and a listing on one registration, and the app window reuses it", async (t) => {
  const commandId = "c1a4d0a1-7d6e-4f4a-9b52-0f0e3f5f6a11";
  const listingId = "9b2f1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d";
  const home = mkdtempSync(join(tmpdir(), "helper-bridge-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const { state, close, origin } = await stubServer({ jobs: [commandId, listingId], home });
  t.after(close);
  writeFileSync(join(home, "helper-note.txt"), "hello");
  // The helper: no window, the bridge of this app install (one desktop
  // bridge per install; the helper's main process and the app window's run
  // the same one, desktopBridge() in main.mjs).
  const helper = createDesktopBridge({
    environment: () => ({ id: "org", name: "Example", origin }), fetch: globalThis.fetch, cookieHeader: async () => "",
    home, attachmentsDir: path.join(home, "tmp"), protectedPaths: [path.join(home, "app-data")],
    activityFile: path.join(home, "app-data", "bridge-activity.jsonl"),
    WebSocketImpl: null, hostname: "Example-Mac", platform: "darwin", retryMs: 50,
  });
  t.after(() => helper.close());
  helper.sync();
  assert.ok(await until(() => state.results.length >= 2), "both jobs answered");
  assert.deepEqual(state.results.map((entry) => entry.jobId), [commandId, listingId], "the helper ran both jobs, in order");
  assert.equal(state.results[0].result.isError, undefined, "the command ran");
  assert.match(JSON.stringify(state.results[1].result), /helper-note\.txt/, "the listing saw the file");
  // The person opens the app window while the helper runs: the window's sync
  // sees the same environment and keeps the running registration; it opens
  // no second one.
  helper.sync();
  await delay(150);
  assert.equal(state.connects.length, 1, "the window opened no second registration");
  helper.close();
  assert.ok(await until(() => state.disconnects.length === 1), "the closed bridge said goodbye");
});
