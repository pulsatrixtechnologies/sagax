// #6605: "Install on this computer" on Linux, the Linux lot of #6483. The
// entries are .desktop files in the person's own applications folder (no
// root); Name, Exec, Icon and StartupWMClass are checked here, and the
// wiring of main.mjs and the preload with them.
import assert from "node:assert/strict";
import { promises as fsp } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import * as launcherModule from "./app-launchers.mjs";
import * as linuxModule from "./linux-app-launchers.mjs";
import { pageLink } from "./page-link.mjs";

const APP_ID = "Rk3_x-9QpZ";
const MAIN = await fsp.readFile(new URL("./main.mjs", import.meta.url), "utf8");
const PRELOAD = await fsp.readFile(new URL("./preload.cjs", import.meta.url), "utf8");
const PNG = Buffer.from("89504e470d0a1a0a", "hex");
const DRAWN = await fsp.readFile(new URL("../build/icon.iconset/icon_512x512.png", import.meta.url));
const dataUrl = (buffer) => `data:image/png;base64,${buffer.toString("base64")}`;

/** A folder on disk: a real temp directory, so the module's own fs reads
 * and writes what the test put there. */
async function folder() {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "sagax-linux-launchers-"));
  return { dir, iconDir: path.join(dir, "icons"), applications: path.join(dir, "applications") };
}

function launchers(box, extra = {}) {
  return linuxModule.createLinuxAppLaunchers({ dir: box.applications, iconDir: box.iconDir, appIcon: () => PNG, wmClass: "the-app", ...extra });
}

const entry = (box, appId = APP_ID) => fsp.readFile(path.join(box.applications, `${linuxModule.DESKTOP_FILE_PREFIX}${appId}.desktop`), "utf8");
const field = (text, name) => new RegExp(`^${name}=(.*)$`, "m").exec(text)?.[1] ?? null;

test("the applications folder is the person's own, with XDG_DATA_HOME and the test override", async () => {
  const home = "/home/a";
  assert.equal(linuxModule.applicationsDirectory({ env: {}, home }), "/home/a/.local/share/applications");
  assert.equal(linuxModule.applicationsDirectory({ env: { XDG_DATA_HOME: "/data" }, home }), "/data/applications");
  assert.equal(linuxModule.applicationsDirectory({ env: { SAGAX_APP_LAUNCHERS_DIR: "/tmp/checked" }, home }), "/tmp/checked");
});

test("install writes Name, Exec, Icon and StartupWMClass, and nothing else of the app", async (t) => {
  const box = await folder();
  const done = await launchers(box).install({ appId: APP_ID, title: "My Notes" });
  const text = await entry(box);
  assert.equal(done.appId, APP_ID);
  assert.equal(field(text, "Type"), "Application");
  assert.equal(field(text, "Name"), "My Notes");
  // A Linux menu runs a program: the entry opens the app's link via xdg-open,
  // and the id still reads back out of that Exec line.
  assert.equal(field(text, "Exec"), `xdg-open ${pageLink(APP_ID)}`);
  assert.equal(linuxModule.desktopEntryAppId(text), APP_ID);
  assert.equal(field(text, "Icon"), path.join(box.iconDir, `${APP_ID}.png`));
  assert.equal(field(text, "StartupWMClass"), "the-app");
  assert.deepEqual(await fsp.readFile(path.join(box.iconDir, `${APP_ID}.png`)), PNG);
  t.after(() => fsp.rm(box.dir, { recursive: true, force: true }));
});

test("list reads the apps' names from their entries, and skips entries that are not an app's", async (t) => {
  const box = await folder();
  const apps = launchers(box);
  await apps.install({ appId: APP_ID, title: "My Notes" });
  await fsp.writeFile(path.join(box.applications, "other.desktop"), "[Desktop Entry]\nType=Application\nName=Other\nExec=/usr/bin/other\n");
  const listed = await apps.list();
  assert.deepEqual(listed.map(({ appId, title }) => ({ appId, title })), [{ appId: APP_ID, title: "My Notes" }]);
  t.after(() => fsp.rm(box.dir, { recursive: true, force: true }));
});

