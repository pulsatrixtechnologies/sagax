// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import { phoneSettingsAction, SidebarPhoneButton } from "./SidebarPhoneButton";

describe("the sidebar phone button", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  const navigate = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    setLocale("en");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    navigate.mockClear();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  const mount = async () => {
    await act(async () => {
      root.render(createElement(SidebarPhoneButton, {
        density: "compact",
        onOpen: () => navigate(phoneSettingsAction()),
      }));
    });
  };

  it.each([true, false])("opens the Devices phone flow on its own computer with paired=%s", async (paired) => {
    const state = vi.fn(async () => ({
      enabled: true,
      devices: paired ? [{ id: "phone-1", name: "Ada mobile", lastSeenAt: 0 }] : [],
      connectedDeviceIds: [],
    }));
    vi.stubGlobal("ogb", { companion: { state } });
    await mount();

    expect(state).toHaveBeenCalledOnce();
    const button = container.querySelector("button")!;
    expect(button.getAttribute("aria-label")).toBe(paired ? "Device paired, not connected" : "Pair a device");
    expect(button.hasAttribute("data-phone-paired")).toBe(true);
    expect(button.getAttribute("data-phone-paired")).toBe(String(paired));
    act(() => button.click());
    expect(navigate).toHaveBeenCalledExactlyOnceWith({ type: "toggleAppSettings", open: true, section: "companion", phonePairing: true });
  });

  it.each([
    ["a browser", undefined],
    ["desktop on an organization server", { remoteClient: { active: true } }],
  ])("stays hidden in %s", async (_name, bridge) => {
    vi.stubGlobal("ogb", bridge);
    await mount();
    expect(container.querySelector("button")).toBeNull();
  });
});
