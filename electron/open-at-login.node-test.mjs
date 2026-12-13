import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import test from "node:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyLoginItem, choiceDocument, loginLaunchHidesWindow, parseChoice, quietLoginHidesFirstWindow, wasOpenedAtLogin, windowShownOnLaunch } from "./open-at-login.mjs";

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
