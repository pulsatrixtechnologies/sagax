import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

import { WINDOWS_APP_USER_MODEL_ID, appShortcutsOf, isInstalledAppShortcut, shortcutFolders, updateShortcutIcons, writeAppShortcut } from "./windows-shortcuts.mjs";
import { pageLinkFromCommandLine } from "./page-link.mjs";

const EXE = "C:\\Users\\a\\AppData\\Local\\Programs\\openmausbot\\Sagax.exe";
const ICO = "C:\\Users\\a\\AppData\\Roaming\\Sagax\\app-icon\\icon-0.ico";
const APP_ID = "Rk3_x-9QpZ";

function fake(links) {
  const writes = [];
  return {
    writes,
    fsImpl: {
      readdirSync: (folder) => {
        const names = Object.keys(links).filter((link) => link.startsWith(`${folder}\\`)).map((link) => link.slice(folder.length + 1));
        if (!names.length && !folder.includes("Start Menu")) throw new Error("ENOENT");
        return names;
      },
    },
    shell: {
      readShortcutLink: (link) => {
        if (!links[link]) throw new Error("gone");
        return links[link];
      },
      writeShortcutLink: (link, op, details) => {
        writes.push({ link, op, details });
        return true;
      },
    },
  };
}

test("the AppUserModelId is the installer's appId", () => {
  assert.equal(WINDOWS_APP_USER_MODEL_ID, "com.openmausbot.app");
});

test("looks in the desktop, Start menu and taskbar pin folders", () => {
  const folders = shortcutFolders({ appData: "C:\\Users\\a\\AppData\\Roaming", desktop: "C:\\Users\\a\\Desktop" });
  assert.equal(folders.length, 3);
  assert.ok(folders[1].endsWith("Start Menu\\Programs"));
  assert.ok(folders[2].endsWith("User Pinned\\TaskBar"));
});

test("points our shortcuts at the chosen icon, and leaves other programs alone", () => {
  const links = {
    "C:\\Desk\\Pulsatrix Sagax.lnk": { target: EXE.toLowerCase(), icon: EXE, iconIndex: 0 },
    "C:\\Desk\\Other.lnk": { target: "C:\\Other\\other.exe", icon: "C:\\Other\\other.exe", iconIndex: 0 },
    "C:\\Desk\\notes.txt": { target: EXE },
  };
  const { shell, fsImpl, writes } = fake(links);
  const changed = updateShortcutIcons({ shell, fsImpl, folders: ["C:\\Desk", "C:\\Missing"], exePath: EXE, iconPath: ICO });
  assert.deepEqual(changed, ["C:\\Desk\\Pulsatrix Sagax.lnk"]);
  assert.deepEqual(writes, [{ link: "C:\\Desk\\Pulsatrix Sagax.lnk", op: "update", details: { icon: ICO, iconIndex: 0 } }]);
});

test("restores the executable's icon on reset, and writes nothing when already right", () => {
  const links = { "C:\\Desk\\Sagax.lnk": { target: EXE, icon: ICO, iconIndex: 0 } };
  const first = fake(links);
  updateShortcutIcons({ ...first, folders: ["C:\\Desk"], exePath: EXE, iconPath: null });
  assert.deepEqual(first.writes[0].details, { icon: EXE, iconIndex: 0 });
  const again = fake({ "C:\\Desk\\Sagax.lnk": { target: EXE, icon: EXE, iconIndex: 0 } });
  assert.deepEqual(updateShortcutIcons({ ...again, folders: ["C:\\Desk"], exePath: EXE, iconPath: null }), []);
  assert.equal(again.writes.length, 0);
});

test("a shortcut that cannot be written is skipped, not fatal", () => {
  const { fsImpl } = fake({ "C:\\Desk\\Sagax.lnk": { target: EXE } });
  const shell = { readShortcutLink: () => ({ target: EXE, icon: EXE }), writeShortcutLink: () => { throw new Error("EPERM"); } };
  assert.deepEqual(updateShortcutIcons({ shell, fsImpl, folders: ["C:\\Desk"], exePath: EXE, iconPath: ICO }), []);
});

// #6604: apps installed on this computer on Windows write a Start menu
// shortcut for the person, and the appearance icon refresh leaves it alone.
test("an installed app's shortcut carries the app's link as its argument, its own AppUserModelId, and the icon", () => {
  const writes = [];
  const shell = { writeShortcutLink: (link, op, details) => { writes.push({ link, op, details }); return true; } };
  const link = writeAppShortcut({ shell, appData: "C:\\Users\\a\\AppData\\Roaming", exePath: EXE, appId: APP_ID, title: "Sales report" });
  assert.equal(link, "C:\\Users\\a\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Sales report.lnk");
  assert.deepEqual(writes, [{
    link,
    op: "create",
    details: {
      target: EXE,
      args: `sagax://page/${APP_ID}`,
      appUserModelId: "com.openmausbot.app.installed.Rk3-x-9QpZ",
      icon: EXE,
      iconIndex: 0,
    },
  }]);
  assert.notEqual("com.openmausbot.app.installed.Rk3-x-9QpZ", WINDOWS_APP_USER_MODEL_ID);
  assert.equal(isInstalledAppShortcut({ appUserModelId: "com.openmausbot.app.installed.Rk3-x-9QpZ" }), true);
  assert.equal(isInstalledAppShortcut({ appUserModelId: WINDOWS_APP_USER_MODEL_ID }), false);
});

