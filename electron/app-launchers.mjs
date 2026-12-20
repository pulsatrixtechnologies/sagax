// Apps installed on this computer (#6483; macOS, first lot #6601).
//
// "Install on this computer" (an app's "⋯" on the apps page, its Manage
// window) writes a small launcher named after the app in the Applications
// folder of the person's own account (no administrator rights), so the app
// is listed with the system's programs (Applications, Launchpad, and the
// Dock when the person keeps it there). The launcher only opens the app's
// own link, sagax://page/<app-id> (electron/page-link.mjs): this application
// gets the link, its page reads the app and opens it the one way an app
// opens in a window ("Open in a window"). It is the same app: the same data,
// the same permissions, the same person, the session already open in this
// application. The launcher holds no token, no secret and no path of this
// application, so an update of the application or of the app changes nothing
// in it. "Uninstall" removes the launcher and nothing else.
//
// The launcher is a script application compiled by the system's own
// osacompile (a signed universal executable that runs the one line
// `open location "<link>"`), marked as ours in its Info.plist (APP_ID_KEY),
// kept out of the Dock while it runs (LSUIElement), then signed ad hoc on this computer (codesign --sign -): macOS asks
// for a signature, no certificate or account is needed, and a file written
// here has no quarantine. Nothing else is changed on the system.
//
// The entry carries the app's own icon (#6603): its letter drawn by the
// page through the system template (shared/app-letter-icon.ts), the PNGs
// checked here (app-icon.mjs parseEntryImages) and written as the launcher's
// .icns (app-icon.mjs buildIcns); with none drawn, this application's icon
// as before. A rename while the app is installed rewrites the launcher's
// name and letter (install writes it again, under its current name). The
// Windows (.ico) and Linux (512 PNG) entries draw the same way.
//
// SAGAX_APP_LAUNCHERS_DIR names another folder (the headless checks): no
// launcher of a check ever lands in the person's Applications folder.
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { buildIcns, parseEntryImages, pngSize } from "./app-icon.mjs";
import { collideLauncherName, launcherName } from "./launcher-name.mjs";
import { pageLink } from "./page-link.mjs";

export { launcherName };

/** The Info.plist key that marks a launcher as one of ours, with its app id. */
export const APP_ID_KEY = "SagaxAppId";
const APP_ID = /^[A-Za-z0-9_-]{8,40}$/;

/** Where launchers go: the account's Applications folder, or the test folder. */
export function appLauncherDirectory({ env = process.env, home = os.homedir() } = {}) {
  const override = typeof env.SAGAX_APP_LAUNCHERS_DIR === "string" ? env.SAGAX_APP_LAUNCHERS_DIR.trim() : "";
  return override ? path.resolve(override) : path.join(home, "Applications");
}

/** The launcher's bundle identifier: ours, per app. Pure. */
export function launcherBundleId(pageId) {
  return `com.openmausbot.app.installed.${pageId.replace(/_/g, "-")}`;
}

/** The app id a launcher's Info.plist marks, or null. Pure. */
export function launcherAppId(plist) {
  const match = new RegExp(`<key>${APP_ID_KEY}</key>\\s*<string>([A-Za-z0-9_-]{8,40})</string>`).exec(String(plist ?? ""));
  return match ? match[1] : null;
}

const runFile = (file, args) => new Promise((resolve, reject) => {
  execFile(file, args, { timeout: 30_000 }, (error, stdout, stderr) => {
    if (error) reject(new Error(`${path.basename(file)} failed: ${String(stderr || error.message).trim().slice(0, 300)}`));
    else resolve(stdout);
  });
});

/**
 * @param {object} deps
 * @param {string} deps.dir where launchers are written (appLauncherDirectory)
 * @param {() => Array<{ size: number, png: Buffer }>} [deps.iconPngs] the PNGs the launcher shows
 * @param {(file: string, args: string[]) => Promise<unknown>} [deps.run] runs a system tool
 */
