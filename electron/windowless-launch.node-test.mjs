// The windowless launch of the desktop app (Refs #6555): the wiring in main,
// the mode and the boot errors in the module, and a simulated helper that
// registers the bridge once, runs a command and then a file listing, and
// keeps that one registration when the app window opens. The login choice
// itself is tested with the window rule in open-at-login.node-test.mjs.
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import test from "node:test";
import { tmpdir } from "node:os";
import path, { join } from "node:path";
import { createDesktopBridge } from "./desktop-bridge.mjs";
import { createBootErrorReporter, createWindowlessLaunch, launchMode, launchModeAtLogin } from "./windowless-launch.mjs";

test("main keeps the windowless launch in its own module and reads it in three places", () => {
  const main = readFileSync(new URL("./main.mjs", import.meta.url), "utf8");
  // Decided once, at startup, before the bridge is built.
  assert.match(main, /const windowlessLaunch = createWindowlessLaunch\(\);/);
  assert.match(main, /windowlessLaunch\.arm\(\{ app, userDataDir: app\.getPath\("userData"\) \}\);/);
  // The helper's first bridge build hides the Dock icon; a later build brings
  // it back (windowless-launch.mjs).
  assert.match(main, /windowlessLaunch\.startup\(desktopBridgeConnector, app\.dock\);\n  return desktopBridgeConnector;/);
  // Boot opens the window only when the helper's bridge did not run.
  assert.match(main, /if \(windowlessLaunch\.bootOpensWindow\(\)\) if \(!restoredOrganizationEntry && !deliveredOrganizationEntry && \(!mainWindow \|\| mainWindow\.isDestroyed\(\)\)\) createWindow\(\);/);
  // The activate handler is main's own: the helper's window comes back by it.
  assert.match(main, /if \(BrowserWindow\.getAllWindows\(\)\.length === 0\) createWindow\(\);/);
});

test("the mode is the login window decision, and both modules read one rule", () => {
  const login = { platform: "darwin", choice: "on", wasOpenedAtLogin: true };
  assert.equal(launchMode(login), "helper");
  assert.equal(launchMode({ ...login, wasOpenedAtLogin: false }), "window", "a hand launch");
  assert.equal(launchMode({ ...login, choice: "unset" }), "window", "the choice never made");
  assert.equal(launchMode({ ...login, choice: "off" }), "window", "the person turned it off");
  assert.equal(launchMode({ ...login, platform: "win32" }), "window");
  assert.equal(launchMode({ ...login, platform: "linux" }), "window");
  const dir = mkdtempSync(join(tmpdir(), "helper-mode-"));
  writeFileSync(join(dir, "open-at-login.json"), JSON.stringify({ choice: "on" }));
  const opened = { getLoginItemSettings: () => ({ wasOpenedAtLogin: true }) };
  const hand = { getLoginItemSettings: () => ({ wasOpenedAtLogin: false }) };
  assert.equal(launchModeAtLogin(opened, dir, { platform: "darwin" }), "helper");
  assert.equal(launchModeAtLogin(hand, dir, { platform: "darwin" }), "window");
  assert.equal(launchModeAtLogin(opened, dir, { platform: "win32" }), "window", "no helper off macOS");
  rmSync(dir, { recursive: true, force: true });
  // One rule: the windowless module names the login window decision, it does
  // not copy it (open-at-login.mjs).
  const helper = readFileSync(new URL("./windowless-launch.mjs", import.meta.url), "utf8");
  assert.match(helper, /loginLaunchHidesWindow\(\{ platform, choice, wasOpenedAtLogin: openedAtLogin \}\) \? "helper" : "window";/);
  assert.doesNotMatch(helper, /platform === "darwin" && choice === "on" && openedAtLogin === true/);
});

test("a normal launch arms as the window, a sign-in launch as the helper", () => {
  const dir = mkdtempSync(join(tmpdir(), "helper-arm-"));
  writeFileSync(join(dir, "open-at-login.json"), JSON.stringify({ choice: "on" }));
  const opened = { getLoginItemSettings: () => ({ wasOpenedAtLogin: true }) };
  const sign = createWindowlessLaunch();
  sign.arm({ app: opened, userDataDir: dir, platform: "darwin" });
  assert.equal(sign.helper(), true);
  // Boot opens its window until the helper's bridge ran.
  assert.equal(sign.bootOpensWindow(), true, "boot opens the window until the bridge runs");
  sign.startup({}, { hide() {}, show() {} });
  assert.equal(sign.bootOpensWindow(), false, "the helper's boot opens no window");
  const hand = createWindowlessLaunch();
  hand.arm({ app: opened, userDataDir: dir, platform: "win32" });
  assert.equal(hand.helper(), false);
  assert.equal(hand.bootOpensWindow(), true, "a normal launch always opens its window");
  rmSync(dir, { recursive: true, force: true });
});