test("an installed app's shortcut shows the person's chosen icon when there is one", () => {
  const writes = [];
  const shell = { writeShortcutLink: (link, op, details) => { writes.push(details); return true; } };
  writeAppShortcut({ shell, appData: "C:\\Roaming", exePath: EXE, appId: APP_ID, title: "Sales report", iconPath: ICO });
  assert.equal(writes[0].icon, ICO);
});

test("uninstalling an installed app removes its shortcut and nothing else", () => {
  const links = {
    "C:\\Users\\a\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Sales report.lnk": { target: EXE, args: `sagax://page/${APP_ID}`, appUserModelId: "com.openmausbot.app.installed.Rk3-x-9QpZ" },
    "C:\\Users\\a\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Inventory.lnk": { target: EXE, args: "sagax://page/OtherApp42", appUserModelId: "com.openmausbot.app.installed.OtherApp42" },
    "C:\\Users\\a\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Sagax.lnk": { target: EXE, appUserModelId: WINDOWS_APP_USER_MODEL_ID },
  };
  const base = fake(links);
  assert.deepEqual(appShortcutsOf({ ...base, appData: "C:\\Users\\a\\AppData\\Roaming", exePath: EXE }).map((entry) => entry.appId), [APP_ID, "OtherApp42"]);
  assert.deepEqual(appShortcutsOf({ ...base, appData: "C:\\Users\\a\\AppData\\Roaming", exePath: EXE, appId: APP_ID }).map((entry) => entry.name), ["Sales report.lnk"]);
  const { shell, writes } = base;
  const removed = writeAppShortcut({ shell, appData: "C:\\Users\\a\\AppData\\Roaming", exePath: EXE, appId: APP_ID, title: "Sales report", remove: true });
  assert.equal(removed, "C:\\Users\\a\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Sales report.lnk");
  assert.deepEqual(writes, [{ link: removed, op: "replace", details: {} }]);
  // another app's shortcut with the name, and the install's own: not removed
  const foreign = fake({ ...links, "C:\\Users\\a\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Other.lnk": { target: "C:\\Other\\other.exe", appUserModelId: "com.other.app" } });
  assert.equal(writeAppShortcut({ ...foreign, appData: "C:\\Users\\a\\AppData\\Roaming", exePath: EXE, appId: "ZZOther99", title: "Other", remove: true }), null);
  assert.deepEqual(foreign.writes, []);
});

test("the main application's icon refresh leaves an installed app's shortcut alone", () => {
  const links = {
    "C:\\Users\\a\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Sales report.lnk": { target: EXE, args: `sagax://page/${APP_ID}`, appUserModelId: "com.openmausbot.app.installed.Rk3-x-9QpZ", icon: ICO, iconIndex: 0 },
    "C:\\Users\\a\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Sagax.lnk": { target: EXE, appUserModelId: WINDOWS_APP_USER_MODEL_ID, icon: EXE, iconIndex: 0 },
  };
  const base = fake(links);
  const changed = updateShortcutIcons({ ...base, folders: ["C:\\Users\\a\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs"], exePath: EXE, iconPath: "C:\\other.ico" });
  assert.deepEqual(changed, ["C:\\Users\\a\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Sagax.lnk"]);
  assert.deepEqual(base.writes.map((write) => write.link), ["C:\\Users\\a\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Sagax.lnk"]);
});

test("the second-instance handler opens an installed app's link given as argument (#6604)", () => {
  const source = readFileSync(new URL("./main.mjs", import.meta.url), "utf8");
  const from = source.indexOf('app.on("second-instance", (_event, commandLine) => {');
  assert.ok(from >= 0);
  const end = source.indexOf("\n});", from);
  assert.ok(end > from);
  const section = source.slice(from, end + 4);
  const delivered = [];
  const handlers = {
    app: {
      on: (channel, handler) => {
        assert.equal(channel, "second-instance");
        handlers.fired = handler;
      },
    },
    pageLinkFromCommandLine: (argv) => pageLinkFromCommandLine(argv),
    queuePageLink: (link) => { delivered.push(link); return Boolean(link); },
    isAppLink: (arg) => String(arg).startsWith("sagax://"),
    takeAuthReturnLink: () => null,
    takeOrganizationDeepLink: () => null,
    ORGANIZATION_DEEP_LINK: "sagax://org",
    packageUrlFromCommandLine: () => null,
    chatLinkInArgv: () => null,
    revealForLink: () => delivered.push("reveal"),
    deliverPackageInstall: () => {},
    deliverChatLink: () => {},
    queueOrganizationEntry: () => {},
    queuePackageInstall: () => false,
    queueChatLink: () => false,
    pendingPackageInstallUrl: null,
    pendingChatLink: null,
  };
  // main.mjs's own handler, played here with the page's queue in place of
  // the running application.
  vm.runInNewContext(section, handlers);
  handlers.fired({}, ["C:\\exe\\Sagax.exe", `sagax://page/${APP_ID}`]);
  assert.deepEqual(delivered, [`sagax://page/${APP_ID}`]);
});
