// @vitest-environment happy-dom
// M-20261211-002, D-20261211-004, D-20261211-005: Settings in the reference
// app's six pages. The rail lists General, Account, Usage, Bot, Permissions
// and Vault; arrows move between them; every former page id lands on its new
// place; each moved setting still writes what it wrote on its former page;
// Invite teammates shows on an organization server for its admins only.
import { interfaceLayoutChoice } from "@/lib/interface-layout";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, type AppSettingsSection } from "@/state/store";
import { setLocale } from "@/lib/i18n";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fixture = vi.hoisted(() => ({
  section: "general" as AppSettingsSection,
  dispatch: vi.fn(),
  org: null as null | { org: { name: string; identity: { kind: "perspicax"; issuer: string } }; link: { state: "ok" }; viewerRole: "admin" | "member"; settings: Record<string, never> },
}));

const answers = (path: string, init?: RequestInit): unknown => {
  if (path.startsWith("/api/me/usage?")) return { groups: [], total: { turns: 0 } };
  if (path === "/api/plan-usage") return { providers: [] };
  if (path === "/api/approval-rules/default") return { mode: init?.method === "PUT" ? JSON.parse(String(init.body)).mode : "auto" };
  if (path === "/api/approval-rules") return { rules: [{ id: "r1", botId: null, botName: null, tool: "Read", scope: {}, behavior: "ask", description: "Read the shared notes" }] };
  if (path === "/api/settings/bot") {
    const body = init?.method === "PUT" ? JSON.parse(String(init.body)) as { timeZone?: string } : {};
    const zone = body.timeZone ?? "America/Toronto";
    return { settings: { timeZone: zone, timeZoneAuto: init?.method !== "PUT" }, hostTimeZone: "America/Toronto", effectiveTimeZone: zone };
  }
  return {};
};

vi.mock("@/state/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/state/store")>();
  const state = () => ({ appSettingsSection: fixture.section, appSettingsSubPage: null, instances: [], bots: [], groups: [], config: { rooms: { turnTimeoutMinutes: 5 } } });
  return {
    ...actual,
    api: vi.fn(async (path: string, init?: RequestInit) => answers(path, init)),
    useStore: () => ({ state: state(), dispatch: fixture.dispatch, refreshInstances: vi.fn(), refreshModels: vi.fn() }),
    useStoreOptional: () => ({ state: state(), dispatch: fixture.dispatch }),
  };
});
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => true, setAdvancedMode: () => {} }));
vi.mock("@/lib/perspicax-org", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/perspicax-org")>()), usePerspicaxOrg: () => fixture.org }));
// the Mac control row reads the desktop app's capabilities, absent here
vi.mock("./ComputerMacControlRow", () => ({ ComputerMacControlRow: () => null }));
vi.mock("../DesktopCapabilities", () => ({ useDesktopCapabilities: () => ({ capabilities: { localComputer: { available: false, reason: "not here" } } }) }));

const { SettingsModal } = await import("../SettingsModal");
const { railKeyTarget } = await import("./SettingsRail");
const { PAGE_MOVES, RAIL_PAGES, settingsTarget } = await import("@/lib/settings-sections");
const { openSettings, settingsSectionLabel } = await import("@/lib/settings-link");

let host: HTMLDivElement;
let root: Root;

async function settings(section: AppSettingsSection): Promise<void> {
  fixture.section = section;
  const lazy = await import("../lazy-settings-sections");
  await Promise.all([lazy.AccountPage.preload(), lazy.BotPage.preload(), lazy.PermissionsPage.preload(), lazy.UsageSection.preload(), lazy.CredentialsSettings.preload()]);
  await act(async () => { root.render(createElement(SettingsModal)); });
  for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); });
}

const railRows = () => [...host.querySelectorAll<HTMLElement>("[data-settings-nav-row]")];
const pane = () => host.querySelector<HTMLElement>("[data-settings-pane]")!;

