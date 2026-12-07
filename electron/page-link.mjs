// An app's own link (#6483, first lot #6601): what an app installed on this
// computer opens.
//
//   sagax://page/<app-id>   that app, in its own window
//
// The id follows the rule of an app's window (src/lib/page-windows.ts): 8 to
// 40 letters, digits, "_" or "-". Nothing else is accepted: no other host, no
// query, no token. Main only recognizes the link and hands it to the page,
// which reads the app and opens it the one way an app opens in a window
// (openPage(page, "window")). Opening it never changes the app.
const PAGE_LINK = /^sagax:\/\/page\/([A-Za-z0-9_-]{8,40})\/?$/i;
const MAX_LINK_LENGTH = 1024;

/** The link as handed to the page, or null when it is not an app's link. */
export function pageLinkFrom(value) {
  const link = typeof value === "string" ? value.trim() : "";
  if (link.length > MAX_LINK_LENGTH) return null;
  const match = PAGE_LINK.exec(link);
  return match ? pageLink(match[1]) : null;
}

/** The app id an app's link names, or null. */
export function pageIdOfLink(value) {
  const link = pageLinkFrom(value);
  return link ? link.slice("sagax://page/".length) : null;
}

/** The link of one app. Throws on an id an app cannot have. */
export function pageLink(pageId) {
  if (typeof pageId !== "string" || !/^[A-Za-z0-9_-]{8,40}$/.test(pageId)) throw new Error("app link: invalid app id");
  return `sagax://page/${pageId}`;
}

/** Windows and Linux hand a link over on the command line. */
export function pageLinkFromCommandLine(argv) {
  for (const value of Array.isArray(argv) ? argv : []) {
    const link = pageLinkFrom(value);
    if (link) return link;
  }
  return null;
}

/**
 * What an app's link does to the main window (#6601). Windows and Linux bring
 * it forward. macOS leaves it as it is; when there is none (the application
 * was not running, or its windows were closed) the one made for the link
 * stays hidden, so only the app's window shows. Pure.
 */
export function mainWindowForPageLink({ platform, hasMainWindow }) {
  if (platform !== "darwin") return "reveal";
  return hasMainWindow ? "keep" : "open-hidden";
}

/**
 * After an app's link was handed to the page: when no window shows that app
 * within `timeoutMs` (the page could not answer), `reveal` brings the main
 * window forward, so a launch never ends on nothing. A deleted app still gets
 * its window, which says so; a signed-out page brings its sign-in forward at
 * once (#6602, src/lib/installed-apps.ts).
 * `isOpen(pageId)` says whether the app's window is open. Returns a stop.
 */
export function watchPageLinkOpened({ link, isOpen, reveal, timeoutMs = 10_000, every = 250 }) {
  const pageId = pageIdOfLink(link);
  if (!pageId) return () => {};
  const started = Date.now();
  const timer = setInterval(() => {
    let open = false;
    try { open = isOpen(pageId) === true; } catch { open = false; }
    if (!open && Date.now() - started < timeoutMs) return;
    clearInterval(timer);
    if (!open) reveal();
  }, every);
  timer.unref?.();
  return () => clearInterval(timer);
}
