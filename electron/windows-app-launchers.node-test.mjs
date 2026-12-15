// #6604: the Windows wiring main.mjs runs ("Install on this computer" on
// Windows), played against the real registerAppLauncherIpc: the block is
// taken out of main.mjs's source and run in place, so a break there fails
// here. The shortcuts themselves are tested in windows-shortcuts.node-test.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

import { registerAppLauncherIpc } from "./app-launchers.mjs";
import { WINDOWS_APP_USER_MODEL_ID } from "./windows-shortcuts.mjs";
import { createWindowsAppLaunchers } from "./windows-app-launchers.mjs";
import { pageLinkFromCommandLine } from "./page-link.mjs";
import { appShortcutPath } from "./windows-shortcuts.mjs";

const EXE = "C:\\Users\\a\\AppData\\Local\\Programs\\sagax\\Sagax.exe";
const ICO = "C:\\Users\\a\\AppData\\Roaming\\Sagax\\app-icon\\icon-0.ico";
const APP_ID = "Rk3_x-9QpZ";
// the AppUserModelId pattern of windows-shortcuts.mjs (electron-builder's
// appId with a ".installed." part), as the app writes it
const USER_MODEL_ID = `${WINDOWS_APP_USER_MODEL_ID}.installed`;

/** A fake person's Programs folder and Electron's shell. */
function fakeComputer({ links = {}, removed = [], failsWrite = false } = {}) {
  const files = { ...links };
  const writes = [];
  return {
    removed,
    writes,
    shell: {
      readShortcutLink: (link) => {
        if (!files[link]) throw Object.assign(new Error("gone"), { code: "ENOENT" });
        return files[link];
      },
      writeShortcutLink: (link, op, details) => {
        writes.push({ link, op, details });
        if (failsWrite) return false;
        files[link] = { ...details };
        return true;
      },
    },
    fsImpl: {
      readdirSync: (folder) => Object.keys(files).filter((link) => link.toLowerCase().startsWith(`${folder.toLowerCase()}\\`) && !removed.includes(link)).map((link) => link.slice(folder.length + 1)),
      rmSync: (file, { force } = {}) => {
        if (!(file in files) && !force) throw Object.assign(new Error("gone"), { code: "ENOENT" });
        removed.push(file);
        delete files[file];
      },
    },
    deps: { shell: null, fsImpl: null, fsImplSync: null, appData: "C:\\Users\\a\\AppData\\Roaming", exePath: EXE, iconPath: ICO },
  };
}

/** main.mjs's own win32 line, run with the fakes in place: the real
 * registerWindowsAppLauncherIpc and the real launchers, which is the wiring
 * the review's defects 1 to 3 broke. */
function runMainBlock(computer) {
  const source = readFileSync(new URL("./main.mjs", import.meta.url), "utf8");
  const from = source.indexOf('if (process.platform === "win32") registerWindowsAppLauncherIpc');
  assert.ok(from >= 0, "main.mjs never wires the Windows installed-apps block");
  const line = source.indexOf("\n", from);
  assert.ok(line > from);
  const statement = source.slice(from, line);
  const handlers = new Map();
  const sandbox = {
    process: { platform: "win32", execPath: EXE },
    app: { getPath: (name) => (name === "appData" ? computer.deps.appData : null) },
    shell: computer.shell,
    savedAppIcon: () => ({ ico: ICO }),
    registerWindowsAppLauncherIpc: ({ ipcMain, guard, showMain = () => {}, launchers }) => registerAppLauncherIpc({ ipcMain, guard, showMain, launchers }),
    createWindowsAppLaunchers: (deps) => createWindowsAppLaunchers({ ...deps, fsImpl: computer.fsImpl, fsImplSync: computer.fsImpl }),
    localOnly: (channel, handler) => handler,
    revealForLink: () => {},
    ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) },
    // the statement runs outside the vm: an Error thrown there is not this
    // realm's Error
    Error,
  };
  vm.runInNewContext(statement, sandbox, { filename: "main.mjs (windows installed-apps fixture)" });
  return {
    list: () => handlers.get("installed-apps:list")({}, {}),
    install: (raw) => handlers.get("installed-apps:install")({}, raw),
    uninstall: (raw) => handlers.get("installed-apps:uninstall")({}, raw),
  };
}