beforeEach(() => {
  setLocale("en");
  fixture.section = "general";
  fixture.dispatch = vi.fn();
  fixture.org = null;
  vi.mocked(api).mockClear();
  // the cards that read with fetch (this computer's bridge, the devices) get nothing here
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "not here" }), { status: 404, headers: { "content-type": "application/json" } })));
  if (!("checkVisibility" in Element.prototype)) Object.defineProperty(Element.prototype, "checkVisibility", { configurable: true, value: () => true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  delete (window as { ogb?: unknown }).ogb;
});

describe("the six pages (D-20261211-004)", () => {
  it("lists the reference's pages in its order, with its words", async () => {
    await settings("general");
    expect(RAIL_PAGES).toEqual(["general", "account", "usage", "bot", "security", "credentials"]);
    expect(railRows().map((row) => row.textContent?.trim())).toEqual(["General", "Account", "Usage", "Bot", "Permissions", "Vault"]);
    expect(host.querySelector("[data-settings-rail]")?.getAttribute("aria-label")).toBe("Settings pages");
    expect(host.querySelector('[data-settings-page-title]')?.textContent).toBe("General");
  });

  it("uses the same title inset on Usage and General", async () => {
    // M-20261211-024: the shared header already includes the group label inset.
    const titleWrapper = () => pane().querySelector("[data-settings-page-title]")!.parentElement!;
    await settings("general");
    const sharedClasses = titleWrapper().className;
    await settings("usage");
    expect(titleWrapper().textContent).toBe("Usage");
    expect(titleWrapper().className).toBe(sharedClasses);
  });

  it("moves between the pages with the arrows, Home and End, and opens the page it lands on", async () => {
    const ids = ["general", "account", "usage", "bot", "security", "credentials"];
    expect(railKeyTarget(ids, "general", "ArrowDown")).toBe("account");
    expect(railKeyTarget(ids, "general", "ArrowUp")).toBe("credentials");
    expect(railKeyTarget(ids, "credentials", "ArrowDown")).toBe("general");
    expect(railKeyTarget(ids, "bot", "Home")).toBe("general");
    expect(railKeyTarget(ids, "bot", "End")).toBe("credentials");
    expect(railKeyTarget(ids, "bot", "Enter")).toBeNull();
    await settings("general");
    const first = railRows()[0]!;
    first.focus();
    await act(async () => { first.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
    expect(document.activeElement).toBe(railRows()[1]);
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "toggleAppSettings", open: true, section: "account" });
  });

  it("Escape in the search clears it first, then closes, and focus returns to what opened it", async () => {
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    await settings("general");
    const input = host.querySelector<HTMLInputElement>("[data-settings-search]")!;
    expect(document.activeElement).toBe(input);
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setValue.call(input, "vault");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(input.value).toBe("vault");
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(input.value).toBe("");
    expect(fixture.dispatch.mock.calls.some(([action]) => action?.type === "toggleAppSettings" && action.open === false)).toBe(false);
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      // Closing fades the window out, then dispatches (navigate, "page").
      host.querySelector("[data-settings-window]")?.getAnimations().forEach((animation) => animation.finish());
    });
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "toggleAppSettings", open: false });
    await act(async () => { root.unmount(); });
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it("places General's groups as the reference does: Appearance, Input, Updates, then Sagax's Notifications and System", async () => {
    await settings("general");
    const groups = [...pane().querySelectorAll<HTMLElement>("[data-settings-group]")].map((node) => node.dataset.settingsGroup);
    const order = ["generalAppearance", "generalInput", "updates", "generalNotifications", "generalSystem"].map((id) => groups.indexOf(id));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // the account and the time zone left General for Account and Bot
    expect(pane().querySelector('[data-settings-group="account"]')).toBeNull();
    expect(pane().textContent).not.toContain("Time zone");
  });
});

