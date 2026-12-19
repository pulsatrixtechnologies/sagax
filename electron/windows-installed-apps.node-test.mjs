// #6604: "Install on this computer" on Windows, played through main.mjs's
// own block and the real registerAppLauncherIpc (electron/app-launchers.mjs).
// The block runs in place over a fake Programs folder and a fake Electron
// shell, with only the names main.mjs imports or declares itself: a name the
// block calls but main.mjs never imports, a launcher that does not return a
// promise, a shortcut overwritten instead of deleted, or a .lnk of someone
// else's written over fails here. The shortcut's own options and the
// Appearance icon refresh are tested in windows-shortcuts.node-test.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

// Whole modules, not named imports: a name a module lacks fails its own
// test, not the whole file.
import * as launcherModule from "./app-launchers.mjs";
import { pageLinkFromCommandLine } from "./page-link.mjs";
import * as shortcutModule from "./windows-shortcuts.mjs";

const MAIN = readFileSync(new URL("./main.mjs", import.meta.url), "utf8");
const { WINDOWS_APP_USER_MODEL_ID } = shortcutModule;
const EXE = "C:\\Users\\a\\AppData\\Local\\Programs\\sagax\\Sagax.exe";
const APP_DATA = "C:\\Users\\a\\AppData\\Roaming";
const USER_DATA = `${APP_DATA}\\Sagax`;
const PROGRAMS = `${APP_DATA}\\Microsoft\\Windows\\Start Menu\\Programs`;
const APPEARANCE_ICO = `${USER_DATA}\\app-icon\\icon-0.ico`;
const APP_ID = "Rk3_x-9QpZ";
const lnk = (name) => `${PROGRAMS}\\${name}.lnk`;
const ours = (appId = APP_ID) => ({ target: EXE, args: `sagax://page/${appId}`, appUserModelId: `${WINDOWS_APP_USER_MODEL_ID}.installed.${appId.replace(/_/g, "-")}` });
const MAIN_SHORTCUT = { target: EXE, appUserModelId: WINDOWS_APP_USER_MODEL_ID };
const FOREIGN = { target: "C:\\Other\\other.exe", appUserModelId: "com.other.app" };
const key = (file) => path.win32.normalize(String(file)).toLowerCase();

/** A fake computer: `files` maps a path to a shortcut's details, or to true
 * for a plain file; Electron's shell and node:fs read and write them. */
function fakeComputer({ files = {}, writeFails = false } = {}) {
  const disk = new Map(Object.entries(files));
  const blobs = new Map();
  const writes = [];
  const removed = [];
  const find = (file) => [...disk.keys()].find((name) => key(name) === key(file));
  const gone = () => Object.assign(new Error("ENOENT"), { code: "ENOENT" });
  const shell = {
    readShortcutLink(file) {
      const found = find(file);
      if (!found || disk.get(found) === true) throw new Error("Failed to read shortcut link");
      return { ...disk.get(found) };
    },
    writeShortcutLink(file, operation, details) {
      writes.push({ file, operation, details });
      if (writeFails) return false;
      // "create" and "replace" both write the file: the .lnk stays on disk
      disk.set(find(file) ?? file, { ...details });
      return true;
    },
  };
  const fsImpl = {
    readdirSync: (folder) => [...disk.keys()].filter((name) => key(path.win32.dirname(name)) === key(folder)).map((name) => path.win32.basename(name)),
    existsSync: (file) => Boolean(find(file)),
    mkdirSync: () => {},
    copyFileSync(from, to) {
      if (!find(from)) throw gone();
      disk.set(to, true);
    },
    writeFileSync(to, data) {
      disk.set(find(to) ?? to, true);
      blobs.set(key(to), Buffer.from(data));
    },
    rmSync(file, { force = false } = {}) {
      const found = find(file);
      if (!found) {
        if (force) return;
        throw gone();
      }
      disk.delete(found);
      removed.push(found);
    },
  };
  return { disk, blobs, writes, removed, shell, fsImpl, has: (file) => Boolean(find(file)) };
}