test("the helper's first bridge build hides the Dock icon once; the person's later build brings it back", () => {
  const dir = mkdtempSync(join(tmpdir(), "helper-dock-"));
  writeFileSync(join(dir, "open-at-login.json"), JSON.stringify({ choice: "on" }));
  const launch = createWindowlessLaunch();
  launch.arm({ app: { getLoginItemSettings: () => ({ wasOpenedAtLogin: true }) }, userDataDir: dir, platform: "darwin" });
  rmSync(dir, { recursive: true, force: true });
  let hidden = 0, shown = 0;
  const dock = { hide: () => { hidden += 1; }, show: () => { shown += 1; } };
  const first = { };
  launch.startup(first, dock);
  assert.equal(hidden, 1, "the Dock icon went with the helper launch");
  assert.equal(first.showDockIcon, undefined, "the helper has no icon to click");
  const second = { };
  launch.startup(second, dock);
  assert.equal(hidden, 1, "the icon is hidden once");
  assert.equal(typeof second.showDockIcon, "function", "the person's build can bring the icon back");
  second.showDockIcon();
  assert.equal(shown, 1);
});

test("a helper boot error quits without a dialog; a normal one shows it and quits", () => {
  const events = [];
  const app = { quit: () => events.push("quit") };
  const dialog = { showErrorBox: (title) => events.push(`dialog:${title}`) };
  createBootErrorReporter({ helperMode: true, app, dialog })("Sagax could not start", "detail");
  createBootErrorReporter({ helperMode: false, app, dialog })("Sagax could not start", "detail");
  assert.deepEqual(events, ["quit", "dialog:Sagax could not start", "quit"]);
});

/** A stub server that records the bridge registrations, answers a poll once
 * per queued job and the result calls, and records the disconnects. */
async function stubServer({ jobs = [] } = {}) {
  const state = { connects: [], jobs: [...jobs], served: [], results: [], disconnects: [] };
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const send = (value) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(value)); };
    if (req.url === "/api/auth/session") return send({ kind: "session", identity: "perspicax" });
    if (req.url === "/api/me/preferences") return send({ preferences: {} });
    if (req.url === "/api/desktop-bridge/connect") { state.connects.push(JSON.parse(body)); return send({ ok: true }); }
    if (req.url.endsWith("/poll")) {
      if (!state.jobs.length) { await new Promise((resolve) => setTimeout(resolve, 100)); return send({ job: null }); }
      const id = state.jobs.shift();
      // One of two: a command, then a file listing, in that order.
      const operation = state.served.length === 0
        ? { action: "run_command", command: "pwd", cwd: path.join(home) }
        : { action: "list_files", path: path.join(home) };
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
  let home = "";
  return { server, state, origin: `http://127.0.0.1:${server.address().port}`, setHome: (dir) => { home = dir; } };
}

/** Waits (synchronously) for `count` results, so the assertion sees them. */
function results(state, count) {
  for (let tries = 0; tries < 400 && state.results.length < count; tries++) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
  }
  return state.results;
}

test("a simulated helper runs a command and a listing on one registration, and the app window reuses it", async () => {
  const commandId = "c1a4d0a1-7d6e-4f4a-9b52-0f0e3f5f6a11";
  const listingId = "9b2f1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d";
  const { server, state, origin, setHome } = await stubServer({ jobs: [commandId, listingId] });
  const home = mkdtempSync(join(tmpdir(), "helper-bridge-"));
  setHome(home);
  writeFileSync(join(home, "helper-note.txt"), "hello");
  const options = {
    environment: () => ({ id: "org", name: "Example", origin }), fetch: globalThis.fetch, cookieHeader: async () => "",
    home, attachmentsDir: path.join(home, "tmp"), protectedPaths: [path.join(home, "app-data")],
    activityFile: path.join(home, "app-data", "bridge-activity.jsonl"),
    WebSocketImpl: null, hostname: "Nimbus-Mac", platform: "darwin", retryMs: 50,
  };
  // The helper: no window, the bridge of this app install (one desktop
  // bridge per install; the helper's main process and the app window's run
  // the same one, desktopBridge() in main.mjs).
  const helper = createDesktopBridge(options);
  helper.sync();
  let seen = results(state, 2);
  assert.deepEqual(seen.map((entry) => entry.jobId), [commandId, listingId], "the helper ran both jobs, in order");
  assert.equal(seen[0].result.isError, undefined, "the command ran");
  assert.match(JSON.stringify(seen[1].result), /helper-note\.txt/, "the listing saw the file");
  // The person opens the app window while the helper runs: the window's sync
  // sees the same environment and keeps the running registration; it opens
  // no second one.
  helper.sync();
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(state.connects.length, 1, "the window opened no second registration");
  helper.close();
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(state.disconnects.length, 1, "the closed bridge said goodbye");
  server.close();
  await new Promise((resolve) => { server.closeAllConnections?.(); resolve(); });
  rmSync(home, { recursive: true, force: true });
});
