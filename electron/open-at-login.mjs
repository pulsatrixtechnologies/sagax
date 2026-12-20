// Open Sagax when the person signs in on this computer. The choice is theirs.
// Unset does not touch login items: nothing starts until they accept on screen.
// macOS uses the login item. Windows uses the Run key, then a logon task
// (electron/windows-start-at-login.mjs). The sign-in launch is the same helper.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { applyWindowsStart, OPENED_AT_LOGIN_ARG, windowsCommandRunner } from "./windows-start-at-login.mjs";

export { OPENED_AT_LOGIN_ARG };

const CHOICES = new Set(["unset", "on", "off"]);

export function parseChoice(raw) {
  if (!raw || typeof raw !== "object") return "unset";
  return CHOICES.has(raw.choice) ? raw.choice : "unset";
}

export function readChoiceFile(file) {
  try {
    return parseChoice(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return "unset";
  }
}

export function choiceDocument(choice) {
  if (!CHOICES.has(choice) || choice === "unset") throw new Error("choice must be on or off");
  return JSON.stringify({ choice });
}

/** Applies the saved choice. Unset returns without calling the login-item API.
 * Windows runs only when `options.run` is given, so a test never writes a
 * real Run key. The app passes `windowsCommandRunner` on win32. */
export function applyLoginItem(app, choice, platform, options = {}) {
  if (choice === "unset") return { applied: false, openAtLogin: false };
  if (platform === "darwin") {
    const openAtLogin = choice === "on";
    // Electron 45 removed openAsHidden (and wasOpenedAsHidden / restoreState).
    app.setLoginItemSettings({ openAtLogin });
    return { applied: true, openAtLogin };
  }
  if (platform !== "win32") return { applied: false, openAtLogin: false };
  return applyWindowsStart({ choice, exePath: options.exePath, run: options.run });
}

/**
 * A sign-in launch, with the choice on, opens no window: on macOS it stays
 * in the menu bar, on Windows it is the same helper. A hand launch, an unset
 * or off choice, and Linux still open the window. The person can open it
 * later. The one rule of that decision; the windowless helper launch
 * (windowless-launch.mjs, #6555) reads it from here.
 */
export function loginLaunchHidesWindow({ platform, choice, wasOpenedAtLogin: openedAtLogin }) {
  const helperPlatform = platform === "darwin" || platform === "win32";
  return helperPlatform && choice === "on" && openedAtLogin === true;
}

/** This launch (open-at-login.mjs and windowless-launch.mjs): the saved
 * choice and whether the sign-in started it. */
export function loginLaunchVerdict(app, userDataDir, { platform = process.platform, argv = process.argv } = {}) {
  return { platform, choice: readChoiceFile(join(userDataDir, "open-at-login.json")), wasOpenedAtLogin: wasOpenedAtLogin(app, argv) };
}

export function windowShownOnLaunch({ platform, choice, wasOpenedAtLogin: openedAtLogin, openedByPerson = false }) {
  if (openedByPerson) return true;
  return !loginLaunchHidesWindow({ platform, choice, wasOpenedAtLogin: openedAtLogin });
}

/** The first window of a macOS or Windows sign-in launch, with the choice on, stays hidden. */
export function quietLoginHidesFirstWindow(app, userDataDir) {
  return loginLaunchHidesWindow(loginLaunchVerdict(app, userDataDir));
}

export function wasOpenedAtLogin(app, argv = process.argv) {
  if (Array.isArray(argv) && argv.includes(OPENED_AT_LOGIN_ARG)) return true;
  try {
    return app.getLoginItemSettings?.().wasOpenedAtLogin === true;
  } catch {
    return false;
  }
}

export function installOpenAtLogin({ ipcMain, app, guard }) {
  const file = () => join(app.getPath("userData"), "open-at-login.json");
  const read = () => readChoiceFile(file());
  const apply = (choice) => applyLoginItem(app, choice, process.platform, process.platform === "win32" ? {
    run: windowsCommandRunner,
    exePath: app.getPath("exe"),
  } : {});
  ipcMain.handle("open-at-login:get", guard("open-at-login:get", () => ({
    choice: read(),
    platform: process.platform,
  })));
  ipcMain.handle("open-at-login:set", guard("open-at-login:set", (_event, choice) => {
    if (choice !== "on" && choice !== "off") throw new Error("choice must be on or off");
    const path = file();
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, choiceDocument(choice));
    apply(choice);
    return { choice, platform: process.platform };
  }));
  void app.whenReady().then(() => apply(read()));
}
