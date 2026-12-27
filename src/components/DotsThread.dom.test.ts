// @vitest-environment happy-dom
// Interface presets, lot D5b (M-20261217-036, #8353): the Dots layout's
// conversation. The top bar draws the dot at the head of its thread (inside
// the bar, so it never covers the thread's first line) and "…", the profile,
// Call and the side pane; the composer keeps the mic, the call being in the
// bar; an empty conversation meets the bot. The default layout keeps its
// pill and its controls. What the person hid or moved in Customize's
// conversation header zone holds under Dots too (D-20261127-004).
import { act, createElement, type Dispatch } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Action, Bot } from "@/state/store";

vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false } }, ready: true }),
  useDesktopStrip: () => desktopStrip,
  useCaptionChrome: () => ({}),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { BotEditorStore, initialState } = await import("@/state/store");
const { ChatViewHeader } = await import("./ChatView.tsx-parts/ChatViewHeader");
const { EmptyChat } = await import("./ChatView.tsx-parts/chips");
const { ComposerVoiceButton } = await import("./ComposerVoiceButton");
const { interfaceLayoutChoice } = await import("@/lib/interface-layout");
const { isScreenPanelOpen, setScreenPanelOpen } = await import("@/lib/screen-panel");
const { setLocale } = await import("@/lib/i18n");
const { getUiLayout, setUiLayout, resetUiLayoutStoreForTests } = await import("@/lib/ui-layout/preference");
const { hideInZone } = await import("@/lib/ui-layout/draft");
setLocale("en");

const bot = {
  id: "iris", threadId: "t-iris", name: "Iris", title: "Infrastructure", description: "I look after the servers.",
  notifications: true, color: "orange", unread: false, messages: [], modelSelection: { instanceId: "test", model: "m" },
} as unknown as Bot;

let desktopStrip = false;
let root: Root;
let host: HTMLDivElement;
const togglePanel = vi.fn();
const $ = (selector: string) => host.querySelector<HTMLElement>(selector);

