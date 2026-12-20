// Windows start at sign-in: the Run key, the logon-task fallback, removal,
// the same windowless helper as macOS, and the same bridge registration.
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { tmpdir } from "node:os";
import path, { join } from "node:path";
import { createDesktopBridge } from "./desktop-bridge.mjs";
import { applyLoginItem, OPENED_AT_LOGIN_ARG } from "./open-at-login.mjs";
import { createWindowlessLaunch } from "./windowless-launch.mjs";
import { applyWindowsStart, windowsExeCommand } from "./windows-start-at-login.mjs";

const EXE = "C:\\Program Files\\Sagax\\Sagax.exe";
const COMMAND = `"${EXE}" ${OPENED_AT_LOGIN_ARG}`;

/** A Windows session that records reg and schtasks. `failRun` refuses the Run key. */
function windowsHost() {
  const state = { run: null, task: null, calls: [], failRun: false, failDelete: false };
  const run = (program, args) => {
    state.calls.push([program, ...args]);
    if (program === "reg" && args[0] === "add") {
      if (state.failRun) return { ok: false, status: 1, stdout: "", stderr: "ERROR: Access is denied." };
      state.run = args[args.indexOf("/d") + 1];
      return { ok: true, status: 0, stdout: "The operation completed successfully.", stderr: "" };
    }
    if (program === "reg" && args[0] === "delete") {
      if (state.failDelete) return { ok: false, status: 1, stdout: "", stderr: "ERROR: Access is denied." };
      if (state.run === null) return { ok: false, status: 1, stdout: "", stderr: "ERROR: The system was unable to find the specified registry key or value." };
      state.run = null;
      return { ok: true, status: 0, stdout: "The operation completed successfully.", stderr: "" };
    }
    if (program === "powershell.exe" && String(args.at(-1)).includes("Register-ScheduledTask")) {
      state.task = args.at(-1);
      return { ok: true, status: 0, stdout: "", stderr: "" };
    }
    if (program === "powershell.exe" && String(args.at(-1)).includes("Unregister-ScheduledTask")) {
      if (state.failDelete) return { ok: false, status: 1, stdout: "", stderr: "ERROR: Access is denied." };
      if (state.task === null) return { ok: false, status: 1, stdout: "", stderr: "No matching MSFT_ScheduledTask objects found" };
      state.task = null;
      return { ok: true, status: 0, stdout: "", stderr: "" };
    }
    return { ok: false, status: 1, stdout: "", stderr: "unexpected command" };
  };
  return { state, run };
}