describe("the window's depth, by layout", () => {
  afterEach(() => interfaceLayoutChoice.set("sagax"));

  it.each([["grok", true], ["sagax", false], ["claude", false], ["dots", false]] as const)("%s floats high over the app: %s", async (layout, deep) => {
    interfaceLayoutChoice.set(layout);
    await settings("general");
    const window = host.querySelector<HTMLElement>("[data-settings-window]")!;
    expect(window.parentElement!.classList.contains("bg-black/50")).toBe(!deep);
    expect(window.parentElement!.classList.contains("bg-(--deep-dim)")).toBe(deep);
    expect(window.classList.contains("[box-shadow:var(--deep-shadow)]")).toBe(deep);
    expect(window.hasAttribute("data-deep") && pane().querySelector("[data-settings-page-body]") !== null).toBe(deep);
  });
});

describe("every former page id lands on its new place (PAGE_MOVES)", () => {
  it("opens Providers on Account, Computer on Bot, Updates on General, Remote access on Permissions > Devices", () => {
    expect(PAGE_MOVES.providers).toEqual({ section: "account" });
    expect(PAGE_MOVES.computer).toEqual({ section: "bot" });
    expect(PAGE_MOVES.updates).toEqual({ section: "general" });
    expect(settingsTarget("companion")).toEqual({ section: "security", subPage: "computer.devices" });
    expect(settingsTarget("voice")).toEqual({ section: "bot", subPage: "providers.voice" });
    expect(settingsTarget("engines")).toEqual({ section: "account", subPage: "providers.models" });
    expect(settingsTarget("about")).toEqual({ section: "general", subPage: "updates.about" });
    // a card one page further follows its page (the browser is under Bot > Advanced)
    expect(settingsTarget("computer", "computer.browser")).toEqual({ section: "bot", subPage: "computer.advanced" });
    // the names a pointer reads
    expect(settingsSectionLabel("providers")).toBe("Account");
    expect(settingsSectionLabel("computer")).toBe("Bot");
  });

  it("the notices, the palette and the model menus that open Providers, Computer or Updates land there, on the card", async () => {
    const dispatch = vi.fn();
    const { takeRequestedSettingsCard } = await import("../SettingsPrimitives");
    openSettings(dispatch, "providers");
    expect(dispatch).toHaveBeenLastCalledWith({ type: "toggleAppSettings", open: true, section: "account" });
    expect(takeRequestedSettingsCard()).toBe("providers.list");
    openSettings(dispatch, "updates");
    expect(dispatch).toHaveBeenLastCalledWith({ type: "toggleAppSettings", open: true, section: "general" });
    expect(takeRequestedSettingsCard()).toBe("updates");
    openSettings(dispatch, "computer");
    expect(dispatch).toHaveBeenLastCalledWith({ type: "toggleAppSettings", open: true, section: "bot" });
    const { initialState, reducer } = await import("@/state/store");
    // Settings opened with no page named (the profile menu, the shortcut) opens on General, not Account
    expect(reducer(initialState, { type: "toggleAppSettings", open: true }).appSettingsSection).toBe("general");
    // a provider's own page (openProviderPage) is one page further on Account
    const provider = reducer(initialState, { type: "toggleAppSettings", open: true, section: "providers", subPage: "providers.provider:anthropic" });
    expect(provider.appSettingsSection).toBe("account");
    expect(provider.appSettingsSubPage).toBe("providers.provider:anthropic");
  });
});