test("a rename rewrites the entry's name under the same id", async (t) => {
  const box = await folder();
  const apps = launchers(box);
  await apps.install({ appId: APP_ID, title: "My Notes" });
  await apps.install({ appId: APP_ID, title: "Notes, renamed" });
  const files = await fsp.readdir(box.applications);
  assert.deepEqual(files, [`${linuxModule.DESKTOP_FILE_PREFIX}${APP_ID}.desktop`]);
  assert.equal(field(await entry(box), "Name"), "Notes, renamed");
  t.after(() => fsp.rm(box.dir, { recursive: true, force: true }));
});

test("the entry's icon is the app's own drawn 512 PNG when the page sent one, the application's when it did not (#6603)", async (t) => {
  const box = await folder();
  t.after(() => fsp.rm(box.dir, { recursive: true, force: true }));
  await launchers(box).install({ appId: APP_ID, title: "My Notes", images: [{ size: 512, png: dataUrl(DRAWN) }] });
  assert.deepEqual(await fsp.readFile(path.join(box.iconDir, `${APP_ID}.png`)), DRAWN);
  // nothing drawn (or no 512 in it): the application's PNG stands in, as before
  await launchers(box).install({ appId: APP_ID, title: "My Notes", images: [{ size: 1024, png: dataUrl(DRAWN) }] });
  assert.deepEqual(await fsp.readFile(path.join(box.iconDir, `${APP_ID}.png`)), PNG);
});

test("uninstall removes the app's entry and its icon only", async (t) => {
  const box = await folder();
  const apps = launchers(box);
  await apps.install({ appId: APP_ID, title: "My Notes" });
  await fsp.writeFile(path.join(box.applications, "other.desktop"), "[Desktop Entry]\nType=Application\nName=Other\nExec=/usr/bin/other\n");
  assert.equal(await apps.uninstall({ appId: APP_ID }), true);
  assert.deepEqual((await fsp.readdir(box.applications)).sort(), ["other.desktop"]);
  assert.deepEqual(await fsp.readdir(box.iconDir), []);
  assert.equal(await apps.uninstall({ appId: APP_ID }), false);
  t.after(() => fsp.rm(box.dir, { recursive: true, force: true }));
});

test("an id an app cannot have is refused, and an empty title falls back", async (t) => {
  const box = await folder();
  const apps = launchers(box);
  await assert.rejects(() => apps.install({ appId: "../etc", title: "x" }), /invalid app id/);
  await assert.rejects(() => apps.install({ appId: "short", title: "x" }), /invalid app id/);
  await apps.install({ appId: APP_ID, title: "///" });
  assert.equal(field(await entry(box), "Name"), launcherModule.launcherName("///"));
  t.after(() => fsp.rm(box.dir, { recursive: true, force: true }));
});

test("main.mjs serves these entries on the installed-apps channels on Linux", () => {
  assert.match(MAIN, /import \{[^}]*createLinuxAppLaunchers[^}]*\} from "\.\/linux-app-launchers\.mjs"/);
  const line = MAIN.split("\n").find((text) => text.includes("createLinuxAppLaunchers(") && !text.startsWith("import"));
  assert.ok(line, "main.mjs builds the Linux launchers");
  assert.match(line, /process\.platform === "linux"/);
  assert.match(line, /registerAppLauncherIpc/);
  assert.match(line, /wmClass: app\.getName\(\)/);
});

test("the preload offers installedApps on Linux, the local page only", () => {
  const spread = /process\.platform === "darwin" \|\| process\.platform === "win32"[^\n]*/.exec(PRELOAD);
  assert.ok(spread, "preload.cjs names the platforms that offer installedApps");
  assert.match(spread[0], /process\.platform === "linux"/);
});