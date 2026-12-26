// Apps installed on this computer (#6483; Linux lot #6605).
//
// "Install on this computer" (an app's "⋯" on the apps page, its Manage
// window) writes a .desktop entry in the person's own applications folder
// ($XDG_DATA_HOME/applications, no root), so the app is listed with the
// system's programs. The entry only opens the app's own link,
// sagax://page/<app-id> (electron/page-link.mjs), which the package already
// handles: this application gets the link and opens the app in its own
// window. StartupWMClass is the application's own window class, so the
// window groups under its entry. The entry holds no token, no secret and no
// path of this application but its icon. "Uninstall" removes the entry and
// its icon and nothing else.
//
// SAGAX_APP_LAUNCHERS_DIR names another folder (the headless checks), as on
// macOS (app-launchers.mjs): no entry of a check lands in the person's
// applications folder.
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { parseEntryImages } from "./app-icon.mjs";
import { launcherName } from "./app-launchers.mjs";
import { pageIdOfLink, pageLink } from "./page-link.mjs";

const APP_ID = /^[A-Za-z0-9_-]{8,40}$/;
/** The file names our entries carry, so another program's .desktop is never
 * read as one of ours. */
export const DESKTOP_FILE_PREFIX = "sagax-app-";

/** Where entries go: the person's own applications folder, or the test
 * folder. Pure. A .desktop entry lives on Linux, whose paths are POSIX ones:
 * the POSIX separator is used whatever the platform running the check. */
export function applicationsDirectory({ env = process.env, home = os.homedir() } = {}) {
  const override = typeof env.SAGAX_APP_LAUNCHERS_DIR === "string" ? env.SAGAX_APP_LAUNCHERS_DIR.trim() : "";
  if (override) return path.posix.resolve(override);
  const base = typeof env.XDG_DATA_HOME === "string" && env.XDG_DATA_HOME.trim() ? env.XDG_DATA_HOME.trim() : path.posix.join(home, ".local", "share");
  return path.posix.join(base, "applications");
}

/** The entry of one app. Pure. */
export function desktopEntry({ appId, title, iconPath = null, wmClass = null }) {
  const lines = [
    "[Desktop Entry]",
    "Version=1.0",
    "Type=Application",
    `Name=${launcherName(title)}`,
    // Linux menus run a program, not a link: the entry opens the app's own
    // link through xdg-open, which hands it back to this application.
    `Exec=xdg-open ${pageLink(appId)}`,
    "Terminal=false",
  ];
  if (iconPath) lines.push(`Icon=${iconPath}`);
  if (wmClass) lines.push(`StartupWMClass=${wmClass}`);
  return `${lines.join("\n")}\n`;
}

const field = (text, name) => new RegExp(`^${name}=(.*)$`, "m").exec(text)?.[1]?.trim() ?? "";

/** The app id a .desktop entry's Exec opens, or null when it is not an app's
 * link. Pure. */
export function desktopEntryAppId(text) {
  const body = String(text ?? "");
  if (!body.startsWith("[Desktop Entry]")) return null;
  // Exec carries the program ("xdg-open") before the app's link.
  const command = field(body, "Exec").replace(/^"|"$/g, "");
  return pageIdOfLink(command.replace(/^[^\s]+\s+/, ""));
}

/** The name an entry shows. Pure. */
export function desktopEntryTitle(text) {
  return field(String(text ?? ""), "Name");
}

/**
 * @param {object} deps
 * @param {string} deps.dir where entries are written (applicationsDirectory)
 * @param {string} [deps.iconDir] where each app keeps its icon PNG
 * @param {() => Buffer | null} [deps.appIcon] the application's icon PNG
 * @param {string | null} [deps.wmClass] the application's window class
 * @param {typeof fs} [deps.fsImpl]
 */
export function createLinuxAppLaunchers({ dir, iconDir = null, appIcon = () => null, wmClass = null, fsImpl = fs }) {
  const validId = (raw) => (typeof raw?.appId === "string" && APP_ID.test(raw.appId) ? raw.appId : "");
  const entryOf = (appId) => path.join(dir, `${DESKTOP_FILE_PREFIX}${appId}.desktop`);
  const iconOf = (appId) => path.join(iconDir, `${appId}.png`);

  /** The entries of this folder that are ours: [{ appId, title, path }]. */
  async function list() {
    let names;
    try {
      names = await fsImpl.readdir(dir);
    } catch (error) {
      if (error?.code === "ENOENT") return [];
      throw error;
    }
    const found = [];
    for (const name of names) {
      if (!name.startsWith(DESKTOP_FILE_PREFIX) || !name.endsWith(".desktop")) continue;
      const file = path.join(dir, name);
      const text = await fsImpl.readFile(file, "utf8").catch(() => "");
      const appId = desktopEntryAppId(text);
      if (appId) found.push({ appId, title: desktopEntryTitle(text), path: file });
    }
    return found;
  }

  const remove = async (appId) => {
    const mine = (await list()).filter((entry) => entry.appId === appId);
    for (const entry of mine) await fsImpl.rm(entry.path, { force: true });
    if (iconDir) await fsImpl.rm(iconOf(appId), { force: true });
    return mine.length > 0;
  };

  /** Write the app's entry (again, under its current name) and its icon. */
  async function install(raw) {
    const appId = validId(raw);
    if (!appId) throw new Error("installed apps: invalid app id");
    await fsImpl.mkdir(dir, { recursive: true });
    let icon = null;
    // the app's own drawn letter icon (#6603), the 512 PNG the entry uses;
    // the application's PNG stands in when none came
    const png = parseEntryImages(raw?.images)?.find(({ size }) => size === 512)?.png ?? appIcon();
    if (iconDir && Buffer.isBuffer(png) && png.length > 0) {
      await fsImpl.mkdir(iconDir, { recursive: true });
      await fsImpl.writeFile(iconOf(appId), png);
      icon = iconOf(appId);
    }
    await fsImpl.writeFile(entryOf(appId), desktopEntry({ appId, title: raw.title, iconPath: icon, wmClass }));
    return { appId, title: launcherName(raw.title) };
  }

  return { dir, list, install, uninstall: (raw) => remove(validId(raw)) };
}