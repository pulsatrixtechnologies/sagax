// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement, type Dispatch } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { SETTINGS } from "../../shared/settings-actions";
import { USER_PREFERENCE_KEYS } from "../../shared/user-preferences";
import { BotChatHeader } from "../components/BotHeaderPill";
import { ChatHeaderBar } from "../components/ChatHeaderBar";
import { ChatViewHeader } from "../components/ChatView.tsx-parts/ChatViewHeader";
import { useChatViewPresence } from "../components/ChatView.tsx-parts/useChatViewPresence";
import { BotEditorStore, initialState, type Action, type Bot } from "../state/store";
import {
  CONVERSATION_HEADER_KEY,
  CONVERSATION_HEADERS,
  conversationHeaderChoice,
  parseConversationHeader,
  setConversationHeader,
} from "./conversation-header";
import { INTERFACE_LAYOUT_IDS, INTERFACE_LAYOUTS, interfaceLayoutChoice } from "./interface-layout";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pepper = {
  id: "pepper",
  threadId: "pepper-main",
  name: "Pepper",
  title: "Research",
  description: "",
  notifications: true,
  color: "violet",
  unread: false,
  messages: [],
  modelSelection: { instanceId: "gallery", model: "m" },
} as unknown as Bot;

/** The header the conversation actually draws: the presence hook builds the
 * pill (fill or plain title) and the bar places it from the same choice. */
function ChosenHeader() {
  const dispatch = (() => {}) as Dispatch<Action>;
  const presence = useChatViewPresence({
    bot: pepper,
    profile: pepper,
    messages: [],
    dispatch,
    state: { config: null, panelOwner: null },
    pillPanelOpen: false,
    mascotMotion: null,
    pendingQueued: {},
    canWrite: false,
    openPage: null,
    pageCover: false,
    composerDockHeight: 0,
    liveTurns: new Set<string>(),
  });
  return createElement(ChatViewHeader, {
    bot: pepper,
    state: { config: null, inspectorOpen: false },
    dispatch,
    botPill: presence.botPill,
    chatHeader: presence.chatHeader,
    headerDragProps: {},
    headerNoDragStyle: {},
    controlsShiftStyle: undefined,
    macInset: false,
    browser: false,
    panelOpen: false,
    pillPanelOpen: false,
    onTogglePanel: () => {},
    showInspector: false,
    advanced: false,
    remoteClient: true,
    showThreads: false,
    confidential: false,
    messages: [],
    dataItem: null,
    place: "off",
    liveTools: new Set<string>(),
  });
}

