// #6601: "Install on this computer" writes a launcher named after the app
// that only opens the app's own link; "Uninstall" removes that launcher and
// nothing else. The last test builds a real launcher with the system's own
// tools (macOS only), in a temporary folder: never in Applications.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { buildIcns } from "./app-icon.mjs";
import { APP_ID_KEY, appLauncherDirectory, createAppLaunchers, launcherAppId, launcherBundleId, launcherName, registerAppLauncherIpc } from "./app-launchers.mjs";

const APP_ID = "Rk3_x-9QpZ";
/** This application's own icon, 1024 px. */
const ICON = [{ size: 1024, png: readFileSync(new URL("./resources/app-icon.png", import.meta.url)) }];
const dataUrl = (buffer) => `data:image/png;base64,${buffer.toString("base64")}`;
const PLIST = (extra = "") => `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">\n<dict>\n\t<key>CFBundleExecutable</key>\n\t<string>applet</string>${extra}\n</dict>\n</plist>\n`;

/** The system tools, played: osacompile writes a bundle, plutil -replace
 * adds the key, sips and codesign do nothing. Every call is kept. */
function fakeTools() {
  const calls = [];
  const run = async (file, args) => {
    calls.push([path.basename(file), ...args]);
    const tool = path.basename(file);
    if (tool === "osacompile") {
      const bundle = args[1];
      mkdirSync(path.join(bundle, "Contents", "Resources"), { recursive: true });
      writeFileSync(path.join(bundle, "Contents", "Info.plist"), PLIST());
      writeFileSync(path.join(bundle, "Contents", "Resources", "Assets.car"), "");
    }
    if (tool === "plutil" && args[0] === "-replace" && args[1] === APP_ID_KEY) {
      const plist = args[4];
      writeFileSync(plist, PLIST(`\n\t<key>${APP_ID_KEY}</key>\n\t<string>${args[3]}</string>`));
    }
    return "";
  };
  return { calls, run };
}

const folder = () => mkdtempSync(path.join(tmpdir(), "omb-app-launchers-"));

test("names a launcher after the app, safely", () => {
  assert.equal(launcherName("Sales report"), "Sales report");
  assert.equal(launcherName("  Q1/Q2: plan \n"), "Q1 Q2 plan");
  assert.equal(launcherName("../.hidden"), "hidden");
  assert.equal(launcherName(".."), "App");
  assert.equal(launcherName(""), "App");
  assert.equal(launcherName("x".repeat(90)).length, 60);
  assert.equal(launcherBundleId(APP_ID), "com.openmausbot.app.installed.Rk3-x-9QpZ");
  assert.equal(launcherAppId(PLIST(`<key>${APP_ID_KEY}</key><string>${APP_ID}</string>`)), APP_ID);
  assert.equal(launcherAppId(PLIST()), null);
});

test("writes launchers in the account's Applications folder, or the folder a check names", () => {
  assert.equal(appLauncherDirectory({ env: {}, home: "/Users/someone" }), path.join("/Users/someone", "Applications"));
  assert.equal(appLauncherDirectory({ env: { SAGAX_APP_LAUNCHERS_DIR: "/tmp/checks" }, home: "/Users/someone" }), path.resolve("/tmp/checks"));
});

