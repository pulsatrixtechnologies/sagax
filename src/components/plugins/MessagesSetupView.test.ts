// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/mac-messages-setup", () => ({
  loadMessagesSetup: vi.fn(async () => ({
    available: true,
    onThisMac: true,
    useMessages: false,
    permissions: { fullDiskAccess: "denied", automation: "notAsked" },
  })),
  openMessagesPermissionPane: vi.fn(async () => {}),
  askMessagesAutomation: vi.fn(async () => ({
    available: true,
    onThisMac: true,
    useMessages: false,
    permissions: { fullDiskAccess: "granted", automation: "granted" },
  })),
  automationAction: (state: string) => (state === "granted" || state === "unsupported" ? null : state === "denied" ? "openSettings" : "ask"),
  permissionTone: (state: string) => (state === "granted" ? "ok" : state === "denied" ? "warn" : "muted"),
  setMessagesEnabled: vi.fn(async (useMessages: boolean) => ({
    available: true,
    onThisMac: true,
    useMessages,
    permissions: { fullDiskAccess: "granted", automation: "granted" },
  })),
  testMessagesSetup: vi.fn(async () => ({ conversationCount: 2, names: ["Ada Example", "Bea Example"] })),
}));

vi.mock("@/lib/mac-apps-setup", () => ({
  attachMessagesActions: async (status: unknown) => status,
  openMacAppPermissionPane: vi.fn(async () => {}),
}));

vi.mock("@/lib/i18n", () => ({
  t: (key: string, vars?: Record<string, string | number>) => {
    if (vars?.count != null) return `${key}:${vars.count}`;
    return key;
  },
}));

import { askMessagesAutomation, loadMessagesSetup, openMessagesPermissionPane, setMessagesEnabled, testMessagesSetup } from "@/lib/mac-messages-setup";
import { MessagesSetupView } from "./MessagesSetupView";
import { MacAppsInstalledSection } from "./MacAppsView";

