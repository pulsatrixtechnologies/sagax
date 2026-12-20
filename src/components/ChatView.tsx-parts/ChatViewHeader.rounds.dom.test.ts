// @vitest-environment happy-dom
// Interface layouts, lot D4a (M-20261217-036, #8348): under the `rounds` top (Claude
// Duet) the three round buttons over the column stand for the conversation's
// header, so its floating bar is not drawn; a call with this bot still gets
// the bar, which hosts the call's own controls. A layout with the pill on
// top keeps the bar.
// The review of #8360: no function of the bar is lost there. What it held
// moves into the rounds row (src/components/rounds-slot.tsx): the pinned
// pages after the menu round; a call with another bot and "…" before the
// account round, "…" now holding Share and Watch. Customize mode still sees
// the header's zone, and outside the frame (no rounds row) the bar stays.
import { act, createElement, type Dispatch } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { endCall, startCall } from "@/lib/call";
import { configureLiveMedia, resetLiveMedia, startLiveCall } from "@/lib/live-call-media";
import { INTERFACE_LAYOUT_IDS, INTERFACE_LAYOUTS, interfaceLayoutChoice } from "@/lib/interface-layout";
import { selectLayoutForViewport } from "@/testing/layout-viewport";
import { resetWebPanelsForTests, setWebPanels } from "@/lib/web-panel-preferences";
import { getUiLayout, resetUiLayoutStoreForTests, setUiLayout } from "@/lib/ui-layout/preference";
import { hideInZone } from "@/lib/ui-layout/draft";
import { setLocale } from "@/lib/i18n";
import { BotEditorStore, initialState, type Action, type Bot, type Message } from "@/state/store";
import { RoundsSlotsContext } from "../rounds-slot";
import { ChatViewHeader } from "./ChatViewHeader";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot = {
  id: "nova", threadId: "nova-main", name: "Nova", title: "Desk", description: "",
  notifications: true, color: "violet", unread: false, messages: [],
  modelSelection: { instanceId: "gallery", model: "m" },
} as unknown as Bot;
const atlas = { ...bot, id: "atlas", threadId: "atlas-main", name: "Atlas", color: "green" } as Bot;
// a running tool on the bot's computer: the bar offered Watch
const working = [{ id: "tool", role: "bot", kind: "activity", at: 1, tool: { name: "mcp__computer__click" } } as Message];

let root: Root | null = null;
let host: HTMLDivElement | null = null;