test("installs a launcher that only opens the app's own link, marked as ours, signed ad hoc", async () => {
  const dir = folder();
  try {
    const tools = fakeTools();
    const launchers = createAppLaunchers({ dir, run: tools.run, iconPngs: () => ICON });
    const installed = await launchers.install({ appId: APP_ID, title: "Sales report" });
    assert.deepEqual({ appId: installed.appId, title: installed.title }, { appId: APP_ID, title: "Sales report" });
    const bundle = path.join(dir, "Sales report.app");
    assert.deepEqual(tools.calls.map((call) => call[0]), ["osacompile", "plutil", "plutil", "plutil", "plutil", "codesign"]);
    // the launcher's one line: the app's link, nothing else (no token, no path)
    assert.deepEqual(tools.calls[0], ["osacompile", "-o", bundle, "-e", `open location "sagax://page/${APP_ID}"`]);
    assert.deepEqual(tools.calls.slice(1, 4).map((call) => call.slice(1, 5)), [
      ["-replace", APP_ID_KEY, "-string", APP_ID],
      ["-replace", "CFBundleIdentifier", "-string", "com.openmausbot.app.installed.Rk3-x-9QpZ"],
      ["-replace", "LSUIElement", "-bool", "YES"],
    ]);
    assert.deepEqual(tools.calls.at(-1), ["codesign", "--force", "--sign", "-", bundle]);
    // this application's icon replaces the script's: the asset catalog goes
    assert.equal(existsSync(path.join(bundle, "Contents", "Resources", "Assets.car")), false);
    assert.deepEqual(tools.calls.at(-2).slice(1, 3), ["-remove", "CFBundleIconName"]);
    const icns = readFileSync(path.join(bundle, "Contents", "Resources", "applet.icns"));
    assert.equal(icns.toString("latin1", 0, 4), "icns");
    assert.equal(icns.readUInt32BE(4), icns.length);
    assert.equal(icns.toString("latin1", 8, 12), "ic10");
    assert.deepEqual(await launchers.list(), [{ appId: APP_ID, title: "Sales report", path: bundle }]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("installing again replaces the app's launcher under its new name; another program keeps its name", async () => {
  const dir = folder();
  try {
    const tools = fakeTools();
    const launchers = createAppLaunchers({ dir, run: tools.run });
    await launchers.install({ appId: APP_ID, title: "Old name" });
    // a program of the person with the same name as the app's new name
    mkdirSync(path.join(dir, "Notes.app", "Contents"), { recursive: true });
    writeFileSync(path.join(dir, "Notes.app", "Contents", "Info.plist"), PLIST());
    await launchers.install({ appId: APP_ID, title: "Notes" });
    assert.deepEqual(readdirSync(dir).sort(), ["Notes (Rk3_x-).app", "Notes.app"]);
    assert.deepEqual((await launchers.list()).map((entry) => entry.title), ["Notes (Rk3_x-)"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("uninstalling removes the app's launcher and nothing else", async () => {
  const dir = folder();
  try {
    const tools = fakeTools();
    const launchers = createAppLaunchers({ dir, run: tools.run });
    await launchers.install({ appId: APP_ID, title: "Sales report" });
    await launchers.install({ appId: "OtherApp42", title: "Inventory" });
    mkdirSync(path.join(dir, "Calendar.app", "Contents"), { recursive: true });
    writeFileSync(path.join(dir, "Calendar.app", "Contents", "Info.plist"), PLIST());
    assert.equal(await launchers.uninstall({ appId: APP_ID }), true);
    assert.equal(await launchers.uninstall({ appId: APP_ID }), false);
    assert.equal(await launchers.uninstall({ appId: "../x" }), false);
    assert.deepEqual(readdirSync(dir).sort(), ["Calendar.app", "Inventory.app"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("refuses a bad app id, and leaves no half launcher when a tool fails", async () => {
  const dir = folder();
  try {
    const tools = fakeTools();
    const failing = async (file, args) => {
      if (path.basename(file) === "codesign") throw new Error("codesign failed");
      return tools.run(file, args);
    };
    const launchers = createAppLaunchers({ dir, run: failing });
    await assert.rejects(launchers.install({ appId: "bad id", title: "X" }), /invalid app id/);
    await assert.rejects(launchers.install({ appId: APP_ID, title: "Sales report" }), /codesign failed/);
    assert.deepEqual(readdirSync(dir), []);
    assert.deepEqual(await createAppLaunchers({ dir: path.join(dir, "missing") }).list(), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("macOS: the real launcher opens the app's link, is marked, kept out of the Dock and signed", { skip: process.platform !== "darwin" }, async () => {
  const dir = folder();
  try {
    const launchers = createAppLaunchers({ dir, iconPngs: () => ICON });
    const installed = await launchers.install({ appId: APP_ID, title: "Sales report" });
    const plist = path.join(installed.path, "Contents", "Info.plist");
    const read = (key) => execFileSync("/usr/bin/plutil", ["-extract", key, "raw", "-o", "-", plist], { encoding: "utf8" }).trim();
    assert.equal(read(APP_ID_KEY), APP_ID);
    assert.equal(read("LSUIElement"), "true");
    assert.equal(read("CFBundleIdentifier"), "com.openmausbot.app.installed.Rk3-x-9QpZ");
    const script = execFileSync("/usr/bin/osadecompile", [path.join(installed.path, "Contents", "Resources", "Scripts", "main.scpt")], { encoding: "utf8" }).trim();
    assert.equal(script, `open location "sagax://page/${APP_ID}"`);
    execFileSync("/usr/bin/codesign", ["--verify", "--strict", installed.path]);
    // this application's icon: the .icns written here, no asset catalog
    assert.doesNotMatch(readFileSync(plist, "utf8"), /CFBundleIconName/);
    assert.equal(existsSync(path.join(installed.path, "Contents", "Resources", "Assets.car")), false);
    assert.equal(execFileSync("/usr/bin/file", ["-b", path.join(installed.path, "Contents", "Resources", "applet.icns")], { encoding: "utf8" }).trim().startsWith("Mac OS X icon"), true);
    assert.deepEqual((await launchers.list()).map((entry) => entry.appId), [APP_ID]);
    assert.equal(await launchers.uninstall({ appId: APP_ID }), true);
    assert.deepEqual(readdirSync(dir), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the sign-in screen can bring the main window forward, through the same guard (#6602)", async () => {
  const handlers = new Map();
  const guarded = [];
  let shown = 0;
  registerAppLauncherIpc({
    ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) },
    guard: (channel, handler) => { guarded.push(channel); return handler; },
    launchers: { list: async () => [], install: async () => ({}), uninstall: async () => true },
    showMain: () => { shown += 1; },
  });
  assert.deepEqual([...handlers.keys()], guarded);
  assert.equal(await handlers.get("installed-apps:show-main")({}), true);
  assert.equal(shown, 1);
});

test("the launcher carries the app's own drawn icon when the page sent one, this application's when it did not (#6603)", async () => {
  const dir = folder();
  try {
    // no application icon at all: only the drawn one can be written
    const images = [{ size: 1024, png: dataUrl(ICON[0].png) }];
    const launchers = createAppLaunchers({ dir, run: fakeTools().run, iconPngs: () => [] });
    await launchers.install({ appId: APP_ID, title: "Sales report", images });
    const icns = path.join(dir, "Sales report.app", "Contents", "Resources", "applet.icns");
    assert.deepEqual(readFileSync(icns), buildIcns([{ size: 1024, png: ICON[0].png }]));
    // nothing drawn and no application icon: the script's own stays, no icns
    const plain = folder();
    try {
      await createAppLaunchers({ dir: plain, run: fakeTools().run, iconPngs: () => [] }).install({ appId: APP_ID, title: "Sales report" });
      assert.equal(existsSync(path.join(plain, "Sales report.app", "Contents", "Resources", "applet.icns")), false);
    } finally { rmSync(plain, { recursive: true, force: true }); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
