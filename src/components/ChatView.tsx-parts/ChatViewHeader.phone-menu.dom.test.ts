// @vitest-environment happy-dom
// #10022: at phone width the conversation's "..." menu was missing from the
// header in three layouts (in a browser, where no
// desktop strip folds the header), so nothing it holds could be reached there.
import { act, createElement, type Dispatch } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { INTERFACE_LAYOUT_IDS, interfaceLayoutChoice, messageBar } from "@/lib/interface-layout";
import { SIDEBAR_AUTO_RAIL_BELOW, SIDEBAR_DRAWER_BELOW } from "@/lib/sidebar-preferences";
import { hideInZone } from "@/lib/ui-layout/draft";
import { getUiLayout, resetUiLayoutStoreForTests, setUiLayout } from "@/lib/ui-layout/preference";
import { setLocale, t } from "@/lib/i18n";
import { UiCustomizeProvider, useUiCustomize } from "@/components/ui-customize";
import { BotEditorStore, initialState, type Action, type Bot, type Message } from "@/state/store";

vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  api: vi.fn(() => new Promise(() => {})),
}));
// Thread mode on, so the header has a task picker to keep reachable.
vi.mock("@/lib/thread-preferences", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/thread-preferences")>(),
  useThreadsMode: () => "header",
}));

const { ChatViewHeader } = await import("./ChatViewHeader");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot = {
  id: "nova", threadId: "nova-main", name: "Nova", title: "Desk", description: "",
  notifications: true, color: "violet", unread: false, messages: [],
  modelSelection: { instanceId: "gallery", model: "m" },
} as unknown as Bot;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

/** The window's width, as the header's media queries read it. */
function windowWidth(width: number) {
  vi.stubGlobal("matchMedia", (query: string) => {
    const [, size, unit] = /min-width:\s*(\d+)(px|rem)/.exec(query) ?? [];
    const min = Number(size ?? Number.NaN) * (unit === "rem" ? 16 : 1);
    return { matches: width >= min, media: query, addEventListener: () => {}, removeEventListener: () => {} };
  });
}

