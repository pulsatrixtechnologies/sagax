// Apps installed on this computer, Windows lot of #6604 (macOS first lot:
// electron/app-launchers.mjs). The same IPC channels (installed-apps:*) over
// a Start menu shortcut in the person's own Programs folder (no
// administrator rights): the shortcut's target is the executable and its
// argument the app's link sagax://page/<app-id> (electron/windows-shortcuts.mjs),
// so the running instance opens the app the one way an app opens in a
// window. This module holds the wiring main.mjs runs, kept out of main.mjs
// (D-20261206-086). Every method is asynchronous, like the macOS launchers:
// registerAppLauncherIpc calls .then on what they return.
import fs from "node:fs";
import path from "node:path";

import { launcherName, registerAppLauncherIpc } from "./app-launchers.mjs";
import { appShortcutOptions, appShortcutPath, appShortcutsOf, isInstalledAppShortcut, winPath, programsFolder } from "./windows-shortcuts.mjs";

const APP_ID = /^[A-Za-z0-9_-]{8,40}$/;

/** The Windows launchers of "Install on this computer" (#6604).
 * `shell` is Electron's shell, `appData` the person's AppData
 * (app.getPath("appData")), `exePath` the executable, `iconPath` the
 * appearance .ico when one is stored, else null. */
export function createWindowsAppLaunchers({ shell, appData, exePath, iconPath = null, fsImpl = fs, fsImplSync = fs }) {
  const options = { shell, appData, exePath, fsImpl };

  async function list() {
    // every installed app on this computer: ours, read from the shortcuts
    // themselves (an app's name may have changed since it was installed)
    return appShortcutsOf({ ...options }).map(({ name, appId }) => ({ appId, title: name.slice(0, -".lnk".length) }));
  }

  async function install(raw) {
    const appId = typeof raw?.appId === "string" && APP_ID.test(raw.appId) ? raw.appId : null;
    if (!appId) throw new Error("installed apps: invalid app id");
    const title = launcherName(raw.title);
    const details = appShortcutOptions({ exePath, appId, iconPath });
    // "create" would overwrite a .lnk of that name without looking at it,
    // including the install's own: a file already there must be an installed
    // app's shortcut, or the name is given a short id of the app's, like the
    // macOS launchers do.
    const taken = (name) => {
      const file = appShortcutPath({ appData, title: name });
      try {
        if (!isInstalledAppShortcut(shell.readShortcutLink(file))) return true;
      } catch (error) {
        if (error?.code !== "ENOENT") return true;
      }
      return false;
    };
    let chosen = title;
    if (taken(title)) {
      const suffixed = `${title} (${appId.slice(0, 6)})`;
      if (taken(suffixed)) throw new Error("installed apps: that name is taken in this folder");
      chosen = suffixed;
    }
    // a failed write (locked file, no rights) is not a success
    if (!shell.writeShortcutLink(appShortcutPath({ appData, title: chosen }), "create", details)) throw new Error("installed apps: the shortcut was not written");
    return { appId, title: chosen };
  }

  // uninstall removes the app's shortcuts and nothing else: Electron has no
  // removal ("replace" overwrites an existing shortcut), so the file itself
  // goes once the shortcut has confirmed it is ours.
  async function uninstall(raw) {
    const appId = typeof raw?.appId === "string" && APP_ID.test(raw.appId) ? raw.appId : "";
    if (!appId) return false;
    const mine = appShortcutsOf({ ...options, appId });
    for (const { name } of mine) fsImplSync.rmSync(winPath(programsFolder(appData), name), { force: true });
    return mine.length > 0;
  }

  return { list, install, uninstall };
}

/** The installed-apps channels over the Windows shortcuts (#6604), the same
 * registration the macOS launchers use. */
export function registerWindowsAppLauncherIpc({ ipcMain, guard, showMain = () => {}, launchers }) {
  registerAppLauncherIpc({ ipcMain, guard, showMain, launchers });
}