// @vitest-environment happy-dom
// M-20261130-140: the bot panel's head stacks name and title so the name can
// wrap on two lines (the reference at a narrow width). Both stay editable.
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type { Action } from "@/state/store";
import { setLocale } from "@/lib/i18n";
import { setAdvancedMode } from "@/lib/interface-mode";
import { editBotFixture } from "@/gallery/edit-bot-api";
import { BOT_PANEL_HEAD_ALIGN_KEY, setBotPanelHeadAlign } from "@/lib/bot-panel-head-align";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false, reasonCode: "cua-driver-unavailable", message: "" } }, ready: true }),
}));

class FixtureEventSource {
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  constructor(readonly url: string) {}
  close() {}
  addEventListener() {}
  removeEventListener() {}
}

const fixture = editBotFixture(false);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const { StoreProvider, useStore } = await import("@/state/store");
const { BotSettingsDialog } = await import("./BotSettingsDialog");

function Shell() {
  const { state, dispatch } = useStore();
  const { bot, neighbours, routines } = fixture;
  useEffect(() => {
    const send = dispatch as (action: Action) => void;
    send({ type: "hydrate", bots: [bot, ...neighbours], groups: [], sections: [], computerControl: {} } as never);
    send({ type: "routinesHydrated", routines, runs: [] } as never);
    send({ type: "select", id: bot.id } as never);
  }, []);
  const current = state.bots.find((candidate) => candidate.id === bot.id);
  return current ? createElement(BotSettingsDialog, { bot: current }) : null;
}

let host: HTMLDivElement;
let root: Root;
const settle = async () => { for (let i = 0; i < 12; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };

beforeAll(() => {
  setLocale("en");
  setAdvancedMode(true);
  vi.stubGlobal("EventSource", FixtureEventSource);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://localhost/");
    return Promise.resolve(fixture.answer(url.pathname) ?? json({ error: "not in this gallery" }, 404));
  });
  if (!("checkVisibility" in Element.prototype)) Object.defineProperty(Element.prototype, "checkVisibility", { configurable: true, value: () => true });
  if (!("scrollIntoView" in Element.prototype)) Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: () => {} });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setBotPanelHeadAlign("center");
  globalThis.localStorage?.removeItem(BOT_PANEL_HEAD_ALIGN_KEY);
});

async function mountPanel() {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => { root.render(createElement(StoreProvider, null, createElement(Shell))); });
  await settle();
}

/** The classes of each part of the head whose alignment the person chooses. */
function headClasses() {
  const one = (selector: string) => {
    const node = host.querySelector<HTMLElement>(selector);
    expect(node, selector).toBeTruthy();
    return node!.className.split(/\s+/);
  };
  return {
    head: one("[data-bot-panel-head]"),
    mascotRow: one("[data-bot-panel-head] [data-avatar-align]"),
    name: one("[data-bot-panel-head] [data-bot-name-title]"),
    title: one("[data-bot-panel-head] [data-bot-title-line]"),
    tabs: one("[data-bot-panel-tabs]"),
  };
}

const CENTRED = { head: "items-center", mascotRow: "justify-center", name: "items-center", title: "justify-center", tabs: "justify-center" } as const;
const LEFT = { head: "items-start", mascotRow: "justify-start", name: "items-start", title: "justify-start", tabs: "justify-start" } as const;
const PARTS = ["head", "mascotRow", "name", "title", "tabs"] as const;

describe("bot panel header: name and title stacked", () => {
  it("draws the name and the title on separate lines so the name can wrap", async () => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => { root.render(createElement(StoreProvider, null, createElement(Shell))); });
    await settle();

    const { name, title } = fixture.bot;
    expect(title.trim()).not.toBe("");
    const nameEl = host.querySelector<HTMLElement>("#bot-settings-title");
    expect(nameEl?.textContent).toBe(name);
    const block = nameEl?.closest<HTMLElement>("[data-bot-name-title]");
    expect(block, "the name stack").toBeTruthy();
    expect(block!.className).toContain("flex-col");
    expect(block!.querySelector("[data-bot-title-line]")).not.toBeNull();
    expect(block!.querySelector("[data-bot-header-text]")).toBeNull();
    expect(nameEl!.tagName).toBe("BUTTON");
  });
});

// The owner, 2026-12-03 [M-20261203-009, D-20261203-018]: the head of the bot
// panel is centred as it was before #5985, the whole of it (mascot, name and
// title, the tabs switch); Left is a personal choice in Settings > Appearance
// > Sidebar and keeps the left-aligned head.
describe("bot panel header: centred by default, on the left edge when the person chose it", () => {
  it("centres the mascot, the name and title and the tabs for a person who never touched the setting", async () => {
    expect(globalThis.localStorage?.getItem(BOT_PANEL_HEAD_ALIGN_KEY) ?? null).toBeNull();
    await mountPanel();
    expect(host.querySelector("[data-bot-panel-head]")?.getAttribute("data-bot-panel-head-align")).toBe("center");
    const classes = headClasses();
    for (const part of PARTS) {
      expect(classes[part], part).toContain(CENTRED[part]);
      expect(classes[part], part).not.toContain(LEFT[part]);
    }
    expect(classes.name).toContain("text-center");
    expect(classes.name).not.toContain("text-left");
    // the rest of the head is as #5985 drew it: banner, stacked name, controls grouped at the top right
    expect(host.querySelector("[data-bot-panel-banner-block]")).not.toBeNull();
    expect(classes.head).toContain("-mt-8");
    expect(host.querySelector("[data-bot-panel-head] [data-bot-name-title]")?.className).toContain("flex-col");
    // one group of round buttons; each wears its own Customize tag (M-20261203-037)
    expect(host.querySelector("[data-bot-panel-gear]")?.closest("[data-bot-panel-buttons]")?.querySelector('[aria-label="Close"]')).not.toBeNull();
  });

  it("Left keeps the left-aligned head: mascot, name and title, tabs", async () => {
    setBotPanelHeadAlign("left");
    await mountPanel();
    expect(host.querySelector("[data-bot-panel-head]")?.getAttribute("data-bot-panel-head-align")).toBe("left");
    const classes = headClasses();
    for (const part of PARTS) {
      expect(classes[part], part).toContain(LEFT[part]);
      expect(classes[part], part).not.toContain(CENTRED[part]);
    }
    expect(classes.name).toContain("text-left");
    expect(classes.name).not.toContain("text-center");
  });

  it("follows the choice live, without reopening the panel", async () => {
    await mountPanel();
    expect(headClasses().tabs).toContain("justify-center");
    await act(async () => { setBotPanelHeadAlign("left"); });
    expect(headClasses().tabs).toContain("justify-start");
    expect(headClasses().head).toContain("items-start");
    await act(async () => { setBotPanelHeadAlign("center"); });
    expect(headClasses().head).toContain("items-center");
    expect(headClasses().mascotRow).toContain("justify-center");
  });
});
