// @vitest-environment happy-dom
// The paired-phone row of the Devices page's one device list (#6086): the row
// carries what that phone may do back (computer view, and its browser in
// Advanced) and how to unpair it, and it names its own phone, since the same
// two labels repeat on every paired phone. A row of a device with nothing
// paired to it shows none of that.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MyDevice } from "@/lib/desktop-bridge";
import { setLocale } from "@/lib/i18n";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { MyDevicesList, pairedRowKey } = await import("./MyDevicesList");

const NOW = Date.UTC(2026, 11, 2, 12, 0, 0);
const listed: MyDevice = { key: "k3", name: "Ada mobile", kind: "phone", platform: "ios", online: true, lastSeenAt: NOW, access: null, current: false, desktopId: null };
// a phone paired to this computer the server does not know: its row of the same list
const pairedRow: MyDevice = { key: pairedRowKey("ph-2"), name: "Nimbus mini", kind: "phone", platform: "", online: true, lastSeenAt: NOW, access: null, current: false, desktopId: null };

const view = vi.fn();
const browser = vi.fn();
const removed = vi.fn();
const paired = {
  [pairedRowKey("ph-2")]: {
    view: { value: true, onChange: view },
    browser: { value: false, onChange: browser },
    onRemove: removed,
  },
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  setLocale("en");
  view.mockClear(); browser.mockClear(); removed.mockClear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

const mount = async (devices: MyDevice[], withPaired = true) => {
  await act(async () => { root.render(createElement(MyDevicesList, { devices, paired: withPaired ? paired : undefined })); });
};
const rowOf = (name: string) => [...host.querySelectorAll<HTMLElement>("[data-my-device]")].find((row) => row.querySelector("[data-my-device-name]")?.textContent === name)!;

describe("a paired phone's row", () => {
  it("offers its two switches, each named for that phone", async () => {
    await mount([listed, pairedRow]);
    const row = rowOf("Nimbus mini");
    const switches = [...row.querySelectorAll<HTMLElement>('[data-my-device-paired] [role="switch"]')];
    expect(switches).toHaveLength(2);
    expect(switches[0]!.getAttribute("aria-checked")).toBe("true");
    expect(switches[1]!.getAttribute("aria-checked")).toBe("false");
    // the visible label stays the shared one; the row adds which phone it is about
    const rows = [...row.querySelectorAll<HTMLElement>('[data-my-device-paired] [data-settings-rowkind="switch"]')];
    expect(rows[0]!.textContent).toContain("Allow computer view");
    expect(rows[0]!.textContent).toContain("Nimbus mini");
    expect(rows[1]!.querySelector(".sr-only")?.textContent?.trim()).toBe("Nimbus mini");
    // a device with nothing paired shows no switches at all
    expect(rowOf("Ada mobile").querySelector("[data-my-device-paired]")).toBeNull();
  });

  it("saves what the person changes on that phone", async () => {
    await mount([listed, pairedRow]);
    const switches = [...rowOf("Nimbus mini").querySelectorAll<HTMLElement>('[data-my-device-paired] [role="switch"]')];
    await act(async () => { switches[0]!.click(); });
    expect(view).toHaveBeenCalledWith(false);
    await act(async () => { switches[1]!.click(); });
    expect(browser).toHaveBeenCalledWith(true);
  });

  it("unpairs from the row's menu, with words that say what ends: the pairing, not the device", async () => {
    await mount([listed, pairedRow]);
    const row = rowOf("Nimbus mini");
    await act(async () => { row.querySelector<HTMLElement>("[data-my-device-more]")!.click(); });
    const items = [...row.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(items.map((item) => item.textContent)).toEqual(["Unpair from this computer"]);
    await act(async () => { items[0]!.click(); });
    expect(removed).toHaveBeenCalledTimes(1);
    expect(view).not.toHaveBeenCalled();
  });

  it("disables unpairing during a paired-phone action and enables it when the action finishes", async () => {
    const key = pairedRowKey("ph-2");
    const props = { devices: [listed, pairedRow], paired: { [key]: { ...paired[key]!, busy: true } } };
    await act(async () => { root.render(createElement(MyDevicesList, props)); });
    const row = rowOf("Nimbus mini");
    await act(async () => { row.querySelector<HTMLButtonElement>("[data-my-device-more]")!.click(); });
    const unpair = row.querySelector<HTMLButtonElement>("[data-my-device-unpair]")!;
    expect(unpair.disabled).toBe(true);
    await act(async () => { unpair.click(); });
    expect(removed).not.toHaveBeenCalled();

    await mount([listed, pairedRow]);
    expect(unpair.disabled).toBe(false);
    await act(async () => { unpair.click(); });
    expect(removed).toHaveBeenCalledTimes(1);
  });

  it("signs a device's session out from the same menu, and draws a session with no device as a row of the list", async () => {
    const ended = vi.fn();
    const browserRow = { key: "session:s-2", name: "Tablet browser", subtitle: "Chat and approvals only", kind: "session" as const, platform: "", online: false, lastSeenAt: NOW, access: null, current: false, desktopId: null };
    await act(async () => { root.render(createElement(MyDevicesList, { devices: [listed, pairedRow, browserRow], paired, signedIn: { [pairedRowKey("ph-2")]: { onSignOut: ended }, "session:s-2": { onSignOut: ended } } })); });
    const row = rowOf("Tablet browser");
    expect(row.getAttribute("data-my-device")).toBe("session");
    expect(row.textContent).toContain("Browser or app");
    expect(row.textContent).toContain("Chat and approvals only");
    await act(async () => { row.querySelector<HTMLElement>("[data-my-device-more]")!.click(); });
    expect([...row.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((item) => item.textContent)).toEqual(["Sign out"]);
    // a paired phone that also holds a session: both in its one menu
    const phone = rowOf("Nimbus mini");
    await act(async () => { phone.querySelector<HTMLElement>("[data-my-device-more]")!.click(); });
    const items = [...phone.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(items.map((item) => item.textContent)).toEqual(["Unpair from this computer", "Sign out"]);
    await act(async () => { items[1]!.click(); });
    expect(ended).toHaveBeenCalledTimes(1);
    expect(removed).not.toHaveBeenCalled();
    // a device with no session has no sign-out
    expect(rowOf("Ada mobile").querySelector("[data-my-device-more]")).toBeNull();
  });

  it("keeps the row readable in French, without a stray dash", async () => {
    setLocale("fr");
    await mount([listed, pairedRow]);
    const row = rowOf("Nimbus mini");
    expect(row.textContent).toContain("Autoriser la vue de");
    expect(row.textContent).toContain("Nimbus mini");
    expect(row.textContent).not.toMatch(/[–—]/);
    setLocale("en");
  });
});