export function createAppLaunchers(deps) {
  const dir = deps.dir;
  const run = deps.run ?? runFile;

  /** The launchers of this folder that are ours: [{ appId, title, path }]. */
  async function list() {
    let names;
    try {
      names = await fs.readdir(dir);
    } catch (error) {
      if (error?.code === "ENOENT") return [];
      throw error;
    }
    const found = [];
    for (const name of names) {
      if (!name.endsWith(".app")) continue;
      const bundle = path.join(dir, name);
      const appId = launcherAppId(await fs.readFile(path.join(bundle, "Contents", "Info.plist"), "utf8").catch(() => ""));
      if (appId) found.push({ appId, title: name.slice(0, -".app".length), path: bundle });
    }
    return found;
  }

  const remove = async (pageId) => {
    const mine = (await list()).filter((entry) => entry.appId === pageId);
    for (const entry of mine) await fs.rm(entry.path, { recursive: true, force: true });
    return mine.length > 0;
  };

  /** Write the app's launcher (again, under its current name; a rename
   * while the app is installed rewrites the name and the letter, #6603). */
  async function install(raw) {
    const pageId = typeof raw?.appId === "string" && APP_ID.test(raw.appId) ? raw.appId : null;
    if (!pageId) throw new Error("installed apps: invalid app id");
    const link = pageLink(pageId);
    const name = launcherName(raw.title);
    // the app's own drawn icon (#6603); this application's when none came
    const images = parseEntryImages(raw?.images) ?? (deps.iconPngs?.() ?? []).filter(({ size, png }) => pngSize(png) === size);
    await fs.mkdir(dir, { recursive: true });
    await remove(pageId);
    const exists = (file) => fs.access(file).then(() => true, () => false);
    let bundle = path.join(dir, `${name}.app`);
    // another program already has this name: the app keeps its own
    if (await exists(bundle)) bundle = path.join(dir, `${collideLauncherName(name, pageId)}.app`);
    if (await exists(bundle)) throw new Error("installed apps: that name is taken in this folder");
    try {
      await run("/usr/bin/osacompile", ["-o", bundle, "-e", `open location "${link}"`]);
      const plist = path.join(bundle, "Contents", "Info.plist");
      for (const args of [
        ["-replace", APP_ID_KEY, "-string", pageId],
        ["-replace", "CFBundleIdentifier", "-string", launcherBundleId(pageId)],
        ["-replace", "LSUIElement", "-bool", "YES"],
      ]) await run("/usr/bin/plutil", [...args, plist]);
      await useIcon(bundle, plist, images);
      await run("/usr/bin/codesign", ["--force", "--sign", "-", bundle]);
    } catch (error) {
      await fs.rm(bundle, { recursive: true, force: true });
      throw error;
    }
    return { appId: pageId, title: path.basename(bundle, ".app"), path: bundle };
  }

  /** The app's icon (its letter icon, #6603; this application's, before) in
   * place of the script's; the script's stays when there is none. */
  async function useIcon(bundle, plist, images) {
    if (images.length === 0) return;
    const resources = path.join(bundle, "Contents", "Resources");
    await fs.writeFile(path.join(resources, "applet.icns"), buildIcns(images));
    // the compiled asset catalog wins over the .icns: it goes
    await fs.rm(path.join(resources, "Assets.car"), { force: true });
    await run("/usr/bin/plutil", ["-remove", "CFBundleIconName", plist]).catch(() => {});
  }

  return { dir, list, install, uninstall: (raw) => remove(typeof raw?.appId === "string" && APP_ID.test(raw.appId) ? raw.appId : "") };
}

/** The bridge's channels, for this application's own pages only
 * (`guard`: main's localOnly). */
export function registerAppLauncherIpc({ ipcMain, launchers, guard, showMain = () => {} }) {
  const answer = (promise) => promise.then((value) => value, (error) => ({ error: String(error?.message ?? error) }));
  ipcMain.handle("installed-apps:list", guard("installed-apps:list", () => answer(launchers.list().then((apps) => apps.map(({ appId, title }) => ({ appId, title }))))));
  ipcMain.handle("installed-apps:install", guard("installed-apps:install", (_event, raw) => answer(launchers.install(raw).then(({ appId, title }) => ({ appId, title })))));
  ipcMain.handle("installed-apps:uninstall", guard("installed-apps:uninstall", (_event, raw) => answer(launchers.uninstall(raw))));
  // the sign-in screen holds an app's link (#6602): it comes forward at once
  ipcMain.handle("installed-apps:show-main", guard("installed-apps:show-main", () => { showMain(); return true; }));
}
