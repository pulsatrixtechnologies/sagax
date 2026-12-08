// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import type { Bot } from "@/state/store";
import type { DesktopBridgeStatus } from "@/lib/desktop-bridge";
import {
  ComputerCard,
  computerCardTitle,
  computerSelectOptions,
  computerSelectValue,
} from "./ComputerCard";

// The bridge and the organization, per test (null: a solo server).
const env = vi.hoisted(() => ({ bridge: null as unknown, org: null as unknown }));
vi.mock("@/lib/desktop-bridge", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/desktop-bridge")>();
  return {
    ...actual,
    useDesktopBridgeStatus: () => env.bridge,
  };
});

vi.mock("@/lib/perspicax-org", () => ({ usePerspicaxOrg: () => env.org }));

// The bot's marked hosts (#2726), per test (none by default).
const hostEnv = vi.hoisted(() => ({ hosts: [] as unknown[] }));
vi.mock("@/lib/host-computers", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/host-computers")>();
  return { ...actual, useBotHostComputer: () => ({ hostId: null, hosts: hostEnv.hosts, select: async () => {} }) };
});
vi.mock("@/lib/is-mac-platform", () => ({ isMacPlatform: () => true }));

// The thumbnail endpoint: the capture time of each computer (null: none yet),
// and the cloud computer's status (GET /api/bots/:id/computer).
const captures = vi.hoisted(() => ({ at: {} as Record<string, number | null>, calls: [] as string[], cloud: {} as unknown }));
vi.mock("@/state/store/api", () => ({
  api: vi.fn(async (url: string) => {
    captures.calls.push(url);
    if (new URL(url, "http://localhost").pathname.endsWith("/computer")) return captures.cloud;
    const computer = new URL(url, "http://localhost").searchParams.get("computer") ?? "";
    return { computer, at: captures.at[computer] ?? null, mime: "image/png" };
  }),
}));

// The store's config: a Boat computer is on, so the cloud computer is offered.
const storeConfig = vi.hoisted(() => ({ value: { features: { boatComputer: true } } as unknown }));
vi.mock("@/state/store-selector", () => ({
  useStoreSelector: (select: (state: { config: unknown }) => unknown) => select({ config: storeConfig.value }),
}));

vi.mock("../computer/SandboxDesktopModal", () => ({
  SandboxDesktopModal: (props: { title: string; onClose: () => void; ownComputer?: boolean }) =>
    createElement("div", {
      "data-sandbox-takeover": "",
      "data-title": props.title,
      "data-own-computer": props.ownComputer ? "" : undefined,
    },
      createElement("button", { type: "button", "data-takeover-close": "", onClick: props.onClose }, "close")),
}));

const bot = {
  id: "bot-1",
  name: "Scout",
  title: "",
  description: "",
  messages: [],
  tasks: [],
  threadId: "t1",
  busy: false,
  computer: "cloud",
} as never as Bot;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  captures.at = {};
  captures.calls = [];
  captures.cloud = { configured: true, box: { state: "running" } };
  env.bridge = null;
  env.org = null;
  hostEnv.hosts = [];
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root?.unmount());
  delete (window as { ogb?: unknown }).ogb;
  host?.remove();
  root = null;
  host = null;
});

