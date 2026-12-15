// The windowless launch of the desktop app (Refs #6555). When the person
// opened Sagax when they sign in to this Mac, the sign-in launch on macOS
// runs the app with no window at all: no Dock icon, no window, only the
// desktop bridge, so this computer stays online for the person's bots with
// the app closed. A hand launch, an unset or off choice, and every other
// platform are a normal launch with its window. The launch mode is the
// login window decision of open-at-login.mjs: one rule, read in two places.
import { loginLaunchHidesWindow, loginLaunchVerdict } from "./open-at-login.mjs";

/** "helper" when a Mac sign-in launch with the choice on runs windowless,
 * "window" for every other launch. The login window decision, named. */
export function launchMode({ platform, choice, wasOpenedAtLogin: openedAtLogin }) {
  return loginLaunchHidesWindow({ platform, choice, wasOpenedAtLogin: openedAtLogin }) ? "helper" : "window";
}

/** This launch on this Mac (open-at-login.mjs): the saved choice and whether
 * the sign-in started it. A sign-in launch with the choice on is the helper. */
export function launchModeAtLogin(app, userDataDir, { platform = process.platform } = {}) {
  return launchMode(loginLaunchVerdict(app, userDataDir, { platform }));
}

/** The windowless launch of this Mac (#6555). Before `arm` every launch is a
 * normal one. Nothing here counts calls: the mode is decided once, and the
 * Dock icon follows the windows the person opens.
 *
 * - arm: decides the mode once, when the app is ready (main's whenReady). A
 *   helper launch hides the Dock icon, and the menu bar with it, at once.
 * - bootOpensWindow: boot opens the window, except for the helper.
 * - windowOpens: main calls it for each window it opens (createWindow: the
 *   Dock icon or the app opened again, a link). The helper's window is the
 *   person's, never a quiet login: it shows, and the Dock icon and the menu
 *   bar come back with it (Electron's dock.show brings the menu bar back).
 */
export function createWindowlessLaunch() {
  let mode = null;
  let dock = null;
  let dockHidden = false;
  return {
    arm({ app, userDataDir, platform = process.platform }) {
      if (mode !== null) return mode;
      mode = launchModeAtLogin(app, userDataDir, { platform });
      if (mode === "helper" && app.dock) {
        dock = app.dock;
        dock.hide();
        dockHidden = true;
      }
      return mode;
    },
    bootOpensWindow: () => mode !== "helper",
    windowOpens() {
      if (mode !== "helper") return false;
      if (dockHidden) {
        dockHidden = false;
        void Promise.resolve(dock.show()).catch(() => {});
      }
      return true;
    },
  };
}

/** The way back to the window, for every launch: the macOS activate event
 * (the Dock icon, or the app opened again) and a link. The window the red
 * button hid (macOS) comes back as it was; with none left, a new one opens,
 * and for the helper that is its first window (windowOpens above). Returns
 * the link's opener. */
export function installWindowReopen({ app, mainWindow, allWindows, createWindow }) {
  app.on("activate", () => {
    const win = mainWindow();
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      return;
    }
    if (allWindows().length === 0) createWindow();
  });
  return () => {
    const win = mainWindow();
    if (!win || win.isDestroyed()) createWindow();
  };
}
