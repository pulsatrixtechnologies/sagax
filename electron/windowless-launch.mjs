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

/** The windowless launch of this Mac (main's desktop bridge, #6555). Before
 * `arm` every launch is a normal one. The mode is the login window decision
 * (open-at-login.mjs): one rule.
 *
 * - arm: decided once, at startup, before the bridge is built.
 * - helper: whether this launch runs windowless.
 * - startup(bridge, dock): the first bridge build of a helper launch keeps
 *   the bridge it made (this computer stays online) with no window and no
 *   Dock icon, and hides the icon once; a later build is the person's, and
 *   the Dock icon comes back with it.
 * - bootOpensWindow: boot opens no window once the helper's bridge ran; a
 *   normal launch always does.
 * - consumeFirstWindow: the helper's first window is the person's to open,
 *   not a quiet login: clear firstWindowPending so it shows (Refs #6555).
 */
export function createWindowlessLaunch() {
  let mode = "window";
  let hidden = false;
  return {
    arm({ app, userDataDir, platform = process.platform }) {
      mode = launchModeAtLogin(app, userDataDir, { platform });
    },
    helper: () => mode === "helper",
    bootOpensWindow: () => !hidden,
    consumeFirstWindow: () => mode === "helper",
    startup(bridge, dock) {
      if (mode !== "helper") return;
      if (hidden) { hidden = false; bridge.showDockIcon = () => dock?.show(); return; }
      hidden = true;
      dock?.hide();
    },
  };
}

/** The windowless launch's boot errors: the helper has no window to show a
 * dialog in, so it quits; a normal launch shows the dialog and quits too.
 * One quit at the end of every boot error path. */
export function createBootErrorReporter({ helperMode, app, dialog }) {
  return (title, detail) => {
    if (!helperMode) dialog.showErrorBox(title, detail);
    app.quit();
  };
}