describe("computerSelectValue / options / title", () => {
  it("maps Works on to the PillSelect value", () => {
    expect(computerSelectValue(undefined)).toBe("auto");
    expect(computerSelectValue(null)).toBe("auto");
    expect(computerSelectValue("cloud")).toBe("cloud");
    expect(computerSelectValue("local")).toBe("local");
    expect(computerSelectValue("vm")).toBe("vm");
    // Off is gone; a saved Off reads as Auto.
    expect(computerSelectValue("off")).toBe("auto");
  });

  it("lists Follows your order, Your computers, Local VM and Cloud, never Off, on a solo server", () => {
    const options = computerSelectOptions(null, false);
    expect(options.map((option) => option.value)).toEqual(["follows", "computers", "vm", "cloud"]);
    expect(options.find((option) => option.value === "vm")?.disabled).toBe(false);
    expect(computerSelectOptions(null, true).map((option) => option.value)).not.toContain("off");
  });

  it("offers Local VM when a connected computer registered one, and it can be chosen", () => {
    const bridge = {
      connected: true,
      tunnel: false,
      workplace: { place: "computer", network: "all" },
      activity: [],
      desktops: [{
        id: "desk-1",
        name: "Studio Mac",
        platform: "darwin",
        online: true,
        busy: false,
        lastSeenAt: Date.now(),
        capabilities: { localVm: true },
      }],
    } as DesktopBridgeStatus;
    const options = computerSelectOptions(bridge, true);
    expect(options.map((option) => option.value)).toEqual(["follows", "computers", "vm", "cloud"]);
    const vm = options.find((option) => option.value === "vm");
    expect(vm).toMatchObject({ label: "Local VM", disabled: false });
    expect(vm?.detail.length).toBeGreaterThan(0);
  });

  it("keeps Local VM visible but not selectable, with the reason, when the computer is not connected", () => {
    const bridge = {
      connected: false,
      tunnel: false,
      workplace: { place: "server", network: "all" },
      activity: [],
      desktops: [],
    } as DesktopBridgeStatus;
    const vm = computerSelectOptions(bridge, true).find((option) => option.value === "vm");
    expect(vm?.disabled).toBe(true);
    expect(vm?.detail).toMatch(/not connected/i);
  });

  it("names a connected local PC when the bridge lists one", () => {
    const bridge = {
      connected: true,
      tunnel: false,
      workplace: { place: "computer", network: "all" },
      activity: [],
      desktops: [{
        id: "desk-1",
        name: "MacBook de AB",
        platform: "darwin",
        online: true,
        busy: false,
        lastSeenAt: Date.now(),
        capabilities: { localVm: true },
      }],
    } as DesktopBridgeStatus;
    const options = computerSelectOptions(bridge, true);
    expect(options.map((option) => option.value)).not.toContain("off");
    expect(options.find((option) => option.value === "computers")?.label).toBe("Your computers");
    expect(computerCardTitle("local", bridge, true)).toContain("MacBook");
    expect(computerCardTitle("cloud", bridge, true).length).toBeGreaterThan(0);
    // The order row is the short token Cloud. The card keeps the cloud
    // computer's own name: Cloud computer on a solo server, and the
    // organization name Cloud on an organization server.
    for (const org of [false, true]) {
      expect(computerSelectOptions(bridge, org).find((o) => o.value === "cloud")!.label).toBe("Cloud");
    }
    expect(computerCardTitle("cloud", bridge, false)).toBe("Cloud computer");
    expect(computerCardTitle("cloud", bridge, true)).toBe("Cloud");
  });
});

