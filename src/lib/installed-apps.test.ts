// #6601: an installed app's link names one app, and the list of apps
// installed here comes from this computer's desktop app only.
import { afterEach, describe, expect, it, vi } from "vitest";

import { appIdOfLink, canInstallApps, keepAppLinkThroughSignIn, refreshInstalledApps, rememberAppLink, resetInstalledApps, setAppInstalled, takeRememberedAppLink } from "./installed-apps";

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
