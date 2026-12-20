// "Install on this computer" on this computer, on the web (#6606) beside the
// desktop install (#6601, src/lib/installed-apps.ts): where a person installs
// an app, so the action shows only where it can work. On the desktop app it
// installs the app's launcher; on the web the browser's own install: the app's
// own window holds the browser's beforeinstallprompt (its manifest link,
// src/lib/app-browser-install.ts) and the action runs it, so the browser's
// install names the app; a browser that never offered an install is not
// offered the action. Uninstalling on the web is the browser's own.
import { useEffect, useState } from "react";
import { appManifestLink, hasBrowserInstall, watchBrowserInstall } from "@/lib/app-browser-install";
import { canInstallApps, setAppInstalled, useInstalledApps } from "@/lib/installed-apps";

/** Where "Install on this computer" can work for an app in this window
 * (#6601, #6606): "desktop" where the desktop app installs it; "browser"
 * where the browser can install it (its beforeinstallprompt came, or it has
 * the app already); null where it shows nothing. Pure. */
export function installWhere(desktop: ReadonlySet<string> | null, browser: { offered: boolean; installed(appId: string): boolean }, appId: string): "desktop" | "browser" | null {
  if (desktop !== null) return "desktop";
  return browser.offered || browser.installed(appId) ? "browser" : null;
}

/** The install state of one app in this window (#6601, #6606): "desktop" and
 * whether the desktop app has its launcher, "browser" and whether the browser
 * has the app, null where the action shows nothing. */
export function useInstallState(appId: string): { where: "desktop" | "browser" | null; installed: boolean } {
  const desktop = useInstalledApps();
  const browser = useBrowserInstall();
  const where = installWhere(desktop, browser, appId);
  return { where, installed: where === "desktop" ? desktop?.has(appId) === true : where === "browser" && browser.installed(appId) };
}

/** Link the app's manifest in an app's own window, so the browser's install
 * names the app (#6606). Returns the stop. */
export function linkAppManifest(appId: string): () => void {
  const link = appManifestLink(document, appId);
  if (!link) return () => {};
  document.head.append(link);
  return () => link.remove();
}

/** The browser's install of this window, re-read when it comes: a hook over
 * src/lib/app-browser-install.ts. `installed(appId)` says whether this
 * browser has the app installed (its installed window opens on the app). */
export function useBrowserInstall(): { offered: boolean; installed(appId: string): boolean; install(): Promise<"accepted" | "dismissed" | null> } {
  const [offered, setOffered] = useState(false);
  const [watch, setWatch] = useState<ReturnType<typeof watchBrowserInstall> | null>(null);
  useEffect(() => {
    const current = watchBrowserInstall(window);
    setWatch(current);
    const off = current.subscribe(() => setOffered(current.available()));
    setOffered(current.available());
    return () => { off(); current.stop(); };
  }, []);
  return {
    offered,
    installed: (appId) => hasBrowserInstall(appId),
    install: () => watch?.install() ?? Promise.resolve(null),
  };
}

/** Install one app on this computer, as the button of the pages page and the
 * Manage window ask it. */
export async function installApp(appId: string, title: string, on: boolean, installBrowser: () => Promise<"accepted" | "dismissed" | null>): Promise<string | null> {
  if (canInstallApps()) return setAppInstalled({ appId, title }, on);
  return (await installBrowser()) === null ? "unavailable" : null;
}