describe("ComputerCard", () => {
  it("opens SandboxDesktopModal on card click, not the computer panel", () => {
    const onPatch = vi.fn();
    act(() => root!.render(createElement(ComputerCard, { bot, onPatch })));
    expect(host!.querySelector("[data-sandbox-takeover]")).toBeNull();
    // the owner 2026-11-06: no dropdown beside the section title
    expect(host!.querySelector("[data-computer-card-select]")).toBeNull();
    expect(host!.querySelector("[data-pill-select]")).toBeNull();
    act(() => host!.querySelector<HTMLButtonElement>("[data-computer-card]")!.click());
    expect(host!.querySelector("[data-sandbox-takeover]")).toBeTruthy();
    expect(host!.querySelector("[data-sandbox-takeover]")!.getAttribute("data-title")).toContain("Scout");
  });

  it("#5355: This computer in the desktop app opens without a remote mirror Take control", () => {
    (window as { ogb?: { screenFrame: () => Promise<string | null> } }).ogb = {
      screenFrame: async () => "data:image/png;base64,xx",
    };
    const localBot = { ...bot, computer: "local" } as never as Bot;
    act(() => root!.render(createElement(ComputerCard, { bot: localBot, onPatch: vi.fn() })));
    act(() => host!.querySelector<HTMLButtonElement>("[data-computer-card]")!.click());
    const takeover = host!.querySelector("[data-sandbox-takeover]")!;
    expect(takeover).toBeTruthy();
    expect(takeover.hasAttribute("data-own-computer")).toBe(true);
  });

  it("patches the bot computer from the row's right-click menu", () => {
    const onPatch = vi.fn();
    act(() => root!.render(createElement(ComputerCard, { bot, onPatch })));
    const row = host!.querySelector<HTMLButtonElement>("[data-computer-card]")!;
    act(() => { row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 40 })); });
    const menu = document.querySelector('[data-computer-card-menu][role="menu"]');
    expect(menu).toBeTruthy();
    expect(menu!.querySelector('[data-computer-card-option="cloud"]')!.getAttribute("aria-checked")).toBe("true");
    expect(menu!.querySelector("[data-bot-order-summary]")!.textContent).toBe("Cloud");
    expect(menu!.textContent).not.toContain("then");
    const option = menu!.querySelector<HTMLElement>('[data-computer-card-option="follows"]');
    expect(option).toBeTruthy();
    act(() => option!.click());
    expect(onPatch).toHaveBeenCalledWith({ computer: null, computerOrder: null });
    expect(document.querySelector("[data-computer-card-menu]")).toBeNull();
  });

  it("does not build a fallback from the arrow keys on a solo server, and a click stores that one place", () => {
    const onPatch = vi.fn();
    act(() => root!.render(createElement(ComputerCard, { bot, onPatch })));
    act(() => host!.querySelector<HTMLButtonElement>("[data-computer-card-more]")!.click());
    const cloud = document.querySelector<HTMLButtonElement>('[data-computer-card-option="cloud"]')!;
    act(() => cloud.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    expect(onPatch).not.toHaveBeenCalled();
    const computers = document.querySelector<HTMLButtonElement>('[data-computer-card-option="computers"]')!;
    act(() => computers.click());
    expect(onPatch).toHaveBeenCalledWith({ computer: "local", computerOrder: ["computers"] });
  });

  it("moves an included place with the arrow keys on an organization server and leaves the menu open", () => {
    env.org = { id: "org-1" };
    const onPatch = vi.fn();
    act(() => root!.render(createElement(ComputerCard, { bot, onPatch })));
    act(() => host!.querySelector<HTMLButtonElement>("[data-computer-card-more]")!.click());
    const cloud = document.querySelector<HTMLButtonElement>('[data-computer-card-option="cloud"]')!;
    act(() => cloud.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    expect(onPatch).toHaveBeenCalledWith({ computer: null, computerOrder: ["computers", "cloud"] });
    expect(document.querySelector("[data-computer-card-menu]")).toBeTruthy();
  });

  it("selects Local VM from the menu when this computer registered one", () => {
    env.org = { id: "org-1" };
    env.bridge = {
      connected: true,
      tunnel: false,
      workplace: { place: "computer", network: "all" },
      activity: [],
      desktops: [{ id: "desk-1", name: "Studio Mac", platform: "darwin", online: true, busy: false, lastSeenAt: Date.now(), capabilities: { localVm: true } }],
    };
    const onPatch = vi.fn();
    act(() => root!.render(createElement(ComputerCard, { bot, onPatch })));
    act(() => host!.querySelector<HTMLButtonElement>("[data-computer-card-more]")!.click());
    const vm = document.querySelector<HTMLButtonElement>('[data-computer-card-option="vm"]')!;
    expect(vm.disabled).toBe(false);
    expect(vm.textContent).toContain("Local VM");
    act(() => vm.click());
    expect(onPatch).toHaveBeenCalledWith({ computer: "cloud", computerOrder: ["cloud", "computers", "vm"] });
  });

  it("leaves a disconnected Local VM in the menu, disabled, and does not select it", () => {
    env.org = { id: "org-1" };
    env.bridge = { connected: false, tunnel: false, workplace: { place: "server", network: "all" }, activity: [], desktops: [] };
    const onPatch = vi.fn();
    act(() => root!.render(createElement(ComputerCard, { bot, onPatch })));
    act(() => host!.querySelector<HTMLButtonElement>("[data-computer-card-more]")!.click());
    const vm = document.querySelector<HTMLButtonElement>('[data-computer-card-option="vm"]')!;
    expect(vm.disabled).toBe(true);
    expect(vm.textContent).toMatch(/not connected/i);
    act(() => vm.click());
    expect(onPatch).not.toHaveBeenCalled();
  });

  it("draws every menu row the same: a leading mark, the name, a grey line and the check slot", () => {
    env.org = { id: "org-1" };
    env.bridge = {
      connected: true,
      tunnel: false,
      workplace: { place: "computer", network: "all" },
      activity: [],
      desktops: [{ id: "desk-1", name: "Studio Mac", platform: "darwin", online: true, busy: false, lastSeenAt: Date.now(), capabilities: { localVm: true } }],
    };
    hostEnv.hosts = [{ hostId: "h-1", name: "Build box", os: "linux", online: true, shellOnly: false, tags: [] }];
    act(() => root!.render(createElement(ComputerCard, { bot: { ...bot, computer: "local" } as Bot, onPatch: vi.fn() })));
    act(() => host!.querySelector<HTMLButtonElement>("[data-computer-card-more]")!.click());
    const rows = [...document.querySelectorAll<HTMLElement>('[data-computer-card-menu] [role="menuitemcheckbox"]')];
    expect(rows.map((row) => row.getAttribute("data-computer-card-option") ?? `host:${row.getAttribute("data-computer-card-host")}`))
      .toEqual(["follows", "computers", "vm", "cloud", "host:online"]);
    for (const row of rows) {
      expect(row.className).toBe(rows[0]!.className);
      // lead mark, name over grey line, then the check (or its empty slot)
      expect(row.children).toHaveLength(3);
      expect(row.children[0]!.hasAttribute("data-computer-menu-lead")).toBe(true);
      expect(row.children[2]!.getAttribute("aria-hidden")).toBe("true");
      expect(row.querySelector("[data-computer-menu-lead]")).toBeTruthy();
      expect(row.querySelector("[data-computer-menu-name]")!.textContent!.length).toBeGreaterThan(0);
      expect(row.querySelector("[data-computer-menu-detail]")!.textContent!.length).toBeGreaterThan(0);
    }
    const text = (value: string, part: string) => document.querySelector(`[data-computer-card-option="${value}"] [data-computer-menu-${part}]`)!.textContent;
    expect(text("follows", "name")).toBe("Follows your order");
    expect(text("follows", "detail")).toBe("Picks per task");
    expect(text("computers", "name")).toBe("Your computers");
    expect(text("computers", "detail")).toBe("The one running Sagax");
    expect(text("vm", "name")).toBe("Local VM");
    expect(text("vm", "detail")).toBe("The Local VM on this computer");
    expect(text("cloud", "detail")).toBe("Server environment");
    expect(document.querySelector('[data-computer-card-option="computers"]')!.getAttribute("aria-checked")).toBe("true");
    expect(document.querySelector('[data-computer-card-host] [data-computer-menu-detail]')!.textContent).toBe("Linux");
  });

  it("has a ... button that opens the same menu as the right click", () => {
    const onPatch = vi.fn();
    act(() => root!.render(createElement(ComputerCard, { bot, onPatch })));
    const row = host!.querySelector<HTMLButtonElement>("[data-computer-card]")!;
    act(() => { row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 40 })); });
    const rightClick = [...document.querySelectorAll("[data-computer-card-option]")].map((n) => `${n.getAttribute("data-computer-card-option")}:${n.textContent}`);
    act(() => document.querySelector<HTMLElement>("[data-computer-card-menu]")!.parentElement!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
    expect(document.querySelector("[data-computer-card-menu]")).toBeNull();
    const more = host!.querySelector<HTMLButtonElement>("[data-computer-card-more]");
    expect(more).toBeTruthy();
    act(() => more!.click());
    const viaButton = [...document.querySelectorAll("[data-computer-card-option]")].map((n) => `${n.getAttribute("data-computer-card-option")}:${n.textContent}`);
    expect(viaButton.length).toBeGreaterThan(0);
    expect(viaButton).toEqual(rightClick);
  });

  it("puts the ... in the section header row, bare and always visible, not in the card", () => {
    act(() => root!.render(createElement(ComputerCard, { bot, onPatch: vi.fn() })));
    const more = host!.querySelector<HTMLButtonElement>("[data-computer-card-more]")!;
    const heading = host!.querySelector("h3")!;
    expect(more.parentElement).toBe(heading.parentElement);
    expect(more.closest("[data-computer-card]")).toBeNull();
    expect(host!.querySelector("[data-computer-card]")!.parentElement!.contains(more)).toBe(false);
    expect(more.className).toContain("ui-icon-button");
    expect(more.className).not.toMatch(/hidden|group-hover/);
  });

  it("opens by pointer without focusing a row (no ring), by keyboard on the first row", () => {
    act(() => root!.render(createElement(ComputerCard, { bot, onPatch: vi.fn() })));
    const more = host!.querySelector<HTMLButtonElement>("[data-computer-card-more]")!;
    act(() => more.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })));
    expect(document.activeElement?.hasAttribute("data-computer-card-option")).toBe(false);
    expect(document.querySelector("[data-computer-card-menu]")).toBeTruthy();
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    expect(document.querySelector("[data-computer-card-menu]")).toBeNull();
    act(() => more.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 })));
    expect(document.activeElement?.getAttribute("data-computer-card-option")).toBe("follows");
  });

  it("lists no cloud computer when this person has none, solo; an organization always has one", () => {
    // Solo still has Your computers and its Local VM, so Follows your order stays.
    expect(computerSelectOptions(null, false, false).map((o) => o.value)).toEqual(["follows", "computers", "vm"]);
    expect(computerSelectOptions(null, true, true).map((o) => o.value)).toEqual(["follows", "computers", "vm", "cloud"]);
    storeConfig.value = {};
    try {
      act(() => root!.render(createElement(ComputerCard, { bot, onPatch: vi.fn() })));
      act(() => host!.querySelector<HTMLButtonElement>("[data-computer-card-more]")!.click());
      expect([...document.querySelectorAll("[data-computer-card-option]")].map((n) => n.getAttribute("data-computer-card-option"))).toEqual(["follows", "computers", "vm"]);
    } finally {
      storeConfig.value = { features: { boatComputer: true } };
    }
  });

  it("has no Computer details row, and no ... at all when the viewer cannot change the computer", () => {
    act(() => root!.render(createElement(ComputerCard, { bot, onPatch: vi.fn() })));
    act(() => host!.querySelector<HTMLButtonElement>("[data-computer-card-more]")!.click());
    expect(document.querySelector("[data-computer-card-menu] [data-computer-card-details]")).toBeNull();
    expect(document.querySelector("[data-computer-card-menu]")!.getAttribute("aria-label")).toBe("Choose computer");
    act(() => root!.render(createElement(ComputerCard, { bot, readOnly: true })));
    expect(host!.querySelector("[data-computer-card-more]")).toBeNull();
  });

  it("has no menu when the viewer cannot change the computer", () => {
    act(() => root!.render(createElement(ComputerCard, { bot, readOnly: true })));
    const row = host!.querySelector<HTMLButtonElement>("[data-computer-card]")!;
    act(() => { row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    expect(document.querySelector("[data-computer-card-menu]")).toBeNull();
  });

  it("shows a capture of the selected computer from the thumbnail endpoint", async () => {
    const at = Date.now() - 5_000;
    captures.at = { cloud: at };
    await act(async () => { root!.render(createElement(ComputerCard, { bot, onPatch: vi.fn() })); });
    const thumb = host!.querySelector<HTMLButtonElement>("[data-computer-thumb]")!;
    expect(thumb.dataset.computerThumb).toBe("screen");
    const img = thumb.querySelector("img")!;
    expect(img.getAttribute("src")).toBe(`/api/bots/bot-1/computer/thumbnail?computer=cloud&v=${at}`);
    expect(thumb.title.length).toBeGreaterThan(0);
    expect(thumb.dataset.computerThumbStale).toBeUndefined();
    expect(img.className).not.toContain("grayscale");
  });

  it("says the screen is unavailable while an awake computer has no capture, never a wallpaper", async () => {
    await act(async () => { root!.render(createElement(ComputerCard, { bot, onPatch: vi.fn() })); });
    const thumb = host!.querySelector<HTMLButtonElement>("[data-computer-thumb]")!;
    expect(thumb.dataset.computerThumb).toBe("unavailable");
    expect(thumb.querySelector("img")).toBeNull();
    expect(thumb.style.background).not.toContain("gradient");
    expect(thumb.title).toContain("No picture of this screen yet");
    const status = host!.querySelector<HTMLElement>("[data-computer-status]")!;
    expect(status.dataset.computerStatus).toBe("awake");
    expect(status.dataset.computerProblem).toBe("no-capture");
    expect(status.textContent).toBe("Awake \u00b7 No picture yet");
  });

  it("shows the cloud computer asleep, thumbnail and line alike, when it is stopped", async () => {
    captures.at = { cloud: Date.now() - 60 * 60_000 };
    captures.cloud = { configured: true, box: { state: "stopped" } };
    await act(async () => { root!.render(createElement(ComputerCard, { bot, onPatch: vi.fn() })); });
    const thumb = host!.querySelector<HTMLButtonElement>("[data-computer-thumb]")!;
    expect(thumb.dataset.computerThumb).toBe("asleep");
    expect(thumb.querySelector("[data-computer-idle-bot]")).toBeTruthy();
    expect(thumb.querySelector("img")).toBeNull();
    expect(host!.querySelector<HTMLElement>("[data-computer-status]")!.dataset.computerStatus).toBe("asleep");
    expect(host!.querySelector("[data-computer-status]")!.textContent).toBe("Asleep");
  });

  it("shows the person's computer asleep when its desktop is offline", async () => {
    env.org = { id: "org" };
    env.bridge = { connected: false, tunnel: false, desktops: [{ id: "d1", name: "Studio-Mac", platform: "darwin", online: false, lastSeenAt: 1 }], workplace: {}, activity: [] };
    await act(async () => { root!.render(createElement(ComputerCard, { bot: { ...bot, computer: "local" } as Bot, onPatch: vi.fn() })); });
    expect(host!.querySelector<HTMLElement>("[data-computer-thumb]")!.dataset.computerThumb).toBe("asleep");
    expect(host!.querySelector<HTMLElement>("[data-computer-status]")!.dataset.computerStatus).toBe("asleep");
  });

  it("says Screen Recording is missing on this computer, in the thumbnail and the line", async () => {
    env.org = { id: "org" };
    env.bridge = { connected: true, tunnel: false, desktops: [{ id: "d1", name: "Studio-Mac.local", platform: "darwin", online: true, lastSeenAt: 1 }], workplace: {}, activity: [] };
    (window as { ogb?: unknown }).ogb = {
      screenFrame: vi.fn().mockResolvedValue(null),
      screenThumbnail: vi.fn().mockResolvedValue(null),
      permStatus: vi.fn().mockResolvedValue({ mic: "granted", screen: "denied", host: "Studio-Mac" }),
    };
    await act(async () => { root!.render(createElement(ComputerCard, { bot: { ...bot, computer: "local" } as Bot, onPatch: vi.fn() })); });
    const thumb = host!.querySelector<HTMLButtonElement>("[data-computer-thumb]")!;
    expect(thumb.dataset.computerThumb).toBe("unavailable");
    expect(thumb.title).toContain("Screen Recording");
    const status = host!.querySelector<HTMLElement>("[data-computer-status]")!;
    expect(status.dataset.computerProblem).toBe("permission");
    expect(status.textContent).toBe("Awake \u00b7 No screen access");
  });

  it("switches the picture at once when the bot moves to another computer", async () => {
    captures.at = { cloud: Date.now() - 5_000, vm: Date.now() - 1_000 };
    await act(async () => { root!.render(createElement(ComputerCard, { bot, onPatch: vi.fn() })); });
    expect(host!.querySelector("[data-computer-thumb] img")!.getAttribute("src")).toContain("computer=cloud");
    // Rendered with the new computer before its answer: never the old picture.
    act(() => root!.render(createElement(ComputerCard, { bot: { ...bot, computer: "vm" } as Bot, onPatch: vi.fn() })));
    expect(host!.querySelector("[data-computer-thumb] img")?.getAttribute("src") ?? "").not.toContain("computer=cloud");
    await act(async () => { await Promise.resolve(); });
    expect(host!.querySelector("[data-computer-thumb] img")!.getAttribute("src")).toBe(`/api/bots/bot-1/computer/thumbnail?computer=vm&v=${captures.at.vm}`);
    expect(captures.calls.some((call) => call.includes("computer=vm"))).toBe(true);
  });

  it("greys out an old capture and opens it larger in the viewer", async () => {
    captures.at = { cloud: Date.now() - 60 * 60_000 };
    await act(async () => { root!.render(createElement(ComputerCard, { bot, onPatch: vi.fn() })); });
    const thumb = host!.querySelector<HTMLButtonElement>("[data-computer-thumb]")!;
    expect(thumb.dataset.computerThumbStale).toBe("");
    expect(thumb.querySelector("img")!.className).toContain("grayscale");
    act(() => thumb.click());
    const full = document.querySelector<HTMLImageElement>("[data-computer-thumb-full]")!;
    expect(full.getAttribute("src")).toBe(`/api/bots/bot-1/computer/thumbnail?computer=cloud&v=${captures.at.cloud}&size=full`);
    expect(document.querySelector("[data-sandbox-takeover]")).toBeNull();
  });

  it("asks for no picture when the bot works in the browser", async () => {
    await act(async () => { root!.render(createElement(ComputerCard, { bot: { ...bot, computer: "browser" } as Bot, onPatch: vi.fn() })); });
    expect(captures.calls.filter((call) => call.includes("/thumbnail"))).toEqual([]);
    expect(host!.querySelector<HTMLElement>("[data-computer-thumb]")!.dataset.computerThumb).toBe("unavailable");
  });
});
