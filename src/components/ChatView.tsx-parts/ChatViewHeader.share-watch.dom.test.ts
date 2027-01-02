// @vitest-environment happy-dom
// #11815: Share and Watch are elements of the header like their neighbours:
// the Customize mode hides them, in every layout that draws them, and brings
// them back. Hidden, they leave the conversation's menu too.
import { press } from "../ui-customize/customize-driver.fixture";
import { act, createElement, type Dispatch, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { INTERFACE_LAYOUT_IDS, interfaceLayoutChoice } from "@/lib/interface-layout";
import { SIDEBAR_AUTO_RAIL_BELOW } from "@/lib/sidebar-preferences";
import { setLocale, t } from "@/lib/i18n";
import { getUiLayout, resetUiLayoutStoreForTests } from "@/lib/ui-layout/preference";
import { BotEditorStore, initialState, type Action, type Bot, type Message } from "@/state/store";

vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  api: vi.fn(() => new Promise(() => {})),
}));
vi.mock("../DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("../DesktopCapabilities")>(),
  useDesktopStrip: () => desktop,
}));

const { ChatViewHeader } = await import("./ChatViewHeader");
const { ConfirmProvider } = await import("../ConfirmProvider");
const { UiCustomizeProvider, useUiCustomize } = await import("../ui-customize/UiCustomizeMode");
const { UiCustomizeChrome } = await import("../ui-customize/UiCustomizeChrome");
type UiCustomizeApi = import("../ui-customize/UiCustomizeMode").UiCustomizeApi;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot = {
  id: "nova", threadId: "nova-main", name: "Nova", title: "Desk", description: "",
  notifications: true, color: "violet", unread: false, messages: [],
  modelSelection: { instanceId: "gallery", model: "m" },
} as unknown as Bot;

// A browser call with no result yet: the bot is using its screen.
const messages = [{ id: "m1", role: "bot", kind: "tool", tool: { name: "mcp__browser__navigate" }, at: 1 }] as unknown as Message[];

let desktop = false;
let root: Root | null = null;
let host: HTMLDivElement | null = null;
let api: UiCustomizeApi | null = null;

function Probe() {
  api = useUiCustomize();
  return null as ReactNode;
}

async function render(layout: (typeof INTERFACE_LAYOUT_IDS)[number], width: number) {
  setLocale("en");
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.stubGlobal("matchMedia", (query: string) => {
    const [, size, unit] = /min-width:\s*(\d+)(px|rem)/.exec(query) ?? [];
    return { matches: width >= Number(size ?? Number.NaN) * (unit === "rem" ? 16 : 1), media: query, addEventListener: () => {}, removeEventListener: () => {} };
  });
  interfaceLayoutChoice.set(layout);
  const dispatch = (() => {}) as Dispatch<Action>;
  const store = { state: { ...initialState, connected: true, selectedId: bot.id, bots: [bot] }, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  const title = createElement("span", null, bot.name);
  host ??= document.body.appendChild(document.createElement("div"));
  root ??= createRoot(host);
  await act(async () => {
    root!.render(createElement(BotEditorStore, {
      value: store as never,
      children: createElement(ConfirmProvider, null,
        createElement(UiCustomizeProvider, null, createElement(UiCustomizeChrome),
          createElement(Probe, null),
          createElement(ChatViewHeader, {
            bot, state: { config: null, inspectorOpen: false }, dispatch, botPill: title, chatHeader: title,
            headerDragProps: {}, headerNoDragStyle: {}, controlsShiftStyle: undefined, macInset: false, browser: false,
            panelOpen: false, pillPanelOpen: false, onTogglePanel: () => {}, showInspector: false, advanced: false,
            remoteClient: false, showThreads: false, confidential: false, messages, dataItem: null, place: "off", liveTools: new Set(["m1"]),
          }),
        )),
    }));
  });
}

const share = () => host!.querySelector("[data-chat-share-pill]");
const watch = () => host!.querySelector('[data-testid="watch-screen"]');
const WIDE = SIDEBAR_AUTO_RAIL_BELOW + 700;
const restore = (id: string) => act(async () => { document.querySelector<HTMLButtonElement>(`[data-ui-customize-restore="${id}"]`)!.click(); });
const menuRows = async () => {
  await act(async () => { host!.querySelector<HTMLButtonElement>("[data-conversation-menu]")!.click(); });
  return [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((row) => row.textContent);
};

afterEach(() => {
  act(() => { root?.unmount(); });
  root = null;
  host?.remove();
  host = null;
  api = null;
  desktop = false;
  resetUiLayoutStoreForTests();
  interfaceLayoutChoice.set("sagax");
  vi.unstubAllGlobals();
});

async function hidesAndReturns(id: "share" | "watchScreen", drawn: () => Element | null) {
  expect(drawn()).not.toBeNull();
  await act(async () => { api!.begin(null); });
  press(id, "eye");
  expect(drawn()).toBeNull();
  await act(async () => { api!.save(); });
  expect(getUiLayout().zones.conversationHeader.hidden).toEqual([id]);
  expect(drawn()).toBeNull();
  await act(async () => { api!.begin(null); });
  await restore(id);
  expect(drawn()).not.toBeNull();
  await act(async () => { api!.save(); });
  expect(getUiLayout().zones.conversationHeader.hidden).toEqual([]);
  expect(drawn()).not.toBeNull();
}

describe("Customize and the header's Share and Watch (#11815)", () => {
  // Dots draws neither in a browser: its bar is the call and the screen pane.
  it.each(["sagax", "grok", "claude"] as const)("hides Share and brings it back in the %s layout", async (layout) => {
    await render(layout, WIDE);
    await hidesAndReturns("share", share);
  });

  it.each(["sagax", "grok", "claude"] as const)("hides Watch and brings it back in the %s layout", async (layout) => {
    await render(layout, WIDE);
    await hidesAndReturns("watchScreen", watch);
  });

  it.each(INTERFACE_LAYOUT_IDS)("hides Share and brings it back in the desktop window's %s layout", async (layout) => {
    desktop = true;
    await render(layout, WIDE);
    await hidesAndReturns("share", share);
  });

  it("keeps Share, then Watch, first in the row, with no box of their own", async () => {
    await render("claude", WIDE);
    const row = [...host!.querySelector("[data-chathead-controls]")!.children] as HTMLElement[];
    expect(row.slice(0, 2).map((node) => node.dataset.uiMovable)).toEqual(["share", "watchScreen"]);
    for (const node of row.slice(0, 2)) expect(node.style.display).toBe("contents");
  });

  it("takes both out of the menu that holds them at phone width, and lists them there", async () => {
    await render("claude", 390);
    await act(async () => { api!.begin(null); });
    const undrawn = () => [...document.querySelectorAll("[data-ui-customize-undrawn] [data-ui-movable]")].map((node) => node.getAttribute("data-ui-movable"));
    expect(undrawn()).toEqual(expect.arrayContaining(["share", "watchScreen"]));
    await act(async () => { api!.hide("conversationHeader", "share"); api!.hide("conversationHeader", "watchScreen"); });
    await act(async () => { api!.save(); });
    const rows = await menuRows();
    expect(rows).toContain(t("chat.export.copy"));
    expect(rows).not.toContain(t("chat.watchScreen"));
    expect(document.querySelector("[data-conversation-share]")).toBeNull();
  });
});
