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
