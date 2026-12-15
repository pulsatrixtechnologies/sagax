// The windowless helper mode of the desktop app (Refs #6555). When the
// person opened Sagax when they sign in to this Mac, a sign-in launch runs
// the app with no window at all: no Dock icon, no window, only the desktop
// bridge, so this computer stays online for the person's bots with the app
// closed. A hand launch, an unset or off choice, and every other platform
// are a normal launch with its window. Opening the window while the helper
// runs reuses the helper's bridge: one registration per app install.
import { readChoiceFile, wasOpenedAtLogin } from "./open-at-login.mjs";

/** The helper of this launch, or null for a normal launch with its window. */
export function launchMode({ platform, choice, wasOpenedAtLogin: openedAtLogin }) {
  return platform === "darwin" && choice === "on" && openedAtLogin === true ? "helper" : "window";
}

/** This launch on this Mac: the saved choice and whether the sign-in started
 * it (open-at-login.mjs). A sign-in launch with the choice on is the helper. */
export function launchModeAtLogin(app, userDataDir, { platform = process.platform } = {}) {
  return launchMode({ platform, choice: readChoiceFile(`${userDataDir}/open-at-login.json`), wasOpenedAtLogin: wasOpenedAtLogin(app) });
}

/** The helper stops at sign-out and quit: the session ends, the process goes,
 * and the bridge says goodbye on the way (desktop-bridge.mjs stop()). */
export function helperQuitsWhenSessionEnds({ app, bridge }) {
  app.on("session-end", () => { bridge.close(); app.exit(0); });
}