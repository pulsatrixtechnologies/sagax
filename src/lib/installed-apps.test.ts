// #6601: an installed app's link names one app, and the list of apps
// installed here comes from this computer's desktop app only.
import { afterEach, describe, expect, it, vi } from "vitest";

import { appIdOfLink, canInstallApps, keepAppLinkThroughSignIn, refreshInstalledApps, rememberAppLink, resetInstalledApps, setAppInstalled, syncInstalledAppName, takeRememberedAppLink } from "./installed-apps";

afterEach(() => { vi.unstubAllGlobals(); resetInstalledApps(); });

describe("installed apps", () => {
  it("reads the app an installed app's link names, and nothing else", () => {
    expect(appIdOfLink("sagax://page/Rk3_x-9QpZ")).toBe("Rk3_x-9QpZ");
    expect(appIdOfLink(" SAGAX://page/Rk3_x-9QpZ/ ")).toBe("Rk3_x-9QpZ");
    for (const other of ["sagax://page/Rk3_x-9QpZ?token=x", "sagax://page/short", "sagax://bot/Rk3_x-9QpZ", "sagax://thread/abc?bot=def", "https://example.com/page/Rk3_x-9QpZ"]) {
      expect(appIdOfLink(other)).toBeNull();
    }
  });

  it("is not offered without the desktop app's bridge", async () => {
    vi.stubGlobal("window", {});
    expect(canInstallApps()).toBe(false);
    expect(await setAppInstalled({ appId: "Rk3_x-9QpZ", title: "Sales" }, true)).toBe("unavailable");
  });

  it("installs and uninstalls through the bridge, and says what failed", async () => {
    const install = vi.fn(async (app: { appId: string; title: string }) => app);
    const uninstall = vi.fn(async () => ({ error: "busy" }));
    const list = vi.fn(async () => [{ appId: "Rk3_x-9QpZ", title: "Sales" }]);
    vi.stubGlobal("window", { ogb: { installedApps: { list, install, uninstall } } });
    expect(canInstallApps()).toBe(true);
    expect(await setAppInstalled({ appId: "Rk3_x-9QpZ", title: "Sales" }, true)).toBeNull();
    expect(install).toHaveBeenCalledWith({ appId: "Rk3_x-9QpZ", title: "Sales" });
    expect(await setAppInstalled({ appId: "Rk3_x-9QpZ", title: "Sales" }, false)).toBe("busy");
    expect(await setAppInstalled({ appId: "bad id", title: "Sales" }, true)).toBe("unavailable");
    await refreshInstalledApps();
    expect(list).toHaveBeenCalled();
  });

  it("syncs a rename once, on the newest title, and leaves a taken name alone (#6603)", async () => {
    let onDisk = "First";
    let calls = 0;
    let releaseInstall: (() => void) | undefined;
    const install = vi.fn((app: { appId: string; title: string }) => {
      calls += 1;
      // the first rewrite is held open: a rename asked for while it runs waits for it
      if (calls === 1) return new Promise((resolve) => { releaseInstall = () => resolve(app); });
      return Promise.resolve(app);
    });
    const list = vi.fn(async () => [{ appId: "Rk3_x-9QpZ", title: onDisk }]);
    vi.stubGlobal("window", { ogb: { installedApps: { list, install, uninstall: vi.fn(async () => ({})) } } });
    await refreshInstalledApps();
    // a name another program took got the app's short id (#6603): the entry
    // really carries that name, so it is never installed again
    onDisk = "Sales (Rk3_x-)";
    await refreshInstalledApps();
    await syncInstalledAppName({ appId: "Rk3_x-9QpZ", title: "Sales" });
    expect(install).not.toHaveBeenCalled();
    // a rename rewrites once, ending on the newest title asked while it ran
    onDisk = "First";
    await refreshInstalledApps();
    const running = syncInstalledAppName({ appId: "Rk3_x-9QpZ", title: "Latest" });
    expect(typeof releaseInstall).toBe("function");
    const queued = syncInstalledAppName({ appId: "Rk3_x-9QpZ", title: "Second" });
    releaseInstall?.();
    await Promise.all([running, queued]);
    expect(install).toHaveBeenCalledTimes(2);
    expect(install.mock.calls[1][0].title).toBe("Second");
    // the entry now carries the newest name: nothing more is installed
    onDisk = "Second";
    await refreshInstalledApps();
    await syncInstalledAppName({ appId: "Rk3_x-9QpZ", title: "Second" });
    expect(install).toHaveBeenCalledTimes(2);
  });

  it("keeps an app's link through the sign-in and shows the sign-in at once (#6602)", () => {
    const kept = new Map<string, string>();
    vi.stubGlobal("sessionStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value), removeItem: (key: string) => kept.delete(key) });
    let deliver: ((link: string) => void) | undefined;
    const showMain = vi.fn(async () => true);
    vi.stubGlobal("window", { ogb: { onChatLink: (cb: (link: string) => void) => { deliver = cb; return () => {}; }, installedApps: { showMain } } });
    keepAppLinkThroughSignIn();
    deliver!("sagax://bot/scout");
    expect(showMain).not.toHaveBeenCalled();
    expect(kept.size).toBe(0);
    deliver!("sagax://page/Rk3_x-9QpZ");
    expect(showMain).toHaveBeenCalledTimes(1);
    expect(takeRememberedAppLink()).toBe("sagax://page/Rk3_x-9QpZ");
    // read once
    expect(takeRememberedAppLink()).toBeNull();
  });

  it("drops a kept link that is stale or not an app's", () => {
    const kept = new Map<string, string>();
    vi.stubGlobal("sessionStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value), removeItem: (key: string) => kept.delete(key) });
    rememberAppLink("sagax://page/Rk3_x-9QpZ", 1_000);
    expect(takeRememberedAppLink(1_000 + 16 * 60_000)).toBeNull();
    rememberAppLink("sagax://thread/abc?bot=def", 1_000);
    expect(takeRememberedAppLink(1_000)).toBeNull();
    kept.set("sagax.appLink", JSON.stringify({ link: "sagax://page/Rk3_x-9QpZ?token=x", at: 1_000 }));
    expect(takeRememberedAppLink(1_000)).toBeNull();
  });
});
