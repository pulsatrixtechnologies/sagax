// Windows shortcuts and the taskbar (Settings > Appearance > App icon, #1004).
// A running window shows its own icon (BrowserWindow.setIcon), but once the
// window carries the install's AppUserModelId the taskbar draws the icon of
// the shortcut that owns that id: the pinned .lnk, or the Start menu one.
// That icon is stored in the .lnk, so a runtime setIcon never reaches it and
// the old icon stayed, even after a restart. This module gives the process
// the install's AppUserModelId (the one electron-builder stamps on every
// shortcut and pin) and points those shortcuts at the chosen icon, or back at
// Sagax.exe's own icon for the default. Only .lnk files whose target is this
// executable are touched.
import fs from "node:fs";
import path from "node:path";

import { buildIco, parseEntryImages } from "./app-icon.mjs";
import { collideLauncherName, windowsLauncherName } from "./launcher-name.mjs";
import { pageIdOfLink } from "./page-link.mjs";

export { windowsLauncherName };

/** electron-builder.yml appId: pinned by packaging-windows.node-test.mjs. */
export const WINDOWS_APP_USER_MODEL_ID = "com.openmausbot.app";

const sameFile = (a, b) => typeof a === "string" && typeof b === "string" && path.win32.normalize(a).toLowerCase() === path.win32.normalize(b).toLowerCase();

/** Folders that hold the install's shortcuts (desktop, Start menu, taskbar pins). */
export function shortcutFolders({ appData, desktop }) {
  const folders = [];
  if (desktop) folders.push(desktop);
  if (appData) {
    folders.push(path.win32.join(appData, "Microsoft", "Windows", "Start Menu", "Programs"));
    folders.push(path.win32.join(appData, "Microsoft", "Internet Explorer", "Quick Launch", "User Pinned", "TaskBar"));
  }
  return folders;
}

/**
 * Point every shortcut that launches `exePath` at `iconPath` (null restores
 * the executable's own icon). Returns the shortcuts that changed. A shortcut
 * that cannot be read or written (locked, no rights) is skipped, and one that
 * carries one of an installed app's AppUserModelIds is never touched: its
 * icon belongs to the app, not to this application's appearance (#6604).
 */
export function updateShortcutIcons({ shell, fsImpl = fs, folders, exePath, iconPath = null, isInstalledApp = isInstalledAppShortcut }) {
  const wanted = iconPath ?? exePath;
  const changed = [];
  for (const folder of folders) {
    let names;
    try {
      names = fsImpl.readdirSync(folder);
    } catch {
      continue;
    }
    for (const name of names) {
      if (!/\.lnk$/i.test(name)) continue;
      const link = path.win32.join(folder, name);
      try {
        const current = shell.readShortcutLink(link);
        if (!sameFile(current?.target, exePath)) continue;
        if (isInstalledApp(current)) continue;
        if (sameFile(current.icon, wanted) && (current.iconIndex ?? 0) === 0) continue;
        if (shell.writeShortcutLink(link, "update", { icon: wanted, iconIndex: 0 })) changed.push(link);
      } catch {
        /* skip this shortcut */
      }
    }
  }
  return changed;
}

// An app installed on this computer (#6604, Windows lot of #6483): a Start
// menu shortcut in the person's own Programs folder (no administrator
// rights), its target the executable and its argument the app's link
// sagax://page/<app-id> (electron/page-link.mjs). The second launch hands
// the argument to the running instance, which opens the app in its own
// window. The shortcut carries its own AppUserModelId
// (com.openmausbot.app.installed.<app-id>), never the main one, so the
// taskbar icon refresh above leaves it alone.

/** The AppUserModelId of an installed app's shortcut: the app's own, not the
 * install's. Pure. */
export function installedAppUserModelId(pageId) {
  return `${WINDOWS_APP_USER_MODEL_ID}.installed.${String(pageId).replace(/_/g, "-")}`;
}

/** Whether a shortcut carries an installed app's AppUserModelId. Pure. */
export function isInstalledAppShortcut(link) {
  const id = String(link?.appUserModelId ?? "");
  return id.startsWith(`${WINDOWS_APP_USER_MODEL_ID}.installed.`) && /^[A-Za-z0-9-]{8,40}$/.test(id.slice(`${WINDOWS_APP_USER_MODEL_ID}.installed.`.length));
}

/** The person's Start menu Programs folder (no administrator rights). Pure. */
export function programsFolder(appData) {
  return path.win32.join(appData, "Microsoft", "Windows", "Start Menu", "Programs");
}

/** A file inside a Windows folder. Pure. */
export function winPath(folder, name) {
  return path.win32.join(folder, name);
}

/** The path of an installed app's Start menu shortcut: the person's own
 * Programs folder (no administrator rights), named after the app. Pure. */
export function appShortcutPath({ appData, title }) {
  return path.win32.join(programsFolder(appData), `${title}.lnk`);
}

/** The shortcut's options: the executable as its target, the app's link as
 * its argument, its own AppUserModelId (never the install's) and its icon.
 * Pure. */
export function appShortcutOptions({ exePath, appId, iconPath = null }) {
  return {
    target: exePath,
    args: `sagax://page/${appId}`,
    appUserModelId: installedAppUserModelId(appId),
    icon: iconPath ?? exePath,
    iconIndex: 0,
  };
}

