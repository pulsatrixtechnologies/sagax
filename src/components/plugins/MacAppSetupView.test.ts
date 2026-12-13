// @vitest-environment happy-dom
// One setup page per Apple app: loading, then the steps, or a readable error
// with Retry; never a blank page (2026-11-06).
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

const status = {
  available: true,
  onThisMac: true,
  apps: [{ id: "calendar", enabled: false, permissions: { automation: "notAsked" } }],
};
vi.mock("@/lib/mac-apps-setup", () => ({
  loadMacApps: vi.fn(async () => status),
  setMacAppEnabled: vi.fn(async (_app: string, enabled: boolean) => ({ ...status, apps: [{ ...status.apps[0], enabled }] })),
  testMacApp: vi.fn(async () => ({ ok: true, count: 3, names: ["Work", "Home", "Family"] })),
  openMacAppPermissionPane: vi.fn(async () => {}),
  askMacAppAutomation: vi.fn(async () => ({ ...status, apps: [{ ...status.apps[0], permissions: { automation: "granted" } }] })),
}));
vi.mock("@/lib/i18n", () => ({
  t: (key: string, vars?: Record<string, string | number>) => (vars?.count != null ? `${key}:${vars.count}` : key),
}));

import { askMacAppAutomation, loadMacApps, openMacAppPermissionPane, setMacAppEnabled, testMacApp } from "@/lib/mac-apps-setup";
import { MacAppSetupView } from "./MacAppSetupView";

async function mount() {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => { root.render(createElement(MacAppSetupView, { app: "calendar", onBack: () => {}, trail: [] })); });
  for (let i = 0; i < 4; i += 1) await act(async () => { await Promise.resolve(); });
  return { host, done: () => { act(() => root.unmount()); host.remove(); } };
}

describe("Apple app setup page", () => {
  it("shows the permission, the test and the switch", async () => {
    const { host, done } = await mount();
    expect(host.querySelector('[data-mac-app-step="automation"]')).not.toBeNull();
    await act(async () => { host.querySelector<HTMLElement>("[data-mac-app-test]")!.click(); });
    expect(testMacApp).toHaveBeenCalledWith("calendar");
    expect(host.querySelector("[data-mac-app-test-result]")?.textContent).toContain("testResultMany:3");
    // [M-20261211-003, D-20261206-088] was the switch: the reference's Access card turns it on with Connect
    // (Connected and Disconnect once on). Connect keeps the switch's words as its name; Disconnect is
    // named Disconnect, the words it shows.
    const toggle = host.querySelector<HTMLElement>('[data-mac-app-step="enable"] [data-mac-app-access]')!;
    expect(toggle.getAttribute("data-mac-app-access")).toBe("connect");
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(toggle.getAttribute("aria-label")).toBe("connectApps.mac.app.enable");
    await act(async () => { toggle.click(); });
    expect(setMacAppEnabled).toHaveBeenCalledWith("calendar", true);
    expect(host.querySelector<HTMLElement>('[data-mac-app-access="disconnect"]')?.getAttribute("aria-label")).toBe("connectApps.mac.disconnect");
    done();
  });

  it("says why it could not load, with Retry, instead of an empty page", async () => {
    vi.mocked(loadMacApps).mockRejectedValueOnce(new Error("connectApps.mac.notOnThisMac"));
    const { host, done } = await mount();
    const block = host.querySelector<HTMLElement>("[data-mac-app-load-error]");
    expect(block).not.toBeNull();
    expect(block!.textContent).toContain("connectApps.mac.notOnThisMac");
    await act(async () => { block!.querySelector<HTMLElement>("button")!.click(); });
    for (let i = 0; i < 4; i += 1) await act(async () => { await Promise.resolve(); });
    expect(host.querySelector('[data-mac-app-step="automation"]')).not.toBeNull();
    done();
  });
  // Same Automation path as Messages: ask once, then a refusal opens Settings (2026-11-06).
  it("asks macOS for Automation when it was never asked", async () => {
    const { host, done } = await mount();
    const ask = host.querySelector<HTMLElement>("[data-mac-app-ask-automation]");
    expect(ask, "the Ask for access button").not.toBeNull();
    await act(async () => { ask!.click(); });
    for (let i = 0; i < 4; i += 1) await act(async () => { await Promise.resolve(); });
    expect(askMacAppAutomation).toHaveBeenCalledWith("calendar");
    expect(host.querySelector("[data-mac-app-ask-automation]")).toBeNull();
    done();
  });

  it("sends a refusal to System Settings, Automation", async () => {
    vi.mocked(loadMacApps).mockResolvedValueOnce({ ...status, apps: [{ ...status.apps[0], permissions: { automation: "denied" } }] } as Awaited<ReturnType<typeof loadMacApps>>);
    const { host, done } = await mount();
    expect(host.querySelector("[data-mac-app-ask-automation]")).toBeNull();
    expect(host.querySelector("[data-mac-app-automation-denied]")).not.toBeNull();
    await act(async () => { host.querySelector<HTMLElement>("[data-mac-app-open-automation]")!.click(); });
    expect(openMacAppPermissionPane).toHaveBeenCalledWith("automation");
    done();
  });

  it("lists what this Mac offers and parks the rest under the missing permission", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(createElement(MacAppSetupView, {
        app: "mail",
        onBack: () => {},
        trail: [],
        initial: {
          available: true,
          onThisMac: true,
          apps: [{
            id: "mail",
            enabled: false,
            permissions: { automation: "granted" },
            actions: [
              { tool: "mac_mail_search", kind: "read", needs: "automation", granted: true },
              { tool: "mac_contacts_read", kind: "read", needs: "contacts", granted: false },
            ],
          }],
        },
      }));
    });
    expect(host.querySelector("[data-mac-app-actions]")?.textContent).toContain("connectApps.mac.action.mac_mail_search");
    expect(host.querySelector("[data-mac-app-actions]")?.textContent).not.toContain("mac_contacts_read");
    const contacts = host.querySelector('[data-mac-app-step="contacts"]');
    expect(contacts?.textContent).toContain("connectApps.mac.grantAdds");
    expect(contacts?.textContent).toContain("connectApps.mac.perm.contactsTitle");
    expect(contacts?.textContent).toContain("connectApps.mac.action.mac_contacts_read");
    expect(host.querySelector('[data-mac-app-step="automation"] [data-mac-app-grant-adds]')).toBeNull();
    expect(host.textContent).not.toContain("connectApps.mac.mail.readTitle");
    await act(async () => { contacts!.querySelector<HTMLElement>("[data-mac-app-open-permission]")!.click(); });
    expect(openMacAppPermissionPane).toHaveBeenCalledWith("contacts");
    act(() => root.unmount());
    host.remove();
  });

  it("shows why the test failed", async () => {
    vi.mocked(testMacApp).mockRejectedValueOnce(new Error("Calendar returned an error"));
    const { host, done } = await mount();
    await act(async () => { host.querySelector<HTMLElement>("[data-mac-app-test]")!.click(); });
    for (let i = 0; i < 4; i += 1) await act(async () => { await Promise.resolve(); });
    expect(host.querySelector('[data-mac-app-test-error][role="alert"]')).not.toBeNull();
    done();
  });
});
