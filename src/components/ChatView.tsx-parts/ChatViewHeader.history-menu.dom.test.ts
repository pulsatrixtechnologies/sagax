// @vitest-environment happy-dom
// History in the conversation's "..." menu (#9816): the row is there for a
// bot conversation, and pressing it asks for the run log narrowed to this
// conversation's bot.
import { act, createElement, type Dispatch } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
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

async function render() {
  const dispatched: Action[] = [];
  const dispatch = ((action: Action) => { dispatched.push(action); }) as Dispatch<Action>;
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
        panelOpen: false, pillPanelOpen: false, onTogglePanel: () => {}, showInspector: false, advanced: false,
        remoteClient: true, showThreads: false, confidential: false, messages: [], dataItem: null, place: "off", liveTools: new Set<string>(),
      }),
    }));
  });
  return dispatched;
}
const trigger = () => host!.querySelector<HTMLButtonElement>("[data-conversation-menu]")!;
const menuRow = () => document.body.querySelector<HTMLButtonElement>("[data-conversation-history]")!;

afterEach(() => {
  act(() => { root?.unmount(); });
  root = null;
  host?.remove();
  host = null;
});

describe("the conversation's ... menu carries History (#9816)", () => {
  it("opens the run log filtered on the conversation's bot", async () => {
    setLocale("en");
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    const dispatched = await render();
    expect(dispatched).toEqual([]);
    await act(async () => { trigger().click(); });
    const row = menuRow();
    expect(row.textContent).toContain("Run logs");
    await act(async () => { row.click(); });
    expect(dispatched).toEqual([{ type: "showRoutines", section: "logs", botId: "nova" }]);
  });
});