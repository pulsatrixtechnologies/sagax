// @vitest-environment happy-dom
import { act, createElement, useReducer } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ConfirmProvider } from "@/components/ConfirmProvider";
import { MyProfileHost } from "@/components/my-profile/MyProfileHost";
import { computersFixture } from "@/gallery/my-profile-computers-fixture";
import { setLocale } from "@/lib/i18n";
import type { ProfileViewName } from "@/lib/profile-views";
import { BotEditorStore, initialState, reducer, type AppState, type Bot } from "@/state/store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fixture = computersFixture();
const commands = { flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
const mode = vi.hoisted(() => ({ organization: true, empty: false, unavailable: false }));

vi.mock("@/lib/perspicax-org", async (original) => ({
  ...(await original<typeof import("@/lib/perspicax-org")>()),
  usePerspicaxOrg: () => mode.organization ? { org: { name: "Example" }, link: { state: "ok" } } : null,
}));
vi.mock("@/components/PhoneSetupFlow", async (original) => ({
  ...(await original<typeof import("@/components/PhoneSetupFlow")>()),
  companionBridge: () => mode.organization ? null : {},
  usePhoneSetupController: () => ({
    state: { devices: [{ id: "phone", name: "Paired phone", lastSeenAt: 0, cloudDesktopAccess: false }] },
    busy: false, act: vi.fn(),
  }),
}));

function Harness({ start }: { start: AppState }) {
  const [state, dispatch] = useReducer(reducer, start);
  return createElement(BotEditorStore, {
    value: { state, dispatch, ...commands } as never,
    children: createElement(ConfirmProvider, null,
      createElement(MyProfileHost, { organization: mode.organization, onRoutinesBack: () => {}, onOpenRoom: () => {} }),
      createElement("output", { "data-pairing-request": state.appSettingsPhonePairing }),
    ),
  });
}

let root: ReturnType<typeof createRoot>;
let container: HTMLDivElement;
const read = <T extends Element = HTMLElement,>(selector: string) => document.querySelector<T>(selector);
async function click(selector: string) {
  const target = read(selector);
  expect(target, selector).not.toBeNull();
  await act(async () => target!.click());
}
async function choose(selector: string, value: string) {
  const select = read<HTMLSelectElement>(selector)!;
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

async function mount(view: ProfileViewName = "remote") {
  const config = { features: { profilePage: true }, profile: { name: "Ada" } } as AppState["config"];
  const start = reducer({ ...initialState, hydrated: true, connected: true, config,
    bots: [{ id: "nimbus", name: "Nimbus", chiefOfStaff: true }] as Bot[] }, { type: "showProfile", view });
  await act(async () => { root.render(createElement(Harness, { start })); });
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(read(view === "profile" ? "[data-my-profile-entry]" : "[data-page-header]")).not.toBeNull();
  });
}

