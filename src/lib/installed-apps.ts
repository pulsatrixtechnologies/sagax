// Apps installed on this computer (#6483; macOS first, #6601).
//
// "Install on this computer" (an app's "⋯" on the apps page, its Manage
// window) asks the desktop app for a launcher named after the app
// (electron/app-launchers.mjs). The launcher opens the app's own link,
// sagax://page/<app-id>, which comes back here like a chat link does
// (use-external-chat-links.ts) and opens the app the one way an app opens in
// a window: openPage(page, "window"). Same app, same data, same person.
// "Uninstall" removes the launcher and nothing else.
//
// What is installed is this computer's: the list comes from the launchers
// themselves, never from the server, so another computer of the same person
// does not show it. Where the desktop app has no launcher yet (Linux, the
// web, iPhone) the bridge is absent and the option is not shown.
//
// Opened while the person is signed out (#6602): the sign-in screen comes
// forward at once (keepAppLinkThroughSignIn), the link waits in this window's
// session through the sign-in, and the app opens once signed in
// (takeRememberedAppLink). Opened after the app was deleted: its window says
// so with the page's own "gone" text and offers Uninstall (PageViewer.tsx).
import { useEffect, useState, useSyncExternalStore } from "react";
import { collideLauncherName, launcherName, windowsLauncherName } from "../../electron/launcher-name.mjs";
import { drawAppEntryIconImages } from "./app-entry-icon";
import { OPEN_THREAD_MAX_AGE_MS } from "./open-thread-hash";

export interface InstalledApp {
  appId: string;
  title: string;
}

const APP_ID = /^[A-Za-z0-9_-]{8,40}$/;
const APP_LINK = /^sagax:\/\/page\/([A-Za-z0-9_-]{8,40})\/?$/i;

/** The app an installed app's link names, or null. Pure. */
export function appIdOfLink(link: string): string | null {
  const match = APP_LINK.exec(link.trim());
  return match ? match[1] : null;
}

const LINK_STORAGE_KEY = "sagax.appLink";

function sessionStore(): Pick<Storage, "getItem" | "setItem" | "removeItem"> | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/** Keep an installed app's link through a sign-in. Never throws. */
export function rememberAppLink(link: string, now = Date.now()): void {
  if (!appIdOfLink(link)) return;
  try {
    sessionStore()?.setItem(LINK_STORAGE_KEY, JSON.stringify({ link: link.trim(), at: now }));
  } catch {
    /* storage blocked: the app opens from its entry once signed in */
  }
}

/** The link a sign-in kept, read once; null when none, stale or not an app's. */
export function takeRememberedAppLink(now = Date.now()): string | null {
  const storage = sessionStore();
  try {
    const raw = storage?.getItem(LINK_STORAGE_KEY);
    storage?.removeItem(LINK_STORAGE_KEY);
    const kept = raw ? JSON.parse(raw) as { link?: unknown; at?: unknown } : null;
    if (!kept || typeof kept.link !== "string" || typeof kept.at !== "number") return null;
    const age = now - kept.at;
    return age >= 0 && age <= OPEN_THREAD_MAX_AGE_MS && appIdOfLink(kept.link) ? kept.link : null;
  } catch {
    return null;
  }
}

/** While the sign-in screen shows: an installed app's link is kept for after
 * the sign-in, and the window with the sign-in comes forward at once, so the
 * person sees why the app is not open yet. Returns the unsubscribe. */
export function keepAppLinkThroughSignIn(): () => void {
  const desktop = typeof window !== "undefined" ? window.ogb : undefined;
  const stop = desktop?.onChatLink?.((link) => {
    if (!appIdOfLink(link)) return;
    rememberAppLink(link);
    void desktop.installedApps?.showMain?.().catch(() => {});
  });
  return stop ?? (() => {});
}

type Bridge = NonNullable<NonNullable<Window["ogb"]>["installedApps"]>;

function bridge(): Bridge | undefined {
  return typeof window !== "undefined" ? window.ogb?.installedApps : undefined;
}

/** Whether this app can install apps on this computer. */
export function canInstallApps(): boolean {
  return bridge() !== undefined;
}

let installed: ReadonlySet<string> = new Set();
/** The entry titles on this computer, per app (#6603: a rename shows up as a
 * difference against the app's current one). */
let titles: ReadonlyMap<string, string> = new Map();
const syncing = new Set<string>();
/** The newest rename asked for per app while its rewrite runs (#6603): the
 * last one wins, and runs once the rewrite is done. */
