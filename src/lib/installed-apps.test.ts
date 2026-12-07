// #6601: an installed app's link names one app, and the list of apps
// installed here comes from this computer's desktop app only.
import { afterEach, describe, expect, it, vi } from "vitest";

import { appIdOfLink, canInstallApps, refreshInstalledApps, resetInstalledApps, setAppInstalled } from "./installed-apps";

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
});
