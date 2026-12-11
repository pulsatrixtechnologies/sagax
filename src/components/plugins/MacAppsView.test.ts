// @vitest-environment happy-dom
// This Mac uses the same card grid as the neighbouring Installed sections (#2948, 2026-11-08).
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/i18n", () => ({ t: (key: string) => key }));

import { MAC_APP_SETUP_IDS } from "../../../shared/mac-apps-setup.ts";
import { MacAppsInstalledSection } from "./MacAppsView";
import { CARD_GRID, PLUGINS } from "./plugins-style";

describe("MacAppsInstalledSection", () => {
  it("renders its rows as the shared cards in the shared CARD_GRID", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(createElement(MacAppsInstalledSection, { status: null, onOpen: () => {} }));
    });
    const list = host.querySelector("[data-plugins-mac] ul");
    expect(list?.className.split(" ")).toEqual(expect.arrayContaining(CARD_GRID.split(" ")));
    // the reference's two columns of rows, one when the list is under 560px (#4097)
    expect(list?.className).toContain("grid-cols-2");
    expect(list?.className).not.toContain("auto-fill");
    // a row's grey line wraps on whole words, never cut by an ellipsis mid-word (#4097)
    expect(PLUGINS.rowSub).not.toContain("truncate");
    expect(PLUGINS.rowSub).toContain("line-clamp-2");
    // [M-20261211-003, D-20261206-088] was "each row keeps its chevron and fills its card": the reference's
    // row (a borderless rounded row) opens its page, and its action at the right says what to do
    expect(host.querySelector("[data-mac-app-row]")?.className).toContain("rounded-2xl");
    expect(host.querySelector("[data-mac-app]")?.className).toContain("flex-1");
    expect(host.querySelectorAll("[data-mac-app-settings]").length).toBe(MAC_APP_SETUP_IDS.length);
    expect(host.querySelectorAll("[data-mac-app]").length).toBe(MAC_APP_SETUP_IDS.length);
    await act(async () => root.unmount());
    host.remove();
  });
});

describe("[M-20261211-003] This Mac's rows and the Mac chip's footer", () => {
  it("says Connected or Open settings at each row's right, and leads to the other devices", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const onOpen = vi.fn();
    const onDevices = vi.fn();
    const status = { available: true, onThisMac: true, apps: MAC_APP_SETUP_IDS.map((id) => ({ id, enabled: id === "notes", permissions: { automation: "granted" as const } })) };
    await act(async () => { root.render(createElement(MacAppsInstalledSection, { status, onOpen, onDevices, variant: "manage" })); });
    expect(host.querySelector('[data-mac-app-row="notes"] [data-connected-tag="green"]')).not.toBeNull();
    const settings = host.querySelector<HTMLButtonElement>('[data-mac-app-settings="mail"]')!;
    await act(async () => settings.click());
    expect(onOpen).toHaveBeenCalledWith("mail");
    expect(host.querySelector("[data-mac-other-devices]")?.textContent).toContain("connectApps.mac.manageDevices");
    await act(async () => host.querySelector<HTMLButtonElement>("[data-mac-manage-devices]")!.click());
    expect(onDevices).toHaveBeenCalledTimes(1);
    await act(async () => root.unmount());
    host.remove();
  });
});