beforeEach(() => {
  setLocale("en");
  Object.assign(mode, { organization: true, empty: false, unavailable: false });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const path = new URL(input instanceof Request ? input.url : String(input), "https://example.com").pathname;
    switch (path) {
      case "/api/admin/remote-sessions":
        return Response.json({ sessions: mode.empty ? [] : fixture.sessions });
      case "/api/admin/remote-sessions/hosts":
        return Response.json({ hosts: mode.empty || mode.unavailable ? [] : fixture.hosts, available: !mode.unavailable });
      case "/api/admin/remote-sessions/live/logs":
        return Response.json({ entries: fixture.log });
      case "/api/admin/remote-sessions/ended/logs":
        return Response.json({ entries: [] });
      case "/api/me/desktop-bridge":
        return Response.json({ devices: mode.empty ? [] : fixture.devices, desktops: [], activity: [], connected: true, tunnel: false });
      case "/api/host-computers":
        return Response.json({ hosts: [{ hostId: fixture.host.hostId, name: fixture.host.hostname, botComputer: true, tags: ["Research"], modes: {} }] });
      default:
        return Response.json({}, { status: 404 });
    }
  }));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("My computers inventory", () => {
  it("keeps the counts, search, toolbar filters, refresh and both foldable card groups", async () => {
    await mount();
    expect(read("[data-profile-view='remote'] h1")?.textContent).toBe("My computers");
    expect(read("[role=columnheader]")).toBeNull();
    expect(read('[data-remote-tab="computers"]')?.textContent).toContain("Computers3");
    expect(read('[data-remote-tab="sessions"]')?.textContent).toContain("Sessions2");
    expect(read('[type=search]')).not.toBeNull();
    expect(read("[data-page-menu]")?.textContent).toContain("Online only");
    expect(read("[data-page-menu]")?.textContent).toContain("Unattended only");
    expect(read("[data-page-menu] [data-remote-admin-refresh]")).not.toBeNull();
    await choose("[data-remote-filter-type]", "phone");
    expect(read("[data-unattended-host]")).toBeNull();
    expect(read("[data-my-device=phone]")).not.toBeNull();
    const clear = [...document.querySelectorAll<HTMLButtonElement>("[data-page-menu] button")].find((button) => button.textContent?.includes("Clear filters"));
    expect(clear).toBeDefined();
    await act(async () => clear!.click());
    for (const [group, row] of [["unattended", "[data-unattended-host]"], ["devices", "[data-my-device]"]]) {
      expect(read(row)).not.toBeNull();
      await click(`[data-computers-group="${group}"] button`);
      expect(read(row)).toBeNull();
      await click(`[data-computers-group="${group}"] button`);
      expect(read(row)).not.toBeNull();
    }
    const page = read("[data-remote-sessions-admin]");
    await click('[data-remote-tab="sessions"]');
    expect(read("[data-remote-sessions-admin]")).toBe(page);
    expect(read('[data-profile-frame][data-profile-view="remote-sessions"]')).not.toBeNull();
    expect(read("[data-page-menu]")?.textContent).toContain("Active only");
    for (const field of ["computer", "bot", "period"]) expect(read(`[data-remote-filter-${field}]`)).not.toBeNull();
  });

  it("keeps the host access chip, all host actions and device rename, remove and aliases", async () => {
    await mount();
    expect(read("[data-unattended-host-access]")?.textContent).toContain("Always allow");
    expect(read("[data-my-device-access]")?.textContent).toContain("Always allow");
    expect(read("[data-my-device-rename]")).not.toBeNull();
    expect(read("[data-my-device-aliases]")?.textContent).toContain(fixture.current.name + ".local");
    await click("[data-unattended-host-more]");
    for (const action of ["open", "bots-edit", "team", "share", "copy", "revoke"]) {
      expect(read(`[data-unattended-host-${action}]`), action).not.toBeNull();
    }
    expect(read("[data-host-bot-computer-tags]")).not.toBeNull();
    expect(read("[data-anchored-menu]")?.textContent).toContain("bot computer");
    await click("[data-unattended-host-revoke]");
    expect(read("[data-unattended-host-revoke-reason]")).not.toBeNull();
    await act(async () => document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(read("[data-unattended-host-revoke-reason]")).toBeNull();
    expect(read('[data-profile-frame][data-profile-view="remote"]')).not.toBeNull();
    await click("[data-my-device-more]");
    expect(read("[data-anchored-menu]")?.textContent).toContain("Rename");
    expect(read("[data-my-device-remove]")?.getAttribute("aria-disabled")).toBe("true");
    expect(read("[data-my-device-remove-alias]")).not.toBeNull();
  });

  it("takes the chosen OS into the existing wizard with both access modes", async () => {
    await mount();
    await click("[data-profile-add-computer] > summary");
    expect(read("[data-profile-add-computer]")?.textContent).toContain("Step 1 of 3");
    await click('[data-profile-add-os="linux"]');
    expect(read('[data-add-computer="mode"]')?.textContent).toContain("Linux");
    expect(read("[data-add-computer-generate]")).not.toBeNull();
    await click('[data-add-computer-mode="assisted"]');
    expect(read("[data-add-computer-ask]")?.textContent).toContain("Nimbus");
  });

  it("keeps live control, session facts, inline logs, and confirmed End and Revoke", async () => {
    await mount("remote-sessions");
    expect(read("[role=columnheader]")).toBeNull();
    const live = '[data-session-id="live"]';
    const ended = '[data-session-id="ended"]';
    expect(read(`${live} [data-remote-admin-control]`)).not.toBeNull();
    expect(read(`${ended} [data-remote-admin-control]`)).toBeNull();
    expect(read(live)?.textContent).toMatch(/Live.*Elevated.*Ends/);
    expect(read(`${live} [data-remote-admin-unattended]`)?.textContent).toMatch(/banner.*signed/i);
    await click(`${live} [data-remote-admin-logs-open]`);
    expect(read("[data-remote-admin-log-list]")?.textContent).toContain("report.pdf");
    await click("[data-remote-admin-end]");
    expect(read("[role=alertdialog], [aria-modal=true]")).not.toBeNull();
    await act(async () => document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    await click("[data-remote-admin-revoke]");
    expect(read("[data-confirm-action]")).not.toBeNull();
    await act(async () => document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    await click(`${ended} [data-remote-admin-logs-open]`);
    expect(read("[data-remote-admin-logs]")?.textContent).toContain("No audited action");
    await act(async () => {
      read(`${ended} [data-remote-admin-logs-open]`)?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(read("[data-remote-admin-logs]")).toBeNull();
    expect(read('[data-profile-frame][data-profile-view="remote-sessions"]')).not.toBeNull();
  });

  it("reports empty or unavailable hosts and sessions", async () => {
    mode.empty = true;
    mode.unavailable = true;
    await mount();
    expect(read("[data-unattended-hosts-empty]")?.textContent).toContain("cannot be listed");
    await click('[data-remote-tab="sessions"]');
    expect(read("[data-remote-admin-empty]")?.textContent).toContain("No remote session");
    await choose("[data-remote-filter-period]", "today");
    expect(read("[data-remote-admin-empty]")?.textContent).toContain("No matching session");
  });

  it("only lists this computer and paired phones without an organization and opens the pairing flow", async () => {
    mode.organization = false;
    await mount("profile");
    const computers = '[data-my-profile-entry="remote-sessions"]';
    expect(read(computers)?.textContent).toBe("My computers");
    await click(computers);
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(read("[data-profile-personal-computers]")?.textContent).toContain(fixture.current.name);
    });
    expect(read("[data-remote-tabs]")).toBeNull();
    expect(read("[data-profile-personal-computers]")?.textContent).toContain(fixture.current.name);
    expect(read("[data-profile-personal-computers]")?.textContent).toContain("Paired phone");
    expect(read("[data-profile-personal-computers]")?.textContent).not.toContain(fixture.phone.name);
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes("/api/admin/remote-sessions") || String(url).endsWith("/api/me/sessions"))).toBe(false);
    await click("[data-profile-pair-phone]");
    expect(read("[data-pairing-request]")?.getAttribute("data-pairing-request")).toBe("1");
  });
});