test("accepting on Windows writes the Run key and drops a leftover logon task", () => {
  const host = windowsHost();
  host.state.task = "leftover";
  const result = applyWindowsStart({ choice: "on", exePath: EXE, run: host.run });
  assert.deepEqual(result, { applied: true, openAtLogin: true, via: "run-key" });
  assert.equal(host.state.run, COMMAND);
  assert.equal(host.state.task, null);
  assert.deepEqual(host.state.calls[0], ["reg", "add", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run", "/v", "Sagax", "/t", "REG_SZ", "/d", COMMAND, "/f"]);
  assert.equal(host.state.calls[1][0], "powershell.exe");
  assert.match(host.state.calls[1].at(-1), /Unregister-ScheduledTask -TaskName 'Sagax' -Confirm:\$false/);
  assert.equal(windowsExeCommand(EXE), COMMAND);
});

test("a refused Run key falls back to a logon scheduled task", () => {
  const host = windowsHost();
  host.state.failRun = true;
  const result = applyWindowsStart({ choice: "on", exePath: EXE, run: host.run });
  assert.deepEqual(result, { applied: true, openAtLogin: true, via: "logon-task" });
  assert.equal(host.state.run, null);
  const script = host.state.calls[1].at(-1);
  assert.match(script, /New-ScheduledTaskAction -Execute 'C:\\Program Files\\Sagax\\Sagax.exe' -Argument '--sagax-opened-at-login'/);
  assert.match(script, /New-ScheduledTaskTrigger -AtLogOn -User \$env:USERNAME/);
  assert.match(script, /LogonType Interactive -RunLevel Limited/);
  assert.match(script, /Register-ScheduledTask -TaskName 'Sagax'/);
  assert.equal(host.state.calls[1][0], "powershell.exe");
  assert.equal(host.state.task, script);
});

test("declining removes the Run key and the logon task, including when they are already gone", () => {
  const present = windowsHost();
  present.state.run = COMMAND;
  present.state.task = COMMAND;
  assert.deepEqual(applyWindowsStart({ choice: "off", exePath: EXE, run: present.run }), { applied: true, openAtLogin: false });
  assert.equal(present.state.run, null);
  assert.equal(present.state.task, null);
  assert.deepEqual(present.state.calls[0], ["reg", "delete", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run", "/v", "Sagax", "/f"]);
  assert.match(present.state.calls[1].at(-1), /Unregister-ScheduledTask -TaskName 'Sagax'/);
  const absent = windowsHost();
  assert.deepEqual(applyWindowsStart({ choice: "off", exePath: EXE, run: absent.run }), { applied: true, openAtLogin: false });
});

test("a refused removal is not applied, and a path that is not a Windows executable is not written", () => {
  const host = windowsHost();
  host.state.run = COMMAND;
  host.state.failDelete = true;
  assert.deepEqual(applyWindowsStart({ choice: "off", exePath: EXE, run: host.run }), { applied: false, openAtLogin: false });
  assert.equal(host.state.run, COMMAND);
  assert.equal(windowsExeCommand("Sagax.exe"), null);
  assert.deepEqual(applyWindowsStart({ choice: "on", exePath: "Sagax.exe", run: host.run }), { applied: false, openAtLogin: false });
});

test("the Mac login item is unchanged, and an unset choice writes nothing", () => {
  const seen = [];
  let runs = 0;
  const app = { setLoginItemSettings(value) { seen.push(value); } };
  const run = () => { runs += 1; return { ok: true, status: 0, stdout: "", stderr: "" }; };
  assert.deepEqual(applyLoginItem(app, "on", "darwin", { run, exePath: EXE }), { applied: true, openAtLogin: true });
  assert.deepEqual(applyLoginItem(app, "off", "darwin", { run, exePath: EXE }), { applied: true, openAtLogin: false });
  assert.deepEqual(applyLoginItem(app, "unset", "win32", { run, exePath: EXE }), { applied: false, openAtLogin: false });
  assert.deepEqual(seen, [{ openAtLogin: true }, { openAtLogin: false }]);
  assert.equal(runs, 0);
});

test("a Windows sign-in launch is the helper and does not hide a Dock icon", () => {
  const dir = mkdtempSync(join(tmpdir(), "win-login-"));
  try {
    writeFileSync(join(dir, "open-at-login.json"), JSON.stringify({ choice: "on" }));
    const dock = { hidden: 0, hide() { this.hidden += 1; }, show() { return Promise.resolve(); } };
    const app = { getLoginItemSettings: () => ({ wasOpenedAtLogin: false }), dock };
    const launch = createWindowlessLaunch();
    const argv = [EXE, OPENED_AT_LOGIN_ARG];
    assert.equal(launch.arm({ app, userDataDir: dir, platform: "win32", argv }), "helper");
    assert.equal(launch.bootOpensWindow(), false);
    assert.equal(dock.hidden, 0, "Windows has no Dock icon to hide");
    assert.equal(launch.windowOpens(), true, "the person's window still shows");
    const hand = createWindowlessLaunch();
    assert.equal(hand.arm({ app, userDataDir: dir, platform: "win32", argv: [EXE] }), "window");
    assert.equal(hand.bootOpensWindow(), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

async function until(ready, ms = 5_000) {
  for (const stop = Date.now() + ms; !ready() && Date.now() < stop;) await delay(20);
  return ready();
}

/** One connect, then the bridge is closed. Records the registration body. */
async function connectOnce(t, platform) {
  const home = mkdtempSync(join(tmpdir(), "win-bridge-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const connects = [];
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    if (req.url === "/api/auth/session") {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ kind: "session", identity: "perspicax" }));
      return;
    }
    if (req.url === "/api/desktop-bridge/connect") connects.push(JSON.parse(body));
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(req.url.endsWith("/poll") ? { job: null } : { ok: true }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); }));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const bridge = createDesktopBridge({
    environment: () => ({ id: "org", name: "Example", origin }),
    fetch: globalThis.fetch,
    cookieHeader: async () => "",
    home,
    attachmentsDir: path.join(home, "tmp"),
    protectedPaths: [path.join(home, "app-data")],
    activityFile: path.join(home, "app-data", "bridge-activity.jsonl"),
    WebSocketImpl: null,
    hostname: "Example",
    platform,
    retryMs: 50,
  });
  t.after(() => bridge.close());
  bridge.sync();
  assert.ok(await until(() => connects.length >= 1), `${platform} bridge registered`);
  bridge.close();
  return connects[0];
}

test("a Windows helper registers the bridge with the same capabilities as macOS", async (t) => {
  const windows = await connectOnce(t, "win32");
  const mac = await connectOnce(t, "darwin");
  assert.equal(windows.platform, "win32");
  assert.equal(mac.platform, "darwin");
  assert.deepEqual(windows.capabilities, mac.capabilities);
  assert.deepEqual(Object.keys(windows).sort(), Object.keys(mac).sort());
});