describe("each moved setting still writes what it wrote", () => {
  it("Bot > Personalization's time zone saves to the bots' settings, as it did on General", async () => {
    await settings("bot");
    const zone = pane().querySelector<HTMLElement>('[data-settings-group="botPersonalization"] [data-pill-select]');
    expect(zone, "the time zone pill").not.toBeNull();
    await act(async () => { zone!.click(); });
    const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((node) => node.textContent?.includes("Europe/Paris"));
    expect(option, "a zone to choose").toBeTruthy();
    await act(async () => { option!.click(); });
    expect(vi.mocked(api)).toHaveBeenCalledWith("/api/settings/bot", { method: "PUT", body: JSON.stringify({ timeZone: "Europe/Paris", timeZoneAuto: false }) });
  });

  it("Permissions > Approvals' Review mode saves the person's default mode", async () => {
    await settings("security");
    const head = pane().querySelector('[data-settings-group="approval-mode"]');
    expect(head?.textContent).toContain("Approvals");
    expect(head?.textContent).toContain("Review mode");
    const pill = head!.querySelector<HTMLElement>("[data-pill-select]")!;
    await act(async () => { pill.click(); });
    const full = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((node) => node.textContent?.includes("Full access"));
    await act(async () => { full!.click(); });
    expect(vi.mocked(api)).toHaveBeenCalledWith("/api/approval-rules/default", { method: "PUT", body: JSON.stringify({ mode: "full" }) });
  });

  it("Permissions > Exceptions draws Ask first, Never ask and Always refuse, the same rules, with an inline Add rule", async () => {
    await settings("security");
    const ask = pane().querySelector<HTMLElement>('[data-settings-group="approval-rules-ask"]')!;
    expect(ask.textContent).toContain("Ask first");
    expect(ask.textContent).toContain("Read the shared notes");
    expect(pane().querySelector('[data-settings-group="approval-rules-allow"]')?.textContent).toContain("Never ask");
    expect(pane().querySelector('[data-settings-group="approval-rules-deny"]')?.textContent).toContain("Always refuse");
    await act(async () => { ask.querySelector<HTMLElement>('[data-add-rule="ask"]')!.click(); });
    const form = ask.querySelector<HTMLElement>('[data-add-rule-form="inline"]');
    expect(form, "the inline rule field in its card").not.toBeNull();
    expect(form!.querySelector('[data-rule-preview]')?.getAttribute("aria-label")).toBe("Preview rule");
  });

  it("General > Updates keeps the away switch and the check, from the desktop app's updater", async () => {
    const setAutoInstallAway = vi.fn(async () => {});
    (window as { ogb?: unknown }).ogb = { updater: { onState: (listener: (state: unknown) => void) => { listener({ status: "idle", autoInstallWhenAway: false }); return () => {}; }, check: vi.fn(), install: vi.fn(), setAutoInstallAway } };
    await settings("general");
    const updates = pane().querySelector<HTMLElement>('[data-settings-group="updates"]')!;
    expect(updates.textContent).toContain("Check for updates");
    await act(async () => { updates.querySelector<HTMLElement>('[role="switch"]')!.click(); });
    expect(setAutoInstallAway).toHaveBeenCalledWith(true);
  });
});

describe("Invite teammates (D-20261211-005)", () => {
  it("shows on an organization server for its admins, opening the console's new person form", async () => {
    fixture.org = { org: { name: "Example Org", identity: { kind: "perspicax", issuer: "https://console.example.com" } }, link: { state: "ok" }, viewerRole: "admin", settings: {} };
    await settings("general");
    const invite = host.querySelector<HTMLAnchorElement>("[data-settings-invite]");
    expect(invite?.textContent).toBe("Invite teammates");
    expect(invite?.href).toBe("https://console.example.com/console/org?new=1");
  });

  it("is hidden for a member who cannot invite and on a solo server", async () => {
    fixture.org = { org: { name: "Example Org", identity: { kind: "perspicax", issuer: "https://console.example.com" } }, link: { state: "ok" }, viewerRole: "member", settings: {} };
    await settings("general");
    expect(host.querySelector("[data-settings-invite]")).toBeNull();
    act(() => root.unmount());
    root = createRoot(host);
    fixture.org = null;
    await settings("general");
    expect(host.querySelector("[data-settings-invite]")).toBeNull();
  });
});
