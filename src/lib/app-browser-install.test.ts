// "Install on this computer" on the web (#6606): the browser's own install.
// The action shows only where the browser offered one (beforeinstallprompt
// came), or already has the app; running it runs that prompt, so the browser's
// install names the app. Uninstalling is the browser's own: an installed app
// asks no more. The desktop app's way (#6601) stays the way.
import { afterEach, describe, expect, it, vi } from "vitest";

import { hasBrowserInstall, watchBrowserInstall, type InstallPromptEvent } from "@/lib/app-browser-install";
import { installApp, installWhere } from "@/lib/browser-app-install";

afterEach(() => vi.unstubAllGlobals());

/** A browser beforeinstallprompt as a target: fires one prompt. */
function promptTarget(): { target: EventTarget; fire(): InstallPromptEvent } {
  let prompt: InstallPromptEvent | null = null;
  const target = new EventTarget();
  return {
    target,
    fire() {
      prompt = new Event("beforeinstallprompt", { cancelable: true }) as InstallPromptEvent;
      prompt.prompt = vi.fn(async () => undefined);
      prompt.userChoice = Promise.resolve({ outcome: "accepted" as const });
      target.dispatchEvent(prompt);
      return prompt;
    },
  };
}

describe("the browser's install, per app (#6606)", () => {
  it("runs the prompt the browser offered and says what the browser decided", async () => {
    const browser = promptTarget();
    const watch = watchBrowserInstall(browser.target);
    expect(watch.available()).toBe(false);
    const prompt = browser.fire();
    expect(watch.available()).toBe(true);
    await expect(watch.install()).resolves.toBe("accepted");
    expect(prompt.prompt).toHaveBeenCalledOnce();
    watch.stop();
  });

  it("shows the action only where the browser offered one, or has the app; the desktop app stays its own way", () => {
    const browser = promptTarget();
    const watch = watchBrowserInstall(browser.target);
    expect(installWhere(null, { offered: false, installed: () => false }, "pg_notes12345")).toBeNull();
    expect(installWhere(null, { offered: false, installed: () => true }, "pg_notes12345")).toBe("browser");
    browser.fire();
    expect(installWhere(null, { offered: watch.available(), installed: () => false }, "pg_notes12345")).toBe("browser");
    // where the desktop app installs apps, the browser never enters
    expect(installWhere(new Set(["pg_notes12345"]), { offered: false, installed: () => false }, "pg_notes12345")).toBe("desktop");
    watch.stop();
  });

  it("asks the desktop app where it installs, and the browser where it offered one, and nothing elsewhere", async () => {
    const desktopInstall = vi.fn(async () => ({ appId: "pg_notes12345", title: "Notes" }));
    const desktopUninstall = vi.fn(async () => true);
    vi.stubGlobal("window", { ogb: { installedApps: { list: async () => [], install: desktopInstall, uninstall: desktopUninstall } } });
    await expect(installApp("pg_notes12345", "Notes", true, async () => "accepted")).resolves.toBeNull();
    expect(desktopInstall).toHaveBeenCalledWith({ appId: "pg_notes12345", title: "Notes" });
    await expect(installApp("pg_notes12345", "Notes", false, async () => "accepted")).resolves.toBeNull();
    expect(desktopUninstall).toHaveBeenCalledWith({ appId: "pg_notes12345" });
    vi.unstubAllGlobals();
    const browser = promptTarget();
    const watch = watchBrowserInstall(browser.target);
    const prompt = browser.fire();
    await expect(installApp("pg_notes12345", "Notes", true, watch.install)).resolves.toBeNull();
    expect(prompt.prompt).toHaveBeenCalledOnce();
    // a browser that offered nothing cannot install
    const quiet = new EventTarget();
    await expect(installApp("pg_notes12345", "Notes", true, watchBrowserInstall(quiet).install)).resolves.toBe("unavailable");
    watch.stop();
  });

  it("says whether this browser has the app installed", () => {
    const navigator = globalThis.navigator as Navigator & { getApps?(): unknown };
    const apps = navigator.getApps;
    try {
      Object.defineProperty(navigator, "getApps", { value: () => [{ id: "/apps/pg_notes12345" }], configurable: true });
      expect(hasBrowserInstall("pg_notes12345")).toBe(true);
      expect(hasBrowserInstall("pg_other54321")).toBe(false);
      Object.defineProperty(navigator, "getApps", { value: undefined, configurable: true });
      expect(hasBrowserInstall("pg_notes12345")).toBe(false);
    } finally {
      if (apps) Object.defineProperty(navigator, "getApps", { value: apps, configurable: true });
      else delete (navigator as { getApps?: unknown }).getApps;
    }
  });
});