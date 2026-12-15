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

import { pageIdOfLink } from "./page-link.mjs";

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

/** The path of an installed app's Start menu shortcut: the person's own
 * Programs folder (no administrator rights), named after the app. Pure. */
export function appShortcutPath({ appData, title }) {
  return path.win32.join(appData, "Microsoft", "Windows", "Start Menu", "Programs", `${title}.lnk`);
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

/** Write (or rewrite) the app's Start menu shortcut, or remove it (`remove`).
 * `shell` is Electron's shell, injected so the node tests run without
 * Windows. The app's icon is the icon lot's .ico when one is stored, else
 * the executable's own icon (#6603 adds the .ico). Returns the shortcut's
 * path, or null when there was nothing to remove. */
export function writeAppShortcut({ shell, appData, exePath, appId, title, iconPath = null, remove = false }) {
  const link = appShortcutPath({ appData, title });
  if (remove) {
    // Electron spells the removal "replace" with no options.
    return isInstalledAppShortcut(shell.readShortcutLink(link)) && shell.writeShortcutLink(link, "replace", {}) ? link : null;
  }
  return shell.writeShortcutLink(link, "create", appShortcutOptions({ exePath, appId, iconPath })) ? link : null;
}

/** The installed apps' shortcuts in the person's Programs folder:
 * [{ name, appId }] (`name` with the .lnk), ours (an installed app's
 * AppUserModelId, this executable as its target), filtered to one app when
 * `appId` is given: listing, and removing on uninstall. `shell` is Electron's
 * shell; an unreadable shortcut is not ours to list. */
export function appShortcutsOf({ shell, fsImpl = fs, appData, exePath, appId = null }) {
  const folder = path.win32.join(appData, "Microsoft", "Windows", "Start Menu", "Programs");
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
      const link = shell.readShortcutLink(path.win32.join(folder, name));
      if (!isInstalledAppShortcut(link) || !sameFile(link.target, exePath)) continue;
      const entry = { name, appId: pageIdOfLink(link.args) };
      if (entry.appId && (!appId || entry.appId === appId)) found.push(entry);
    } catch {
      /* an unreadable shortcut is not ours to list */
    }
  }
  return found;
}