const renaming = new Map<string, InstalledApp>();
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function set(next: ReadonlySet<string>, nextTitles: ReadonlyMap<string, string>): void {
  const sameIds = next.size === installed.size && [...next].every((id) => installed.has(id));
  installed = sameIds ? installed : next;
  titles = nextTitles;
  // only a change in what is installed re-renders: a refresh that finds the
  // same set (after a failed rewrite, #6603) never wakes a caller's effect
  if (!sameIds) for (const listener of listeners) listener();
}

/** Read again which apps have a launcher on this computer. */
export function refreshInstalledApps(): Promise<void> {
  const desktop = bridge();
  if (!desktop) return Promise.resolve();
  loading ??= desktop.list()
    .then((answer) => { if (Array.isArray(answer)) set(new Set(answer.map((app) => app.appId)), new Map(answer.map((app) => [app.appId, app.title]))); })
    .catch(() => {})
    .finally(() => { loading = null; });
  return loading;
}

function errorOf(answer: unknown): string | null {
  return answer && typeof answer === "object" && "error" in answer ? String((answer as { error: unknown }).error) : null;
}

/** Install the app on this computer, or remove its launcher. Resolves the
 * error, or null when it was done. The install sends the app's own drawn
 * letter icon (#6603) when the page can draw it; the desktop app writes it
 * into the entry, and falls back to this application's icon when it cannot. */
export async function setAppInstalled(app: InstalledApp, on: boolean): Promise<string | null> {
  const desktop = bridge();
  if (!desktop || !APP_ID.test(app.appId)) return "unavailable";
  try {
    const images = on ? drawAppEntryIconImages({ appId: app.appId, title: app.title, platform: window.ogb?.platform ?? "" }) : null;
    const answer = on ? await desktop.install({ ...app, images: images ?? undefined }) : await desktop.uninstall({ appId: app.appId });
    const error = errorOf(answer);
    if (error) return error;
  } catch (cause) {
    return cause instanceof Error ? cause.message : String(cause);
  } finally {
    await refreshInstalledApps();
  }
  return null;
}

/** Whether this app's entry on this computer already carries its current
 * name (#6603): the launcher name the title gets, or the collision name the
 * entry really got when another program took that first (the launchers write
 * `name (id6)`, launcher-name.mjs). A name read back by list() matches the
 * one installed, suffix included, so a suffixed entry is never installed
 * again. */
function entryCarriesTitle(app: InstalledApp): boolean {
  const onDisk = titles.get(app.appId);
  if (onDisk === undefined) return false;
  const platform = typeof window !== "undefined" ? window.ogb?.platform : "";
  const name = (platform === "win32" ? windowsLauncherName : launcherName)(app.title);
  return onDisk === name || onDisk === collideLauncherName(name, app.appId);
}

/** A rename while the app is installed rewrites its entry (#6603): when the
 * launcher's title no longer matches the app's current one (Windows drops
 * more characters than macOS), the app is installed again under the new
 * name, which also redraws its letter icon. A rename asked for while a
 * rewrite runs is kept and runs after it, so the entry ends on the newest
 * name even when set() stays quiet (the installed set did not change). */
export function syncInstalledAppName(app: InstalledApp): Promise<void> {
  if (!APP_ID.test(app.appId) || !installed.has(app.appId) || entryCarriesTitle(app)) return Promise.resolve();
  renaming.set(app.appId, app);
  // one rewrite at a time per app: a failed one waits for the next call
  if (syncing.has(app.appId)) return Promise.resolve();
  syncing.add(app.appId);
  const step = async (): Promise<void> => {
    const target = renaming.get(app.appId);
    renaming.delete(app.appId);
    if (target && installed.has(target.appId) && !entryCarriesTitle(target)) await setAppInstalled(target, true);
    // the newest rename that came in during the rewrite runs next
    if (renaming.has(app.appId)) await step();
  };
  return step().finally(() => syncing.delete(app.appId));
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const snapshot = () => installed;

/** The apps installed on this computer, read once per mount; null where
 * this app cannot install apps (the option is not shown). */
export function useInstalledApps(): ReadonlySet<string> | null {
  const [available] = useState(canInstallApps);
  const current = useSyncExternalStore(subscribe, snapshot, snapshot);
  useEffect(() => { if (available) void refreshInstalledApps(); }, [available]);
  return available ? current : null;
}

/** Tests: nothing known installed. */
export function resetInstalledApps(): void {
  loading = null;
  syncing.clear();
  renaming.clear();
  set(new Set(), new Map());
}