/** The installed apps' shortcuts in the person's Programs folder:
 * [{ name, appId }] (`name` with the .lnk), ours (an installed app's
 * AppUserModelId, this executable as its target), filtered to one app when
 * `appId` is given: listing, and removing on uninstall. `shell` is Electron's
 * shell; an unreadable shortcut is not ours to list. */
export function appShortcutsOf({ shell, fsImpl = fs, appData, exePath, appId = null }) {
  const folder = programsFolder(appData);
  let names;
  try {
    names = fsImpl.readdirSync(folder);
  } catch {
    return [];
  }
  const found = [];
  for (const name of names) {
    if (!/\.lnk$/i.test(name)) continue;
    try {
      const link = shell.readShortcutLink(winPath(folder, name));
      if (!isInstalledAppShortcut(link) || !sameFile(link.target, exePath)) continue;
      const entry = { name, appId: pageIdOfLink(link.args) };
      if (entry.appId && (!appId || entry.appId === appId)) found.push(entry);
    } catch {
      /* an unreadable shortcut is not ours to list */
    }
  }
  return found;
}

const APP_ID = /^[A-Za-z0-9_-]{8,40}$/;

/** "Install on this computer" on Windows (#6604): the launchers that
 * registerAppLauncherIpc (app-launchers.mjs) serves on the installed-apps
 * channels, like the macOS ones. Every method returns a promise: the
 * registration calls .then on it. `shell` is Electron's shell, `appData` the
 * person's roaming AppData, `exePath` the executable, `appIcon()` the
 * Appearance .ico now (or null), `iconDir` a folder of the application's own
 * data where an installed app keeps its own icon: the Appearance reset
 * deletes the Appearance folder, so a shortcut never points into it.
 * The shortcut's icon is the app's own drawn letter icon (#6603), an .ico
 * built here from the PNGs the page sent; the Appearance .ico copy stands
 * in when none came. */
export function createWindowsAppLaunchers({ shell, appData, exePath, iconDir = null, appIcon = () => null, fsImpl = fs }) {
  const validId = (raw) => (typeof raw?.appId === "string" && APP_ID.test(raw.appId) ? raw.appId : "");
  const own = (appId) => appShortcutsOf({ shell, fsImpl, appData, exePath, appId }).map(({ name }) => winPath(programsFolder(appData), name));
  const iconOf = (appId) => path.win32.join(iconDir, `${appId}.ico`);
  return {
    // every installed app on this computer, read from the shortcuts
    // themselves (an app's name may have changed since it was installed)
    async list() {
      return appShortcutsOf({ shell, fsImpl, appData, exePath }).map(({ name, appId }) => ({ appId, title: name.slice(0, -".lnk".length) }));
    },
    async install(raw) {
      const appId = validId(raw);
      if (!appId) throw new Error("installed apps: invalid app id");
      const name = windowsLauncherName(raw.title);
      // a .lnk already there is overwritten only when it is this app's own
      // shortcut: never the application's own, another installed app's or
      // another program's. The app then takes its name with a short id of
      // its own, like the macOS launchers.
      const mine = own(appId);
      const free = (file) => mine.some((link) => sameFile(link, file)) || !fsImpl.existsSync(file);
      let file = appShortcutPath({ appData, title: name });
      if (!free(file)) file = appShortcutPath({ appData, title: collideLauncherName(name, appId) });
      if (!free(file)) throw new Error("installed apps: that name is taken in this folder");
      let icon = null;
      // the app's own drawn letter icon (#6603): a checked .ico built from
      // the PNGs the page sent; the Appearance copy stands in when none came
      const images = parseEntryImages(raw?.images);
      if (iconDir && images) {
        try {
          fsImpl.mkdirSync(iconDir, { recursive: true });
          fsImpl.writeFileSync(iconOf(appId), buildIco(images));
          icon = iconOf(appId);
        } catch {
          /* the Appearance icon below, then the executable's own */
        }
      }
      const ico = icon ? null : iconDir ? appIcon() : null;
      if (ico) {
        try {
          fsImpl.mkdirSync(iconDir, { recursive: true });
          fsImpl.copyFileSync(ico, iconOf(appId));
          icon = iconOf(appId);
        } catch {
          /* the executable's own icon */
        }
      }
      // a write Windows refused (locked file, no rights) is not a success
      if (!shell.writeShortcutLink(file, "create", appShortcutOptions({ exePath, appId, iconPath: icon }))) throw new Error("installed apps: the shortcut was not written");
      // one shortcut per app: the one under an earlier name goes
      for (const link of mine) if (!sameFile(link, file)) fsImpl.rmSync(link, { force: true });
      if (!icon && iconDir) fsImpl.rmSync(iconOf(appId), { force: true });
      return { appId, title: path.win32.basename(file, ".lnk") };
    },
    // the app's shortcuts and its icon, nothing else. Electron has no
    // removal ("replace" only overwrites a shortcut), so the file itself
    // goes, once appShortcutsOf has read it as this app's own.
    async uninstall(raw) {
      const appId = validId(raw);
      if (!appId) return false;
      const mine = own(appId);
      for (const link of mine) fsImpl.rmSync(link, { force: true });
      if (iconDir) fsImpl.rmSync(iconOf(appId), { force: true });
      return mine.length > 0;
    },
  };
}
