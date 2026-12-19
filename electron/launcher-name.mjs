// The name an installed app's entry carries on this computer (#6483; the
// letter-icon rewrite of #6603 compares a rename against it, the collision
// name the entry then carries included). Pure, and in its own module so the
// page (src/lib/installed-apps.ts) can import it through
// launcher-name.d.mts without pulling the launchers' Node side into the
// renderer: one naming, the launchers write it and the page compares
// against it.
const NAME_MAX = 60;

/** A file name for the app's title: no "/", ":" or control characters, not
 * hidden, short; "App" when nothing is left. Pure. */
export function launcherName(title) {
  const name = String(title ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f/:\\]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s.]+/, "")
    .slice(0, NAME_MAX)
    .trim();
  return name || "App";
}

/** The name a taken one falls back to (#6603): the launcher name with the
 * app's short id, what the launchers write when another program already took
 * the plain name. The page compares an entry against it too. Pure. */
export function collideLauncherName(name, appId) {
  return `${name} (${String(appId).slice(0, 6)})`;
}

/** An installed app's Start menu name: launcherName (already drops : / \ and
 * control characters) without the other characters Windows file names refuse
 * (< > " | ? *), without the trailing dots and spaces Windows drops, and
 * never a device name (CON, NUL, COM1...). Pure. */
export function windowsLauncherName(title) {
  const name = launcherName(String(title ?? "").replace(/[<>"|?*]/g, " ")).replace(/[. ]+$/, "") || "App";
  return /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\s*\..*)?$/i.test(name) ? `App ${name}` : name;
}