/** Every name main.mjs imports. */
function importedNames(source) {
  const names = new Set();
  for (const [, clause] of source.matchAll(/^import\s+([^;]+?)\s+from\s+["'][^"']+["']/gm)) {
    const braces = clause.match(/\{([^}]*)\}/);
    for (const part of braces ? braces[1].split(",") : []) names.add(part.trim().split(/\s+as\s+/).pop());
    for (const part of clause.replace(/\{[^}]*\}/, "").split(",")) names.add(part.trim().replace(/^\*\s+as\s+/, ""));
  }
  names.delete("");
  return names;
}

/** main.mjs's installed-apps block, run as on Windows: the real modules under
 * the names main.mjs imports (windows-shortcuts.mjs's functions over the fake
 * computer's files), fakes for Electron and for main.mjs's own helpers, and
 * nothing else. Returns the channels registerAppLauncherIpc registered. */
function runMainBlock(computer, { appearanceIco = APPEARANCE_ICO } = {}) {
  const from = MAIN.indexOf("// Install an app on this computer");
  const to = MAIN.indexOf('ipcMain.handle("app-icon:reset"', from);
  assert.ok(from >= 0 && to > from, "main.mjs has no installed-apps block");
  const handlers = new Map();
  const withFakeFiles = (fn) => (options, ...rest) => fn(options && typeof options === "object" ? { fsImpl: computer.fsImpl, ...options } : options, ...rest);
  const offered = {
    ...launcherModule,
    ...Object.fromEntries(Object.entries(shortcutModule).map(([name, value]) => [name, typeof value === "function" ? withFakeFiles(value) : value])),
    ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) },
    shell: computer.shell,
    app: { getPath: (name) => ({ appData: APP_DATA, userData: USER_DATA })[name] },
    path: path.win32,
    fs: computer.fsImpl,
  };
  const sandbox = { process: { platform: "win32", execPath: EXE } };
  for (const name of importedNames(MAIN)) if (name in offered) sandbox[name] = offered[name];
  const own = { localOnly: (_channel, handler) => handler, revealForLink: () => {}, savedAppIcon: () => (appearanceIco ? { ico: appearanceIco } : null) };
  for (const [name, value] of Object.entries(own)) {
    assert.match(MAIN, new RegExp(`\\b(?:function|const|let)\\s+(?:\\{[^}]*\\b)?${name}\\b`), `${name} is not main.mjs's own`);
    sandbox[name] = value;
  }
  vm.runInNewContext(MAIN.slice(from, to), sandbox, { filename: "main.mjs (installed apps on Windows)" });
  const call = (channel) => (raw) => handlers.get(channel)({}, raw);
  return { list: call("installed-apps:list"), install: call("installed-apps:install"), uninstall: call("installed-apps:uninstall") };
}

/** The answer, or what was thrown before there was one. */
async function settled(run) {
  try {
    return await run();
  } catch (error) {
    return { thrown: String(error?.message ?? error) };
  }
}

const byTitle = (apps) => [...apps].sort((a, b) => a.title.localeCompare(b.title));

test("list, install and uninstall each answer through registerAppLauncherIpc: the launchers return promises (#6604)", async () => {
  const computer = fakeComputer({ files: { [lnk("Sales report")]: ours(), [lnk("Inventory")]: ours("OtherApp42"), [lnk("Pulsatrix Sagax")]: MAIN_SHORTCUT, [lnk("Other")]: FOREIGN } });
  const ipc = runMainBlock(computer);
  // registerAppLauncherIpc calls .then on what each launcher returns
  assert.deepEqual(byTitle(await ipc.list()), [{ appId: "OtherApp42", title: "Inventory" }, { appId: APP_ID, title: "Sales report" }]);
  assert.deepEqual(await ipc.install({ appId: APP_ID, title: "Sales report" }), { appId: APP_ID, title: "Sales report" });
  assert.equal(await ipc.uninstall({ appId: APP_ID }), true);
  assert.equal(await ipc.uninstall({ appId: APP_ID }), false);
  // a bad app id is an answer the page reads, not a throw
  assert.match((await ipc.install({ appId: "bad id", title: "x" })).error ?? "", /invalid app id/);
  assert.equal(await ipc.uninstall({ appId: "" }), false);
});