const LINK = (extra = {}) => ({ target: EXE, args: `sagax://page/${APP_ID}`, appUserModelId: `${USER_MODEL_ID}.Rk3-x-9QpZ`, ...extra });

test("main.mjs's Windows block answers list, install and uninstall through the real IPC registration (#6604)", async () => {
  const own = "C:\\Users\\a\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Sales report.lnk";
  const other = "C:\\Users\\a\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Inventory.lnk";
  const install = "C:\\Users\\a\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Reports.lnk";
  const computer = fakeComputer({ links: { [own]: LINK(), [other]: LINK({ args: "sagax://page/OtherApp42", appUserModelId: `${USER_MODEL_ID}.OtherApp42` }), [install]: LINK({ args: "sagax://page/Rk3_x-9QpZ" }) } });
  const ipc = runMainBlock(computer);

  // every handler returns a promise: registerAppLauncherIpc calls .then on it
  assert.deepEqual((await ipc.list()).sort((a, b) => a.title.localeCompare(b.title)), [
    { appId: "OtherApp42", title: "Inventory" },
    { appId: "Rk3_x-9QpZ", title: "Reports" },
    { appId: "Rk3_x-9QpZ", title: "Sales report" },
  ]);
  // reinstalling an app keeps its own shortcut under its name
  assert.deepEqual(await ipc.install({ appId: APP_ID, title: "Sales report" }), { appId: APP_ID, title: "Sales report" });
  assert.deepEqual(await ipc.uninstall({ appId: APP_ID }), true);
  assert.deepEqual(computer.removed, [own, install]);
  // a bad app id is a refused answer, not a thrown one reaching the page raw
  assert.deepEqual(await ipc.uninstall({ appId: "" }), false);
  assert.match((await ipc.install({ appId: "bad id" })).error ?? "", /invalid app id/);
});

test("install refuses a name another program took, and a failed write is not a success", async () => {
  const taken = "C:\\Users\\a\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Sales report.lnk";
  const suffixed = "C:\\Users\\a\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Sales report (Rk3_x-).lnk";
  const foreign = { target: "C:\\Other\\other.exe", appUserModelId: "com.other.app" };
  let computer = fakeComputer({ links: { [taken]: foreign } });
  assert.deepEqual(await runMainBlock(computer).install({ appId: APP_ID, title: "Sales report" }), { appId: APP_ID, title: "Sales report (Rk3_x-)" });
  assert.deepEqual(computer.writes.map((write) => write.link), [suffixed]);
  computer = fakeComputer({ links: { [taken]: foreign, [suffixed]: foreign } });
  assert.match((await runMainBlock(computer).install({ appId: APP_ID, title: "Sales report" })).error ?? "", /name is taken/);
  computer = fakeComputer({ failsWrite: true });
  assert.match((await runMainBlock(computer).install({ appId: APP_ID, title: "Sales report" })).error ?? "", /not written/);
});

test("uninstall deletes the shortcut file: Electron has no removal, \"replace\" only overwrites", async () => {
  const own = appShortcutPath({ appData: "C:\\Users\\a\\AppData\\Roaming", title: "Sales report" });
  const computer = fakeComputer({ links: { [own]: LINK() } });
  const launchers = createWindowsAppLaunchers({ ...computer.deps, shell: computer.shell, fsImpl: computer.fsImpl, fsImplSync: computer.fsImpl });
  assert.equal(await launchers.uninstall({ appId: APP_ID }), true);
  // the file goes: no writeShortcutLink "replace" call, which would keep the
  // .lnk on disk with whatever it wrote over
  assert.deepEqual(computer.removed, [own]);
  assert.deepEqual(computer.writes, []);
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