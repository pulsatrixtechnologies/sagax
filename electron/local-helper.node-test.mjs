// The windowless helper mode of the desktop app (Refs #6555): the wiring in
// main, the clean stop at sign-out, and a simulated helper that registers the
// bridge once and runs a job, then the app window reusing that bridge. The
// mode decision itself is tested with the login choice in
// open-at-login.node-test.mjs.
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import test from "node:test";
import { tmpdir } from "node:os";
import path, { join } from "node:path";
import { createDesktopBridge } from "./desktop-bridge.mjs";
import { helperQuitsWhenSessionEnds } from "./local-helper.mjs";

test("main runs the windowless helper only for a helper launch, and keeps the window for a normal one", () => {
  const main = readFileSync(new URL("./main.mjs", import.meta.url), "utf8");
  assert.match(main, /launchRunMode = launchModeAtLogin\(app, app\.getPath\("userData"\)\);/);
  assert.match(main, /const helperMode = launchRunMode === "helper";/);
  assert.match(main, /if \(helperMode\) \{\n    \/\/ The windowless helper[\s\S]{0,600}?app\.dock\?\.hide\(\);\n    helperQuitsWhenSessionEnds\(\{ app, bridge: desktopBridgeConnector \}\);/);
  // The helper launch never creates the first window; a normal one does.
  assert.match(main, /\} else if \(!restoredOrganizationEntry && !deliveredOrganizationEntry && \(!mainWindow \|\| mainWindow\.isDestroyed\(\)\)\) createWindow\(\);/);
  // Clicking the Dock icon of the windowless helper shows the window.
  assert.match(main, /if \(launchRunMode === "helper"\) app\.dock\?\.show\(\);\n    createWindow\(\);/);
});

test("sign-out closes the bridge (its goodbye) and the helper process ends", () => {
  const handlers = new Map();
  const app = { on: (name, handler) => handlers.set(name, handler), exit: (code) => handlers.set("exit", code) };
  let closed = 0;
  helperQuitsWhenSessionEnds({ app, bridge: { close: () => { closed += 1; } } });
  assert.equal(closed, 0);
  handlers.get("session-end")();
  assert.equal(closed, 1, "the bridge said goodbye");
  assert.equal(handlers.get("exit"), 0);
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
      return send({ job: { id: state.jobs.shift(), operation: { action: "list_files", path: "~" } } });
    }
    if (req.url.endsWith("/result")) { state.results.push(JSON.parse(body)); return send({ ok: true }); }
    if (req.url.endsWith("/disconnect")) { state.disconnects.push(req.url); return send({ ok: true }); }
    // The bridge also reports its system facts, its Apple apps and its local
    // models; the stub answers all of them.
    return send({ ok: true });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, state, origin: `http://127.0.0.1:${server.address().port}` };
}

test("a simulated helper registers the bridge once and the app window reuses it: one registration per install", async () => {
  const jobId = "6f9619ff-8b86-4011-b42d-00c04fc964ff";
  const { server, state, origin } = await stubServer({ jobs: [jobId] });
  const home = mkdtempSync(join(tmpdir(), "helper-bridge-"));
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
  for (let tries = 0; tries < 100 && !state.results.length; tries++) await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(state.connects.length, 1, "the helper registered the computer once");
  assert.equal(state.connects[0].name, "Nimbus-Mac");
  assert.deepEqual(state.results.map((entry) => entry.jobId), [jobId], "the helper ran the job");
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