test("install names the shortcut after the app: every name main.mjs's block calls is imported (launcherName)", async () => {
  const computer = fakeComputer();
  const answer = await settled(() => runMainBlock(computer).install({ appId: APP_ID, title: "Sales report" }));
  assert.equal(answer.thrown, undefined, `install threw: ${answer.thrown}`);
  assert.deepEqual(computer.writes.map(({ file, operation, details }) => [file, operation, details.args]), [[lnk("Sales report"), "create", `sagax://page/${APP_ID}`]]);
  assert.deepEqual(answer, { appId: APP_ID, title: "Sales report" });
});

test("uninstall deletes the app's .lnk and writes nothing: Electron has no removal, \"replace\" only overwrites", async () => {
  const computer = fakeComputer({ files: { [lnk("Sales report")]: ours(), [lnk("Inventory")]: ours("OtherApp42"), [lnk("Pulsatrix Sagax")]: MAIN_SHORTCUT } });
  const answer = await settled(() => runMainBlock(computer).uninstall({ appId: APP_ID }));
  // a writeShortcutLink call (the "replace" with no target) leaves the
  // shortcut on disk: the file itself goes
  assert.deepEqual(computer.writes, []);
  assert.deepEqual(computer.removed, [lnk("Sales report")]);
  assert.ok(computer.has(lnk("Inventory")) && computer.has(lnk("Pulsatrix Sagax")), "another shortcut was removed");
  assert.equal(answer, true);
});

test("install never writes over a .lnk that is not the app's own: the application's, another installed app's, another program's", async () => {
  const computer = fakeComputer({ files: { [lnk("Pulsatrix Sagax")]: MAIN_SHORTCUT, [lnk("Inventory")]: ours("OtherApp42"), [lnk("Reports")]: FOREIGN, [lnk("Reports (Rk3_x-)")]: FOREIGN } });
  const ipc = runMainBlock(computer);
  const answers = [];
  for (const title of ["Pulsatrix Sagax", "Inventory", "Reports"]) answers.push(await settled(() => ipc.install({ appId: APP_ID, title })));
  for (const file of [lnk("Pulsatrix Sagax"), lnk("Inventory"), lnk("Reports"), lnk("Reports (Rk3_x-)")]) {
    assert.ok(!computer.writes.some((write) => key(write.file) === key(file)), `${path.win32.basename(file)} was written over`);
  }
  assert.deepEqual(computer.disk.get(lnk("Pulsatrix Sagax")), MAIN_SHORTCUT);
  // the name with a short id of the app's, like the macOS launchers; both
  // names taken is refused
  assert.deepEqual(answers, [
    { appId: APP_ID, title: "Pulsatrix Sagax (Rk3_x-)" },
    { appId: APP_ID, title: "Inventory (Rk3_x-)" },
    { error: "installed apps: that name is taken in this folder" },
  ]);
  // one shortcut per app: the one under its earlier name went
  assert.deepEqual(byTitle(await ipc.list()).map(({ title }) => title), ["Inventory", "Inventory (Rk3_x-)"]);
});

test("a shortcut Windows refused to write is not reported as installed", async () => {
  const computer = fakeComputer({ writeFails: true });
  const answer = await settled(() => runMainBlock(computer).install({ appId: APP_ID, title: "Sales report" }));
  assert.deepEqual(answer, { error: "installed apps: the shortcut was not written" });
});

test("the shortcut's name has none of the characters Windows file names refuse", async () => {
  const computer = fakeComputer();
  await settled(() => runMainBlock(computer).install({ appId: APP_ID, title: "Q4 <draft> \"final\" | a?b*c: d." }));
  assert.deepEqual(computer.writes.map(({ file }) => path.win32.basename(file)), ["Q4 draft final a b c d.lnk"]);
  // trailing dots and spaces (Windows drops them) and device names
  assert.equal(shortcutModule.windowsLauncherName?.("Report. . "), "Report");
  assert.equal(shortcutModule.windowsLauncherName?.("CON"), "App CON");
  assert.equal(shortcutModule.windowsLauncherName?.("nul.txt"), "App nul.txt");
  // macOS keeps its names: launcherName itself is unchanged
  assert.equal(launcherModule.launcherName("Q4 <draft> | a?b*"), "Q4 <draft> | a?b*");
});