async function render(width: number, liveTools: ReadonlySet<string> = new Set<string>()) {
  setLocale("en");
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  windowWidth(width);
  const dispatch = (() => {}) as Dispatch<Action>;
  const store = { state: { ...initialState, connected: true, selectedId: bot.id, bots: [bot] }, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  const title = createElement("span", null, bot.name);
  const messages = [
    { id: "m1", role: "user", kind: "text", text: "hello", at: 1 },
    // A browser call with no result yet: running when `liveTools` holds it.
    { id: "m2", role: "bot", kind: "tool", tool: { name: "mcp__browser__navigate" }, at: 2 },
  ] as unknown as Message[];
  host ??= document.body.appendChild(document.createElement("div"));
  root ??= createRoot(host);
  await act(async () => {
    root!.render(createElement(BotEditorStore, {
      value: store as never,
      children: createElement(UiCustomizeProvider, null, createElement(CustomizeHandle), createElement(ChatViewHeader, {
        bot, state: { config: null, inspectorOpen: false }, dispatch, botPill: title, chatHeader: title,
        headerDragProps: {}, headerNoDragStyle: {}, controlsShiftStyle: undefined, macInset: false, browser: false,
        panelOpen: false, pillPanelOpen: false, onTogglePanel: () => {}, showInspector: false, advanced: false,
        remoteClient: false, showThreads: false, confidential: false, messages, dataItem: null, place: "off", liveTools,
      })),
    }));
  });
}

/** Stands for the right click that opens the Customize mode. */
let customize: () => void = () => {};
function CustomizeHandle() {
  const api = useUiCustomize();
  customize = () => api.begin();
  return null;
}

const menus = () => host!.querySelectorAll<HTMLButtonElement>("[data-conversation-menu]");
const rows = () => [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((row) => row.textContent);

afterEach(() => {
  act(() => { root?.unmount(); });
  root = null;
  host?.remove();
  host = null;
  resetUiLayoutStoreForTests();
  interfaceLayoutChoice.set("sagax");
  messageBar.set("compact");
  vi.unstubAllGlobals();
});

describe("the conversation menu at phone width (#10022)", () => {
  const widths = [SIDEBAR_DRAWER_BELOW - 30, SIDEBAR_DRAWER_BELOW + 80, SIDEBAR_AUTO_RAIL_BELOW + 700];

  it.each(INTERFACE_LAYOUT_IDS)("%s draws one menu at every width", async (layout) => {
    interfaceLayoutChoice.set(layout);
    for (const width of widths) {
      await render(width);
      expect(menus(), `${layout} at ${width}`).toHaveLength(1);
      act(() => { root?.unmount(); });
      root = null;
    }
  });

  it.each(["sagax", "grok"] as const)("%s keeps the task picker reachable from the menu", async (layout) => {
    interfaceLayoutChoice.set(layout);
    await render(390);
    await act(async () => { menus()[0]!.click(); });
    expect(rows()).toContain(t("chat.export.copy"));
    expect(rows()).toContain(t("task.switch"));
  });

  it.each(["sagax", "grok", "dots", "claude"] as const)("%s offers Watch from the menu while a tool uses the screen", async (layout) => {
    interfaceLayoutChoice.set(layout);
    await render(390, new Set(["m2"]));
    await act(async () => { menus()[0]!.click(); });
    expect(rows()).toContain(t("chat.watchScreen"));
  });

  it("claude keeps Watch a header button on a wide window, not a menu row", async () => {
    interfaceLayoutChoice.set("claude");
    await render(SIDEBAR_AUTO_RAIL_BELOW + 700, new Set(["m2"]));
    expect(host!.querySelector('[data-testid="watch-screen"]')).not.toBeNull();
    await act(async () => { menus()[0]!.click(); });
    expect(rows()).not.toContain(t("chat.watchScreen"));
  });

  // The split pane is hidden below 768px (SplitWorkspace's max-md), so a
  // split made there does nothing the person can see.
  it.each(INTERFACE_LAYOUT_IDS)("%s offers Split only where the split pane shows", async (layout) => {
    interfaceLayoutChoice.set(layout);
    for (const [width, offered] of [[390, false], [767, false], [768, true]] as const) {
      await render(width);
      await act(async () => { menus()[0]!.click(); });
      expect(rows().includes(t("splitView.splitRight")), `${layout} at ${width}`).toBe(offered);
      expect(rows().includes(t("splitView.splitDown")), `${layout} at ${width}`).toBe(offered);
      act(() => { root?.unmount(); });
      root = null;
    }
  });

  // In the Customize mode every control grows a handle and Hide: at phone
  // width the title takes its own row, so nothing covers anything.
  it.each(["sagax", "grok", "dots"] as const)("%s gives the title its own row in the Customize mode", async (layout) => {
    interfaceLayoutChoice.set(layout);
    await render(390);
    const bar = () => host!.querySelector("[data-chat-header-bar]")!;
    const center = () => host!.querySelector("[data-chat-header-center]")!;
    expect(bar().classList.contains("flex-wrap")).toBe(false);
    await act(async () => { customize(); });
    expect(bar().classList.contains("flex-wrap")).toBe(true);
    expect(center().classList.contains("basis-full")).toBe(true);
    expect(center().querySelector('[data-ui-movable="title"]')!.classList.contains("min-w-0")).toBe(true);
  });

  it("leaves the wide header and the breadcrumb header on one row in the Customize mode", async () => {
    for (const [layout, width] of [["sagax", 1440], ["claude", 390]] as const) {
      interfaceLayoutChoice.set(layout);
      await render(width);
      await act(async () => { customize(); });
      expect(host!.querySelector("[data-chat-header-bar]")!.classList.contains("flex-wrap"), layout).toBe(false);
      act(() => { root?.unmount(); });
      root = null;
    }
  });

  it("stays hidden when the person hid it in Customize", async () => {
    setUiLayout(hideInZone(getUiLayout(), "conversationHeader", "exportMenu"));
    await render(390);
    expect(menus()).toHaveLength(0);
  });
});
