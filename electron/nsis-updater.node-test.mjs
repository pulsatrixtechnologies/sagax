// The Windows updater reports a launch that never happened as a success, so
// the app quit and the update never started. These drive the real vendored
// NsisUpdater with a spawnLog that can fail, and check the app stays open.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import Module, { createRequire } from "node:module";
import { basename } from "node:path";
import { setImmediate as tick } from "node:timers/promises";
import test from "node:test";

import { createUpdaterCoordinator } from "./updater-coordinator.mjs";

function fixture(t, admin = false) {
  const events = [];
  const launches = [];
  const states = [];
  const electron = { autoUpdater: new EventEmitter(), shell: { openPath: async () => "Windows blocked the file" } };
  electron.autoUpdater.on("before-quit-for-update", () => events.push("release"));
  const load = Module._load;
  t.mock.method(Module, "_load", function (name, ...args) {
    return name === "electron" ? electron : load.call(this, name, ...args);
  });
  const resources = process.resourcesPath;
  process.resourcesPath = "/fixture";
  t.after(() => {
    if (resources === undefined) delete process.resourcesPath;
    else process.resourcesPath = resources;
  });
  const { NsisUpdater } = createRequire(import.meta.url)("./vendor/electron-updater.cjs");
  const updater = Object.create(NsisUpdater.prototype);
  EventEmitter.call(updater);
  updater._logger = { info() {}, warn() {}, error() {} };
  // The coordinator reads the feed again before installing; nothing newer.
  updater.checkForUpdates = async () => {};
  updater.app = { quit: () => events.push("quit") };
  updater.autoRunAppAfterInstall = true;
  updater.downloadedUpdateHelper = { file: "setup.exe", downloadedFileInfo: { isAdminRightsRequired: admin } };
  updater.spawnLog = (file, args) => new Promise((resolve, reject) => {
    launches.push({ file: basename(file), args, succeed: () => resolve(true),
      fail: (code) => reject(Object.assign(new Error(code), { code })) });
  });
  // Sagax installs only on the person's confirmed restart.
  const coordinator = createUpdaterCoordinator(updater, (state) => states.push(state), { confirmInstall: async () => true });
  return { coordinator, events, launches, states, updater, electron };
}

const install = (coordinator) => coordinator.install({ confirmed: true });

for (const code of ["EPERM", "EACCES", "UNKNOWN", "ENOENT"]) {
  test(`Windows update: a ${code} launch failure keeps the app open and lets it be tried again`, async (t) => {
    const { coordinator, events, launches, states } = fixture(t);
    install(coordinator);
    install(coordinator);
    await tick();
    assert.deepEqual(events, []);
    assert.equal(launches.length, 1);
    assert.deepEqual(launches[0].args, ["--updated", "/S", "--force-run"]);
    launches[0].fail(code);
    await tick();
    if (code === "EACCES" || code === "UNKNOWN") {
      assert.equal(launches[1].file, "elevate.exe");
      assert.deepEqual(events, []);
      launches[1].fail("EPERM");
      await tick();
    }
    // The failure reaches the page, and the app is still up.
    assert.equal(states.at(-1).status, "error");
    assert.ok(states.at(-1).message);
    assert.deepEqual(events, []);
  });
}

test("Windows update: required elevation waits for the helper to start", async (t) => {
  const { coordinator, launches, events } = fixture(t, true);
  install(coordinator);
  await tick();
  assert.equal(launches[0].file, "elevate.exe");
  assert.deepEqual(events, []);
  launches[0].succeed();
  await tick();
  await tick();
  assert.deepEqual(events, ["release", "quit"]);
});

for (const code of ["EACCES", "ENOENT"]) {
  test(`Windows update: a ${code} fallback that works quits once`, async (t) => {
    const { coordinator, launches, events, electron, updater } = fixture(t);
    electron.shell.openPath = async () => "";
    install(coordinator);
    await tick();
    launches[0].fail(code);
    await tick();
    if (code === "EACCES") {
      assert.deepEqual(launches[1].args, ["setup.exe", "--updated", "/S", "--force-run"]);
      launches[1].succeed();
    }
    await tick();
    await tick();
    // The explicit restart is not a second launch.
    updater.quitAndInstall(true, true);
    assert.deepEqual(events, ["release", "quit"]);
    assert.equal(launches.length, code === "EACCES" ? 2 : 1);
  });
}

test("Windows update: an ordinary exit does not request a second quit", async (t) => {
  const { updater, launches, events } = fixture(t);
  const started = updater.install(true, false);
  assert.deepEqual(launches[0].args, ["--updated", "/S"]);
  launches[0].succeed();
  await started;
  await tick();
  assert.deepEqual(events, []);
});

test("Windows update: missing download metadata reports failure without quitting", async (t) => {
  const { coordinator, updater, states, launches, events } = fixture(t);
  updater.downloadedUpdateHelper = null;
  install(coordinator);
  await tick();
  assert.equal(states.at(-1).status, "error");
  assert.deepEqual(launches, []);
  assert.deepEqual(events, []);
});