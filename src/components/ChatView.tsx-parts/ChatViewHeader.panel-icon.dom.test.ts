// @vitest-environment happy-dom
// Interface layouts, lot D6 (M-20261217-036, #8351): the header button that
// opens the bot panel wears the layout's `panelIcon`. The grok layout's is
// the gear, as the reference app's header draws it; every other layout keeps the panel
// icon. Same button, same action, same label.
import { act, createElement, type Dispatch } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { INTERFACE_LAYOUT_IDS, INTERFACE_LAYOUTS, interfaceLayoutChoice } from "@/lib/interface-layout";
import { moveInZone } from "@/lib/ui-layout/draft";
import { getUiLayout, resetUiLayoutStoreForTests, setUiLayout } from "@/lib/ui-layout/preference";
import { setLocale, t } from "@/lib/i18n";
import { BotEditorStore, initialState, type Action, type Bot } from "@/state/store";

vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  api: vi.fn(() => new Promise(() => {})),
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
let toggled = 0;

async function render() {
  const dispatch = (() => {}) as Dispatch<Action>;
  const store = { state: { ...initialState, connected: true, selectedId: bot.id, bots: [bot] }, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  const title = createElement("span", null, bot.name);
  host ??= document.body.appendChild(document.createElement("div"));
  root ??= createRoot(host);
  await act(async () => {
    root!.render(createElement(BotEditorStore, {
      value: store as never,
      children: createElement(ChatViewHeader, {
        bot, state: { config: null, inspectorOpen: false }, dispatch, botPill: title, chatHeader: title,
        headerDragProps: {}, headerNoDragStyle: {}, controlsShiftStyle: undefined, macInset: false, browser: false,
        panelOpen: false, pillPanelOpen: false, onTogglePanel: () => { toggled += 1; }, showInspector: false, advanced: false,
        remoteClient: false, showThreads: false, confidential: false, messages: [], dataItem: null, place: "off", liveTools: new Set<string>(),
      }),
    }));
  });
}
const button = () => host!.querySelector<HTMLButtonElement>("[data-chat-bot-panel]")!;
const icon = () => button().querySelector("svg")!.getAttribute("class") ?? "";

afterEach(() => {
  act(() => { root?.unmount(); });
  root = null;
  host?.remove();
  host = null;
  toggled = 0;
  resetUiLayoutStoreForTests();
  interfaceLayoutChoice.set("sagax");
  vi.unstubAllGlobals();
});

describe("the panel button's icon comes from the layout", () => {
  it("gear: the grok layout, same label and same action", async () => {
    setLocale("en");
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    interfaceLayoutChoice.set("grok");
    await render();
    expect(icon()).toContain("lucide-settings");
    expect(icon()).not.toContain("lucide-panel-right");
    expect(button().getAttribute("aria-label")).toBe(t("chat.openPanel"));
    await act(async () => { button().click(); });
    expect(toggled).toBe(1);
  });

  it("panel: every other layout keeps today's icon", async () => {
    setLocale("en");
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    for (const id of INTERFACE_LAYOUT_IDS.filter((layout) => INTERFACE_LAYOUTS[layout].panelIcon === "panel" && INTERFACE_LAYOUTS[layout].top === "pill")) {
      interfaceLayoutChoice.set(id);
      await render();
      expect(icon(), id).toContain("lucide-panel-right");
      expect(button().getAttribute("aria-label"), id).toBe(t("chat.openPanel"));
    }
  });
});

it("keeps unique header ids when the menu moves before the panel button", async () => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  await render();
  const ids = () => {
    const nodes = host!.querySelectorAll<HTMLElement>("[data-chat-bot-panel], [data-conversation-menu]");
    return [...nodes].map(node => node.closest("[data-ui-id]")?.getAttribute("data-ui-id"));
  };
  expect(ids()).toEqual(["chat.header.botPanel", "chat.header.exportMenu"]);
  button().focus();
  await act(async () => { setUiLayout(moveInZone(getUiLayout(), "conversationHeader", "exportMenu", 0)); });
  expect(ids()).toEqual(["chat.header.exportMenu", "chat.header.botPanel"]);
  expect(document.activeElement).toBe(button());
  expect(host!.querySelectorAll('[data-ui-id="chat.header.title"]')).toHaveLength(1);
});