test("the shortcut keeps its own copy of the Appearance icon, which the Appearance reset cannot delete and uninstall removes", async () => {
  const computer = fakeComputer({ files: { [APPEARANCE_ICO]: true } });
  const ipc = runMainBlock(computer);
  await settled(() => ipc.install({ appId: APP_ID, title: "Sales report" }));
  const icon = computer.writes[0]?.details.icon ?? "";
  assert.ok(!key(icon).startsWith(key(path.win32.dirname(APPEARANCE_ICO))), `the shortcut's icon is in the Appearance folder: ${icon}`);
  assert.equal(computer.disk.get(icon), true);
  // the Appearance reset deletes its folder: the shortcut's icon stays
  computer.fsImpl.rmSync(APPEARANCE_ICO);
  assert.ok(computer.has(icon));
  assert.equal(await settled(() => ipc.uninstall({ appId: APP_ID })), true);
  assert.ok(!computer.has(icon), "uninstall left the app's icon");
  // no Appearance icon: the executable's own
  const plain = fakeComputer();
  await settled(() => runMainBlock(plain, { appearanceIco: null }).install({ appId: APP_ID, title: "Sales report" }));
  assert.equal(plain.writes[0]?.details.icon, EXE);
});

// A guard on the path the shortcut's argument takes, which main already had:
// it passes on main's main.mjs too. The second launch hands the argument to
// the running instance, which opens the app's link.
const DRAWN = readFileSync(new URL("../build/icon.iconset/icon_512x512.png", import.meta.url));
const dataUrl = (buffer) => `data:image/png;base64,${buffer.toString("base64")}`;
const ICON_OF = (appId = APP_ID) => path.win32.join(USER_DATA, "installed-app-icons", `${appId}.ico`);

test("the shortcut's icon is the app's own drawn .ico when the page sent one, the Appearance copy only when it did not (#6603)", async () => {
  const computer = fakeComputer();
  const answer = await settled(() => runMainBlock(computer).install({ appId: APP_ID, title: "Sales report", images: [{ size: 512, png: dataUrl(DRAWN) }] }));
  assert.deepEqual(answer, { appId: APP_ID, title: "Sales report" });
  const ico = computer.blobs.get(key(ICON_OF()));
  assert.ok(ico, "the drawn .ico was not written");
  // a real .ico: one PNG entry, 512 px recorded as 0, holding the page's PNG
  assert.equal(ico.readUInt16LE(4), 1);
  assert.equal(ico.readUInt8(6), 0);
  assert.deepEqual(ico.subarray(22), DRAWN);
  assert.equal(computer.has(APPEARANCE_ICO), false, "the Appearance .ico copy was made anyway");
  // nothing drawn: the Appearance copy stands in, as before
  const plain = fakeComputer({ files: { [APPEARANCE_ICO]: true } });
  await settled(() => runMainBlock(plain).install({ appId: APP_ID, title: "Sales report" }));
  assert.ok(plain.has(APPEARANCE_ICO), "the Appearance copy was not made when nothing was drawn");
});

test("the second-instance handler opens an installed app's link given as argument (#6604)", () => {
  const from = MAIN.indexOf('app.on("second-instance", (_event, commandLine) => {');
  assert.ok(from >= 0);
  const end = MAIN.indexOf("\n});", from);
  assert.ok(end > from);
  const delivered = [];
  const sandbox = {
    app: {
      on: (channel, handler) => {
        assert.equal(channel, "second-instance");
        sandbox.fired = handler;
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
  vm.runInNewContext(MAIN.slice(from, end + 4), sandbox);
  sandbox.fired({}, ["C:\\exe\\Sagax.exe", `sagax://page/${APP_ID}`]);
  assert.deepEqual(delivered, [`sagax://page/${APP_ID}`]);
});
