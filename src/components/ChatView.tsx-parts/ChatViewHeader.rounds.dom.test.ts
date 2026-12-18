// @vitest-environment happy-dom
// Interface layouts, lot D4a (M-20261217-036, #8348): under the `rounds` top (Claude
// Duet) the three round buttons over the column stand for the conversation's
// header, so its floating bar is not drawn; a call with this bot still gets
// the bar, which hosts the call's own controls. A layout with the pill on
// top keeps the bar.
import { act, createElement, type Dispatch } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { endCall, startCall } from "@/lib/call";
import { INTERFACE_LAYOUT_IDS, INTERFACE_LAYOUTS, interfaceLayoutChoice } from "@/lib/interface-layout";
import { BotEditorStore, initialState, type Action, type Bot } from "@/state/store";
import { ChatViewHeader } from "./ChatViewHeader";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot = {
  id: "nova", threadId: "nova-main", name: "Nova", title: "Desk", description: "",
  notifications: true, color: "violet", unread: false, messages: [],
  modelSelection: { instanceId: "gallery", model: "m" },
} as unknown as Bot;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

async function render() {
  const dispatch = (() => {}) as Dispatch<Action>;
  const store = { state: { ...initialState, connected: true, selectedId: bot.id, bots: [bot] }, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  const title = createElement("span", { "data-test-title": "" }, bot.name);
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
}
const bar = () => host!.querySelector("[data-chat-header-bar]");

afterEach(() => {
  act(() => { root?.unmount(); });
  root = null;
  host?.remove();
  host = null;
  endCall(bot.id);
  interfaceLayoutChoice.set("sagax");
});

describe("the conversation's header under each layout's top", () => {
  it("the rounds top stands for the header: no floating bar", async () => {
    interfaceLayoutChoice.set("duet");
    await render();
    expect(bar()).toBeNull();
  });

  it("a call with this bot keeps the bar, which holds the call", async () => {
    interfaceLayoutChoice.set("duet");
    startCall(bot.id);
    await render();
    expect(bar()).not.toBeNull();
  });

  it("a layout with the pill on top keeps today's bar", async () => {
    for (const id of INTERFACE_LAYOUT_IDS.filter((layout) => INTERFACE_LAYOUTS[layout].top === "pill")) {
      interfaceLayoutChoice.set(id);
      await render();
      expect(bar()).not.toBeNull();
    }
  });
});