async function render({ frame = false, messages = [] as Message[], liveTools = new Set<string>() } = {}) {
  const dispatch = vi.fn<Dispatch<Action>>();
  const store = { state: { ...initialState, connected: true, selectedId: bot.id, bots: [bot, atlas] }, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  const title = createElement("span", { "data-test-title": "" }, bot.name);
  if (!host) {
    // the rounds row's two free sides, as LayoutFrame gives them, then the header's own mount
    host = document.body.appendChild(document.createElement("div"));
    host.innerHTML = "<div data-test-start></div><div data-test-end></div><div data-test-mount></div>";
  }
  root ??= createRoot(host.querySelector<HTMLElement>("[data-test-mount]")!);
  const start = host.querySelector<HTMLElement>("[data-test-start]")!;
  const end = host.querySelector<HTMLElement>("[data-test-end]")!;
  const header = createElement(ChatViewHeader, {
    bot, state: { config: null, inspectorOpen: false }, dispatch, botPill: title, chatHeader: title,
    headerDragProps: {}, headerNoDragStyle: {}, controlsShiftStyle: undefined, macInset: false, browser: false,
    panelOpen: false, pillPanelOpen: false, onTogglePanel: () => {}, showInspector: false, advanced: false,
    remoteClient: true, showThreads: false, confidential: false, messages, dataItem: null, place: "cloud", liveTools,
  });
  await act(async () => {
    root!.render(createElement(BotEditorStore, {
      value: store as never,
      children: frame ? createElement(RoundsSlotsContext, { value: { start, end } }, header) : header,
    }));
  });
  return dispatch;
}
const bar = () => host!.querySelector("[data-chat-header-bar]");
const start = () => host!.querySelector<HTMLElement>("[data-test-start]")!;
const end = () => host!.querySelector<HTMLElement>("[data-test-end]")!;

async function openMenu() {
  await act(async () => { end().querySelector<HTMLButtonElement>("[data-conversation-menu]")!.click(); });
}

afterEach(() => {
  act(() => { root?.unmount(); });
  root = null;
  host?.remove();
  host = null;
  endCall(bot.id);
  resetLiveMedia();
  resetWebPanelsForTests();
  resetUiLayoutStoreForTests();
  interfaceLayoutChoice.set("sagax");
  vi.unstubAllGlobals();
});

describe("the conversation's header under each layout's top", () => {
  it.each(INTERFACE_LAYOUT_IDS)("saves the delay on the displayed thread in %s", async (layout) => {
    selectLayoutForViewport(layout);
    const dispatch = await render({ frame: true });
    await act(async () => { host!.querySelector<HTMLButtonElement>("[data-conversation-menu]")!.click(); });
    await act(async () => { document.querySelector<HTMLButtonElement>("[data-follow-up]")!.click(); });
    const minutes = document.querySelector<HTMLInputElement>('input[name="minutes"]')!;
    minutes.value = "20";
    await act(async () => { minutes.form!.requestSubmit(); });
    expect(dispatch).toHaveBeenCalledWith({
      type: "updateTask", botId: bot.id, threadId: bot.threadId, patch: { followUpMinutes: 20 },
    });
  });

  it("the rounds top stands for the header: no floating bar, its pieces in the rounds row", async () => {
    setLocale("en");
    selectLayoutForViewport("duet");
    setWebPanels([{ id: "panel-0", name: "Harbor report", page: { pageId: "harborPage0", botId: "nova", threadId: "nova-main" } }]);
    await render({ frame: true });
    expect(bar()).toBeNull();
    // the pinned pages after the menu round, "…" before the account round
    expect(start().querySelector("[data-chat-pinned-pages]")).not.toBeNull();
    expect(end().querySelector("[data-conversation-menu]")).not.toBeNull();
    // Customize mode reads the header's zone there (D-20261127-004)
    expect(end().querySelector("[data-ui-customize-zone='conversationHeader']")).not.toBeNull();
    // the share pill moved into "…"
    expect(end().querySelector("[data-chat-share-pill]")).toBeNull();
  });

  it("a call with another bot keeps its chip in the rounds row", async () => {
    selectLayoutForViewport("duet");
    // the microphone prompt never answers: the call stays "starting"
    configureLiveMedia({ getUserMedia: () => new Promise<MediaStream>(() => {}) });
    void startLiveCall({ botId: "atlas", threadId: "atlas-main" });
    await render({ frame: true });
    expect(end().querySelector("[data-live-chip='call']")).not.toBeNull();
  });

  it("\"…\" holds Share and, while the bot works on its screen, Watch", async () => {
    setLocale("en");
    selectLayoutForViewport("duet");
    await render({ frame: true, messages: working, liveTools: new Set(["tool"]) });
    expect(end().querySelector("[data-testid='watch-screen']")).toBeNull();
    await openMenu();
    // the open menu portals to the body (#8499), so its rows live there
    const share = document.querySelector<HTMLButtonElement>("[data-conversation-share]");
    expect(share?.textContent).toBe("Private");
    expect(document.querySelector("[data-conversation-watch]")?.textContent).toBe("Watch");
    await act(async () => { share!.click(); });
    expect(document.querySelector("[data-bot-share-popover]")).not.toBeNull();
  });

  it("\"…\" hidden from the header's zone leaves Share and Watch as their pills", async () => {
    selectLayoutForViewport("duet");
    setUiLayout(hideInZone(getUiLayout(), "conversationHeader", "exportMenu"));
    await render({ frame: true, messages: working, liveTools: new Set(["tool"]) });
    expect(end().querySelector("[data-conversation-menu]")).toBeNull();
    expect(end().querySelector("[data-chat-share-pill]")).not.toBeNull();
    expect(end().querySelector("[data-testid='watch-screen']")).not.toBeNull();
  });

  it("outside the frame, with no rounds row to hold them, the bar stays", async () => {
    selectLayoutForViewport("duet");
    await render();
    expect(bar()).not.toBeNull();
  });

  it("a call with this bot keeps the bar, which holds the call", async () => {
    selectLayoutForViewport("duet");
    startCall(bot.id);
    await render({ frame: true });
    expect(bar()).not.toBeNull();
  });

  it("a layout with the pill on top keeps today's bar", async () => {
    for (const id of INTERFACE_LAYOUT_IDS.filter((layout) => INTERFACE_LAYOUTS[layout].top === "pill")) {
      interfaceLayoutChoice.set(id);
      await render({ frame: true });
      expect(bar()).not.toBeNull();
      expect(end().childElementCount).toBe(0);
    }
  });
});