describe("Mac Messages setup surface", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders the Installed Mac section", () => {
    const html = renderToStaticMarkup(createElement(MacAppsInstalledSection, {
      status: {
        available: true,
        onThisMac: true,
        apps: [
          { id: "messages", enabled: true, permissions: { automation: "granted", fullDiskAccess: "granted" } },
          { id: "mail", enabled: false, permissions: { automation: "notAsked" } },
          { id: "calendar", enabled: false, permissions: { automation: "notAsked" } },
          { id: "contacts", enabled: false, permissions: { automation: "notAsked" } },
          { id: "reminders", enabled: false, permissions: { automation: "notAsked" } },
          { id: "notes", enabled: false, permissions: { automation: "notAsked" } },
        ],
      },
      onOpen: () => {},
    }));
    expect(html).toContain("data-plugins-mac");
    // one row per Apple app
    for (const app of ["messages", "mail", "calendar", "contacts", "reminders", "notes"]) expect(html).toContain(`data-mac-app="${app}"`);
    // no "See all" to a page with the same one row (#2104)
    expect(html).not.toContain("connectApps.mac.seeAll");
    // [M-20261211-003, D-20261206-088] was the row's "On for your bots" line: the reference's row says what
    // the app does, and "✓ Connected" at its right while it is on ("Open settings" while it is off)
    expect(html).toMatch(/data-mac-app-row="messages"[\s\S]*?connectApps.mac.messages.readTitle[\s\S]*?data-connected-tag="quiet"/);
    expect(html).toMatch(/data-mac-app-row="mail"[\s\S]*?data-mac-app-settings="mail"/);
  });

  it("renders setup shell with loading then steps markers in markup contract", () => {
    // SSR first paint is the loading shell (effects do not run in renderToStaticMarkup).
    const html = renderToStaticMarkup(createElement(MessagesSetupView, {
      onBack: () => {},
      trail: [{ label: "Mac", onSelect: () => {} }],
    }));
    expect(html).toContain('data-messages-setup=""');
    expect(html).toContain("connectApps.mac.messages.loading");
  });

  // #2080 L1/L3: the Settings > Bot > Bots' computer "Messages" shortcut is gone; this
  // setup holds the same switch (the same /api/messages useMessages).
  it("holds the switch that lets the bots use Messages", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => { root.render(createElement(MessagesSetupView, { onBack: () => {}, trail: [] })); });
    for (let i = 0; i < 4; i += 1) await act(async () => { await Promise.resolve(); });
    const step = host.querySelector<HTMLElement>('[data-messages-step="enable"]')!;
    expect(step, "the enable step").not.toBeNull();
    expect(step.textContent).toContain("connectApps.mac.messages.enable");
    expect(host.textContent).toContain("connectApps.mac.messages.readTitle");
    // [M-20261211-003, D-20261206-088] was the switch: the Access card's Connect, the switch's words its name
    const toggle = step.querySelector<HTMLElement>("[data-mac-app-access]")!;
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    await act(async () => { toggle.click(); });
    expect(setMessagesEnabled).toHaveBeenCalledWith(true);
    act(() => root.unmount());
    host.remove();
  });

  it("lists the Messages actions this Mac offers and parks the rest under Full Disk Access", async () => {
    vi.mocked(loadMessagesSetup).mockResolvedValueOnce({
      available: true,
      onThisMac: true,
      useMessages: false,
      permissions: { fullDiskAccess: "denied", automation: "granted" },
      actions: [
        { tool: "mac_messages_read", kind: "read", needs: "fullDiskAccess", granted: false },
        { tool: "mac_messages_send", kind: "send", needs: "automation", granted: true },
      ],
    } as Awaited<ReturnType<typeof loadMessagesSetup>>);
    const { host, done } = await mountSetup();
    expect(host.querySelector("[data-mac-app-actions]")?.textContent).toContain("connectApps.mac.action.mac_messages_send");
    expect(host.querySelector("[data-mac-app-actions]")?.textContent).not.toContain("mac_messages_read");
    const disk = host.querySelector('[data-messages-step="fullDiskAccess"]');
    expect(disk?.textContent).toContain("connectApps.mac.grantAdds");
    expect(disk?.textContent).toContain("connectApps.mac.action.mac_messages_read");
    expect(host.querySelector('[data-messages-step="automation"] [data-mac-app-grant-adds]')).toBeNull();
    expect(host.textContent).not.toContain("connectApps.mac.messages.readTitle");
    done();
  });

  // The blank page (2026-11-06): on an organization server /api/messages
  // answers 404 messages_not_on_this_mac; the page now says so, with Retry.
  it("never stays blank when the setup cannot load", async () => {
    vi.mocked(loadMessagesSetup).mockRejectedValueOnce(new Error("connectApps.mac.notOnThisMac"));
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => { root.render(createElement(MessagesSetupView, { onBack: () => {}, trail: [] })); });
    for (let i = 0; i < 4; i += 1) await act(async () => { await Promise.resolve(); });
    const block = host.querySelector<HTMLElement>("[data-messages-load-error]");
    expect(block, "the load error").not.toBeNull();
    expect(block!.querySelector('[role="alert"]')?.textContent).toContain("connectApps.mac.notOnThisMac");
    expect(block!.textContent).toContain("connectApps.mac.retry");
    act(() => root.unmount());
    host.remove();
  });
  async function mountSetup() {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => { root.render(createElement(MessagesSetupView, { onBack: () => {}, trail: [] })); });
    for (let i = 0; i < 4; i += 1) await act(async () => { await Promise.resolve(); });
    return { host, done: () => { act(() => root.unmount()); host.remove(); } };
  }

  // Automation stayed "Not asked yet" with only Open System Settings: macOS
  // lists nothing to turn on until Sagax asks once (2026-11-06).
  it("asks macOS for Automation when it was never asked", async () => {
    const { host, done } = await mountSetup();
    const ask = host.querySelector<HTMLElement>("[data-messages-ask-automation]");
    expect(ask, "the Ask for access button").not.toBeNull();
    expect(host.querySelector("[data-messages-open-automation]")).toBeNull();
    await act(async () => { ask!.click(); });
    for (let i = 0; i < 4; i += 1) await act(async () => { await Promise.resolve(); });
    expect(askMessagesAutomation).toHaveBeenCalledTimes(1);
    expect(host.querySelector("[data-messages-ask-automation]")).toBeNull();
    done();
  });

  it("sends a refusal to System Settings, Automation", async () => {
    vi.mocked(loadMessagesSetup).mockResolvedValueOnce({
      available: true,
      onThisMac: true,
      useMessages: false,
      permissions: { fullDiskAccess: "granted", automation: "denied" },
    } as Awaited<ReturnType<typeof loadMessagesSetup>>);
    const { host, done } = await mountSetup();
    expect(host.querySelector("[data-messages-ask-automation]")).toBeNull();
    expect(host.querySelector("[data-messages-automation-denied]")?.textContent).toContain("connectApps.mac.deniedHelp");
    await act(async () => { host.querySelector<HTMLElement>("[data-messages-open-automation]")!.click(); });
    expect(openMessagesPermissionPane).toHaveBeenCalledWith("automation");
    done();
  });

  it("shows why Test a read failed instead of a bare red mark", async () => {
    vi.mocked(testMessagesSetup).mockRejectedValueOnce(new Error("Messages could not be read from chat.db: boom"));
    vi.mocked(loadMessagesSetup).mockResolvedValue({
      available: true,
      onThisMac: true,
      useMessages: false,
      permissions: { fullDiskAccess: "granted", automation: "granted" },
    } as Awaited<ReturnType<typeof loadMessagesSetup>>);
    const { host, done } = await mountSetup();
    await act(async () => { host.querySelector<HTMLElement>("[data-messages-test]")!.click(); });
    for (let i = 0; i < 4; i += 1) await act(async () => { await Promise.resolve(); });
    const err = host.querySelector<HTMLElement>("[data-messages-test-error]");
    expect(err, "the read error").not.toBeNull();
    expect(err!.getAttribute("role")).toBe("alert");
    done();
  });
});
