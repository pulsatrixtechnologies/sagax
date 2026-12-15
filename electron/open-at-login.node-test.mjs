import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyLoginItem, choiceDocument, loginLaunchHidesWindow, parseChoice, quietLoginHidesFirstWindow, wasOpenedAtLogin, windowShownOnLaunch } from "./open-at-login.mjs";
import { launchMode, launchModeAtLogin } from "./local-helper.mjs";

test("an unset choice does not touch login items", () => {
  let calls = 0;
  const app = { setLoginItemSettings() { calls += 1; } };
  assert.equal(parseChoice(null), "unset");
  assert.deepEqual(applyLoginItem(app, "unset", "darwin"), { applied: false, openAtLogin: false });
  assert.equal(calls, 0);
});

test("accepting on a Mac turns the login item on, and declining turns it off", () => {
  const seen = [];
  const app = { setLoginItemSettings(value) { seen.push(value); } };
  assert.deepEqual(applyLoginItem(app, "on", "darwin"), { applied: true, openAtLogin: true });
  assert.deepEqual(applyLoginItem(app, "off", "darwin"), { applied: true, openAtLogin: false });
  assert.deepEqual(seen, [
    { openAtLogin: true },
    { openAtLogin: false },
  ]);
  assert.equal(choiceDocument("on"), JSON.stringify({ choice: "on" }));
});

test("other systems never set a login item", () => {
  let calls = 0;
  const app = { setLoginItemSettings() { calls += 1; } };
  assert.deepEqual(applyLoginItem(app, "on", "win32"), { applied: false, openAtLogin: false });
  assert.equal(calls, 0);
});

test("a Mac sign-in start stays in the menu bar and does not open the window", () => {
  const login = { platform: "darwin", choice: "on", wasOpenedAtLogin: true };
  assert.equal(loginLaunchHidesWindow(login), true);
  assert.equal(windowShownOnLaunch(login), false);
});

test("the person can still open the window after a quiet sign-in start", () => {
  assert.equal(windowShownOnLaunch({
    platform: "darwin",
    choice: "on",
    wasOpenedAtLogin: true,
    openedByPerson: true,
  }), true);
});

test("the first window stays hidden only when this Mac signed in with the choice on", () => {
  const dir = mkdtempSync(join(tmpdir(), "quiet-login-"));
  writeFileSync(join(dir, "open-at-login.json"), JSON.stringify({ choice: "on" }));
  const opened = { getLoginItemSettings: () => ({ wasOpenedAtLogin: true }) };
  const hand = { getLoginItemSettings: () => ({ wasOpenedAtLogin: false }) };
  const hidden = quietLoginHidesFirstWindow(opened, dir);
  assert.equal(hidden, process.platform === "darwin");
  assert.equal(quietLoginHidesFirstWindow(hand, dir), false);
  writeFileSync(join(dir, "open-at-login.json"), JSON.stringify({ choice: "off" }));
  assert.equal(quietLoginHidesFirstWindow(opened, dir), false);
});

test("a hand launch, an unset or off choice, and other platforms still open the window", () => {
  assert.equal(loginLaunchHidesWindow({ platform: "darwin", choice: "on", wasOpenedAtLogin: false }), false);
  assert.equal(windowShownOnLaunch({ platform: "darwin", choice: "unset", wasOpenedAtLogin: true }), true);
  assert.equal(windowShownOnLaunch({ platform: "darwin", choice: "off", wasOpenedAtLogin: true }), true);
  assert.equal(windowShownOnLaunch({ platform: "win32", choice: "on", wasOpenedAtLogin: true }), true);
  assert.equal(windowShownOnLaunch({ platform: "linux", choice: "on", wasOpenedAtLogin: true }), true);
  const quiet = { getLoginItemSettings: () => ({ wasOpenedAtLogin: true }) };
  const hand = { getLoginItemSettings: () => ({ wasOpenedAtLogin: false }) };
  const broken = { getLoginItemSettings: () => { throw new Error("login item unread"); } };
  assert.equal(wasOpenedAtLogin(quiet), true);
  assert.equal(wasOpenedAtLogin(hand), false);
  assert.equal(wasOpenedAtLogin(broken), false);
  assert.equal(wasOpenedAtLogin({}), false);
});

test("a Mac sign-in launch with the choice on gives the windowless helper (#6555); a normal launch gives the window", () => {
  const login = { platform: "darwin", choice: "on", wasOpenedAtLogin: true };
  assert.equal(launchMode(login), "helper");
  assert.equal(loginLaunchHidesWindow(login), true, "the window decision of the same launch");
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
});

// Electron keeps wasOpenedAtLogin true even after the first window closes.
// Exercise createWindow through its visibility decision without opening native UI.
test("a second window is shown after a quiet login even before link handling is ready", () => {
  const main = readFileSync(new URL("./main.mjs", import.meta.url), "utf8");
  const start = main.indexOf("function mainPageWebPreferences()");
  const end = main.indexOf("const primary = screen.getPrimaryDisplay()", start);
  assert.ok(start >= 0 && end > start);
  let reads = 0;
  const createWindow = runInNewContext(main.slice(start, end) + "return !stayHidden; } createWindow", {
    process: { platform: "darwin" },
    app: { getPath: () => "userData" },
    mainHiddenForPageLink: false,
    openWindowForLink: null,
    quietLoginHidesFirstWindow() { reads += 1; return true; },
  });
  assert.equal(createWindow(), false);
  assert.equal(createWindow(), true);
  assert.equal(reads, 1);
});