// The owner, 2026-11-23: the centred pill and the plain title at the top left
// are both fine; the person chooses in Settings > Appearance, the pill is the
// default (#4536).
describe("conversation header: centred pill or title at the top left (#4536)", () => {
  afterEach(() => {
    setConversationHeader("pill");
    interfaceLayoutChoice.set("sagax");
    try {
      globalThis.localStorage?.removeItem(CONVERSATION_HEADER_KEY);
    } catch {
      // jsdom without storage
    }
  });

  it("is one of the person's synced appearance keys, and a setting a bot can change", () => {
    expect(USER_PREFERENCE_KEYS).toContain(CONVERSATION_HEADER_KEY);
    const spec = SETTINGS.find((setting) => setting.key === "appearance.conversationHeader");
    expect(spec?.value).toBe("enum:pill|title");
    expect(spec?.where).toContain("Conversation");
  });

  it("defaults to the centred pill and persists the two choices", () => {
    expect(CONVERSATION_HEADERS).toEqual(["pill", "title"]);
    expect(conversationHeaderChoice.get()).toBe("pill");
    expect(parseConversationHeader(null)).toBe("pill");
    expect(parseConversationHeader("nope")).toBe("pill");
    expect(parseConversationHeader("title")).toBe("title");
    setConversationHeader("title");
    expect(conversationHeaderChoice.get()).toBe("title");
    setConversationHeader("pill");
    expect(conversationHeaderChoice.get()).toBe("pill");
  });

  // The bar also aligns left when a breadcrumb is showing, so the align
  // expression is the breadcrumb or the title choice. The rendered test below
  // draws that; this keeps the source line that matches ChatViewHeader.
  // import.meta.dirname: this file runs in happy-dom, whose URL is not a file
  // URL, so readFileSync rejects new URL(..., import.meta.url).
  it("the header source aligns left for a breadcrumb or a title, and the title drops the pill fill", () => {
    const header = readFileSync(join(import.meta.dirname, "../components/ChatView.tsx-parts/ChatViewHeader.tsx"), "utf8");
    expect(header).toMatch(/align=\{breadcrumb \|\| conversationHeader === "title" \? "start" : "center"\}/);
    const presence = readFileSync(join(import.meta.dirname, "../components/ChatView.tsx-parts/useChatViewPresence.tsx"), "utf8");
    expect(presence).toMatch(/plain=\{conversationHeader === "title"\}/);
  });

  it("the conversation draws the look the person chose: the bar's alignment and the pill's fill follow the choice", async () => {
    // Drawn, not read from source: a breadcrumb top also sits at the left,
    // so the align expression is no longer the choice alone (#8439).
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const draw = async () => {
      const store = {
        state: { ...initialState, connected: true, selectedId: pepper.id, bots: [pepper] },
        dispatch: (() => {}) as Dispatch<Action>,
        flushBotPatches: async () => null,
        refreshInstances: async () => {},
        refreshModels: async () => {},
      };
      await act(async () => {
        root.render(createElement(BotEditorStore, { value: store as never, children: createElement(ChosenHeader) }));
      });
    };
    const align = () => host.querySelector("[data-chat-header-align]")?.getAttribute("data-chat-header-align");
    const barClass = () => host.querySelector("[data-chat-header-bar]")?.getAttribute("class") ?? "";
    const pillClass = () => host.querySelector("[data-chat-pill]")?.getAttribute("class") ?? "";
    const pill = () => host.querySelector("[data-chat-pill]");
    try {
      interfaceLayoutChoice.set("sagax");
      setConversationHeader("pill");
      await draw();
      expect(align()).toBe("center");
      expect(barClass()).not.toContain("bg-app");
      expect(pill()?.hasAttribute("data-chat-title")).toBe(false);
      expect(pillClass()).toContain("rounded-full");

      await act(async () => { setConversationHeader("title"); });
      await draw();
      expect(align()).toBe("start");
      expect(barClass()).toContain("bg-app");
      expect(pill()?.hasAttribute("data-chat-title")).toBe(true);
      expect(pillClass()).not.toContain("rounded-full");

      const breadcrumbTop = INTERFACE_LAYOUT_IDS.find((id) => INTERFACE_LAYOUTS[id].top === "breadcrumb");
      if (!breadcrumbTop) throw new Error("a layout with a breadcrumb top is required");
      await act(async () => {
        setConversationHeader("pill");
        interfaceLayoutChoice.set(breadcrumbTop);
      });
      await draw();
      expect(align()).toBe("start");
      expect(host.querySelector("[data-chat-breadcrumb]")).not.toBeNull();
    } finally {
      await act(async () => { root.unmount(); });
      host.remove();
    }
  });

  it("pill: centred on the column, with the pill's fill; title: at the left, on the chat ground, no fill", () => {
    const name = (plain: boolean) => createElement(BotChatHeader, { name: "Pepper", label: "Research", panelOpen: false, plain, onToggle: () => {}, avatar: createElement("span") });
    const pill = renderToStaticMarkup(createElement(ChatHeaderBar, { align: "center", center: name(false) }));
    expect(pill).toContain('data-chat-header-align="center"');
    expect(pill).toContain("m-auto");
    expect(pill).toContain("rounded-full");
    expect(pill).not.toContain("data-chat-title");
    const title = renderToStaticMarkup(createElement(ChatHeaderBar, { align: "start", center: name(true) }));
    expect(title).toContain('data-chat-header-align="start"');
    expect(title).toContain("bg-app");
    expect(title).toContain("data-chat-title");
    expect(title).not.toContain("rounded-full");
  });

  it("has its row in Settings > Appearance > Conversation, beside the space under the composer", () => {
    const page = readFileSync(join(import.meta.dirname, "../components/settings/AppearanceSettings.tsx"), "utf8");
    expect(page).toContain('rowId="conversationHeader"');
    expect(page).toMatch(/<ComposerBottomSpaceRow \/>\s*<ConversationHeaderRow \/>/);
  });
});