const sent = vi.fn();
function draw(node: ReturnType<typeof createElement>) {
  const dispatch = sent as Dispatch<Action>;
  const value = { state: { ...initialState, connected: true, selectedId: bot.id, bots: [bot] }, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  act(() => root.render(createElement(BotEditorStore, { value: value as never, children: node })));
}
function header() {
  const pill = createElement("span", { "data-bot-header-pill": "" }, bot.name);
  draw(createElement(ChatViewHeader, {
    bot, state: { config: null, inspectorOpen: false }, dispatch: () => {}, botPill: pill, chatHeader: pill,
    headerDragProps: {}, headerNoDragStyle: {}, controlsShiftStyle: undefined, macInset: false, browser: false,
    panelOpen: false, pillPanelOpen: false, onTogglePanel: togglePanel, showInspector: false, advanced: false,
    remoteClient: false, showThreads: false, confidential: false, messages: [], dataItem: null, place: "off", liveTools: new Set<string>(),
  }));
}

beforeEach(() => {
  desktopStrip = false;
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  togglePanel.mockReset();
  setScreenPanelOpen(false);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  interfaceLayoutChoice.set("sagax");
  resetUiLayoutStoreForTests();
});

describe("the Dots layout's conversation", () => {
  it("can move and hide the portrait without removing profile access", () => {
    interfaceLayoutChoice.set("dots");
    const layout = getUiLayout();
    const zone = layout.zones.botPanelButtons;
    setUiLayout({ ...layout, zones: { ...layout.zones, botPanelButtons: { ...zone, order: ["dotsName", ...zone.order.filter(id => id !== "dotsName")] } } });
    header();
    expect($("[data-dots-thread-head] button")?.hasAttribute("data-dots-open-profile")).toBe(true);
    act(() => setUiLayout(hideInZone(getUiLayout(), "botPanelButtons", "dotsWork")));
    expect($("[data-dots-open-work]")).toBeNull();
    expect($("[data-dots-open-profile]")).not.toBeNull();
  });

  it("keeps the pins pill out of the space needed for the two Dots buttons", () => {
    interfaceLayoutChoice.set("dots");
    header();
    expect($("[data-dots-bar] [data-pin-toggle]")).toBeNull();
    expect($("[data-dots-bar] [data-conversation-menu]")).not.toBeNull();
  });

  it("opens work from the portrait and the profile from the name", () => {
    interfaceLayoutChoice.set("dots");
    header();
    act(() => $("[data-dots-open-work]")!.click());
    expect(sent).toHaveBeenCalledWith(expect.objectContaining({ type: "toggleSettings", dotsWork: true, open: true }));
    act(() => $("[data-dots-open-profile]")!.click());
    expect(togglePanel).toHaveBeenCalled();
    togglePanel.mockClear();
  });

  it.each(["sagax", "grok", "claude"] as const)("keeps %s free of Dots entry points", (layout) => {
    interfaceLayoutChoice.set(layout);
    header();
    expect($("[data-dots-open-work], [data-dots-open-profile]")).toBeNull();
  });

  it.each([false, true])("lets the name shrink and reserves control space only once (passive %s)", (passive) => {
    interfaceLayoutChoice.set("dots");
    if (passive) {
      desktopStrip = true;
      setUiLayout(hideInZone(getUiLayout(), "conversationHeader", "botPanel"));
    }
    header();
    const head = $(`[data-ui-movable="title"] > span`)!;
    expect(head.classList.contains("max-w-[200px]")).toBe(true);
    expect(head.classList.contains("min-w-0")).toBe(true);
    expect((passive ? head.lastElementChild : head.querySelector("[data-dots-open-profile]"))?.classList.contains("max-w-full")).toBe(true);
    expect(head.closest("[data-chat-header-center]")?.classList.contains("@max-[30rem]/chathead:[--header-controls-reserve:0px]")).toBe(true);
  });

  // Lot D5b review (#8358): the profile and "…" are the header zone's
  // botPanel and exportMenu, so they come in the zone's order (its default:
  // the panel first) and wear the zone's ids, which the Customize mode moves
  // and hides; Call and the side pane are the layout's own, at the end.
  // The pin switch (focusPins, #11022) is a zone control like the others:
  // under Dots it wears its word ("My pins") as its name.
  it("the bar draws the dot at the head of its thread, inside the bar, then the profile and … in the header zone's order, Call and the side pane", () => {
    interfaceLayoutChoice.set("dots");
    header();
    const head = $("[data-dots-thread-head]")!;
    expect(head.textContent).toBe("Iris");
    expect(head.closest("[data-chat-header-bar]")).not.toBeNull();
    expect($("[data-bot-header-pill]")).toBeNull();
    const bar = $("[data-dots-bar]")!;
    // Call is the bot's own call button (its label says what a call needs here)
    expect([...bar.querySelectorAll<HTMLElement>("button")].map((button) => button.dataset.callTarget ? `call ${button.dataset.callTarget}` : button.getAttribute("aria-label") ?? button.textContent?.trim()))
      .toEqual(["Open the bot panel", "More options", "My pins", "call iris", "Bot’s screen"]);
    expect([...bar.querySelectorAll<HTMLElement>('[data-ui-zone="conversationHeader"]')].map((item) => item.dataset.uiMovable)).toEqual(["botPanel", "exportMenu", "liveCall", "focusPins"]);
  });

  it("a control the person hid in the header zone stays hidden under Dots, a moved one keeps its place (D-20261127-004)", () => {
    interfaceLayoutChoice.set("dots");
    setUiLayout(hideInZone(hideInZone(hideInZone(getUiLayout(), "conversationHeader", "exportMenu"), "conversationHeader", "botPanel"), "conversationHeader", "focusPins"));
    header();
    expect($("[data-dots-bar] [data-conversation-menu]")).toBeNull();
    expect($("[data-dots-bar] [data-chat-bot-panel]")).toBeNull();
    expect($("[data-dots-bar] [data-pin-toggle]")).toBeNull();
    expect($("[data-dots-bar] [data-dots-screen-pane]")).not.toBeNull();
    act(() => root.render(createElement("div")));
    resetUiLayoutStoreForTests();
    const layout = getUiLayout();
    setUiLayout({ ...layout, zones: { ...layout.zones, conversationHeader: { order: ["title", "exportMenu", "liveCall", "botPanel", "tasks"], hidden: [] } } });
    header();
    expect([...$("[data-dots-bar]")!.querySelectorAll<HTMLElement>('[data-ui-zone="conversationHeader"]')].map((item) => item.dataset.uiMovable)).toEqual(["exportMenu", "liveCall", "botPanel", "focusPins"]);
  });

  it("the profile opens the bot's panel, the pane the bot's screen", () => {
    interfaceLayoutChoice.set("dots");
    header();
    act(() => { $("[data-dots-bar] [data-chat-bot-panel]")!.click(); });
    expect(togglePanel).toHaveBeenCalledTimes(1);
    act(() => { $("[data-dots-bar] [data-dots-screen-pane]")!.click(); });
    expect(isScreenPanelOpen()).toBe(true);
    expect($("[data-dots-screen-pane]")!.getAttribute("aria-pressed")).toBe("true");
  });

  it("the composer keeps the mic: the call is drawn once, in the bar", () => {
    interfaceLayoutChoice.set("dots");
    draw(createElement(ComposerVoiceButton, {
      dictation: createElement("button", { type: "button", "data-composer-mic": "" }),
      conversation: createElement("button", { type: "button", "data-composer-voice": "" }),
      engine: "native",
    }));
    expect($("[data-composer-mic]")).not.toBeNull();
    expect($("[data-composer-voice]")).toBeNull();
  });

  it("greets in a dated reply using the profile", () => {
    interfaceLayoutChoice.set("dots");
    draw(createElement(EmptyChat, { bot }));
    const meet = $("[data-dots-meet]")!;
    expect(meet.querySelector('[data-testid="transcript-date"]')).not.toBeNull();
    expect(meet.querySelector("[data-chat-bubble]")?.textContent).toContain(bot.title);
    expect(bot.messages).toEqual([]);
    expect(meet.textContent).toContain("Iris");
    expect(meet.textContent).toContain("I look after the servers.");
  });

  it("keeps the advanced welcome a named reply and refreshes its date", () => {
    interfaceLayoutChoice.set("dots");
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 5, 1, 23, 59));
      draw(createElement(EmptyChat, { bot }));
      const date = $('[data-testid="transcript-date"]')!;
      const before = date.textContent;
      expect($('[data-dots-meet] [role="article"]')?.getAttribute("aria-label")).toBe("Message from Iris");
      expect($("[data-dots-meet] :is(button, [role=button], input)")).toBeNull();
      act(() => vi.advanceTimersByTime(60_000));
      expect(date.textContent).not.toBe(before);
      expect(date.textContent).toContain("Today");
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads one short plain sentence and ignores stale projects and empty titles", () => {
    interfaceLayoutChoice.set("dots");
    const profile = { ...bot, title: "  ", projects: [], tasks: [{ threadId: bot.threadId, title: "", projectId: "gone", createdAt: 1, updatedAt: 1 }] };
    const greet = (description: string) => {
      draw(createElement(EmptyChat, { bot: { ...profile, description } }));
      return $("[data-chat-bubble]")!.textContent!;
    };
    expect(greet("I manage **servers**. More.")).toContain("servers. Tell me");
    expect(greet("Need help?")).not.toContain("?");
    const long = greet("**Help** with [tickets](https://example.org) and `reports` ".repeat(40));
    expect(long).toContain("Help with tickets and reports");
    expect(long).not.toMatch(/[*`]|https/);
    expect(long).toContain("… Tell me");
    expect(long.length).toBeLessThan(280);
  });

  it("separates a French profile without punctuation from a free-form role", () => {
    interfaceLayoutChoice.set("dots");
    setLocale("fr");
    try {
      draw(createElement(EmptyChat, { bot: { ...bot, title: "**Dev Ops**", description: "Je m’occupe des serveurs" } }));
      expect(host.textContent).toContain("Je m’occupe des serveurs. Mon rôle, c’est « Dev Ops ». Je peux t’aider");
    } finally {
      setLocale("en");
    }
  });

  it("updates the suggestion with the current project only, without writing a message", () => {
    interfaceLayoutChoice.set("dots");
    const empty = { ...bot, title: "", description: "", messages: [] };
    draw(createElement(EmptyChat, { bot: empty }));
    expect(host.textContent).toContain("first step");
    const tasks = ["other", bot.threadId].map(threadId => ({ threadId, title: "", projectId: threadId, createdAt: 1, updatedAt: 1 }));
    const projects = [{ id: "other", name: "Other project" }, { id: bot.threadId, name: "Launch" }];
    draw(createElement(EmptyChat, { bot: { ...empty, tasks, projects } }));
    expect(host.textContent).toContain("Launch");
    expect(host.querySelectorAll("[data-dots-suggestion]")).toHaveLength(2);
    expect(host.textContent).not.toContain("Other project");
    expect(empty.messages).toEqual([]);
  });

  it("the default layout keeps its pill, its controls and its plain empty conversation", () => {
    header();
    expect($("[data-bot-header-pill]")).not.toBeNull();
    expect($("[data-dots-bar], [data-dots-thread-head]")).toBeNull();
    expect($("[data-chat-bot-panel]")).not.toBeNull();
    act(() => root.render(createElement("div")));
    draw(createElement(EmptyChat, { bot }));
    expect($("[data-dots-meet], [data-dots-meet-face]")).toBeNull();
    expect(host.textContent).toContain("I look after the servers.");
  });
});
