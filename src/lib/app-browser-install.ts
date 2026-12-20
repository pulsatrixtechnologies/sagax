// The browser's own install, on the web (#6606): "Install on this computer"
// for a person on the web asks the browser, whose beforeinstallprompt is the
// app's own install. The app's window links its own manifest
// (shared/app-web-manifest.ts, read from GET /api/pages/:id/manifest), so the
// browser's install names the app and the installed window opens on the app.
// A browser that never offered an install (no beforeinstallprompt) is not
// offered the action. Where the desktop app can install an app
// (src/lib/installed-apps.ts) that stays the way. Uninstalling is the
// browser's own.

/** What a browser's install prompt is (#6606): the part Sagax uses. */
export interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

/** The browser's install of one window: whether the browser has offered one
 * (beforeinstallprompt came) and the run of it. Pure of any app: it watches
 * one event target and reads nothing of the app. */
export function watchBrowserInstall(target: EventTarget): { available(): boolean; subscribe(listener: () => void): () => void; install(): Promise<"accepted" | "dismissed" | null>; stop(): void } {
  let prompt: InstallPromptEvent | null = null;
  const listeners = new Set<() => void>();
  const emit = () => { for (const listener of listeners) listener(); };
  const listener = (event: Event) => {
    event.preventDefault();
    prompt = event as InstallPromptEvent;
    emit();
  };
  target.addEventListener("beforeinstallprompt", listener);
  return {
    available: () => prompt !== null,
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    async install() {
      if (!prompt) return null;
      const asked = prompt.prompt();
      const { outcome } = await prompt.userChoice.catch(() => ({ outcome: "dismissed" as const }));
      await asked.catch(() => undefined);
      return outcome;
    },
    stop() { target.removeEventListener("beforeinstallprompt", listener); },
  };
}

/** The address the browser reads one app's manifest from: one address on
 * every host. Pure. */
export function appManifestPath(appId: string): string {
  return `/api/pages/${encodeURIComponent(appId)}/manifest`;
}

/** The link tag of an app's manifest in a document, or null when there is no
 * app (the product's own manifest stays the only one). Pure. */
export function appManifestLink(document: Pick<Document, "createElement">, appId: string | null): HTMLLinkElement | null {
  if (appId === null) return null;
  const link = document.createElement("link");
  link.rel = "manifest";
  link.href = appManifestPath(appId);
  return link;
}

/** Whether this browser has one app installed: its installed window opens
 * on the app, and an installed app asks no more (#6606). False where the
 * browser cannot say. Pure. */
export function hasBrowserInstall(appId: string): boolean {
  const apps = (navigator as Navigator & { getApps?(): { id: string }[] }).getApps?.();
  return Array.isArray(apps) && apps.some((app) => typeof app.id === "string" && app.id.includes(encodeURIComponent(appId)));
}

