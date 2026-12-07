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
// does not show it. Where the desktop app has no launcher yet (Windows,
// Linux, the web, iPhone) the bridge is absent and the option is not shown.
import { useEffect, useState, useSyncExternalStore } from "react";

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

type Bridge = NonNullable<NonNullable<Window["ogb"]>["installedApps"]>;

function bridge(): Bridge | undefined {
  return typeof window !== "undefined" ? window.ogb?.installedApps : undefined;
}

/** Whether this app can install apps on this computer. */
export function canInstallApps(): boolean {
  return bridge() !== undefined;
}

let installed: ReadonlySet<string> = new Set();
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function set(next: ReadonlySet<string>): void {
  installed = next;
  for (const listener of listeners) listener();
}

/** Read again which apps have a launcher on this computer. */
export function refreshInstalledApps(): Promise<void> {
  const desktop = bridge();
  if (!desktop) return Promise.resolve();
  loading ??= desktop.list()
    .then((answer) => { if (Array.isArray(answer)) set(new Set(answer.map((app) => app.appId))); })
    .catch(() => {})
    .finally(() => { loading = null; });
  return loading;
}

function errorOf(answer: unknown): string | null {
  return answer && typeof answer === "object" && "error" in answer ? String((answer as { error: unknown }).error) : null;
}

/** Install the app on this computer, or remove its launcher. Resolves the
 * error, or null when it was done. */
export async function setAppInstalled(app: InstalledApp, on: boolean): Promise<string | null> {
  const desktop = bridge();
  if (!desktop || !APP_ID.test(app.appId)) return "unavailable";
  try {
    const answer = on ? await desktop.install(app) : await desktop.uninstall({ appId: app.appId });
    const error = errorOf(answer);
    if (error) return error;
  } catch (cause) {
    return cause instanceof Error ? cause.message : String(cause);
  } finally {
    await refreshInstalledApps();
  }
  return null;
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
  set(new Set());
}
