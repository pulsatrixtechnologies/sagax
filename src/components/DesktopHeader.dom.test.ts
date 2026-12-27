// @vitest-environment happy-dom
import { copyTranscriptToClipboard, downloadMarkdownTranscript } from "@/lib/export-transcript";
import { cacheDesktopCapabilities, initialDesktopCapabilities } from "@/lib/desktop";
import { act, createElement as h, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BotEditorStore, initialState, type Action, type Bot } from "@/state/store";
import { interfaceLayoutChoice } from "@/lib/interface-layout";
import { setShowThreads } from "@/lib/thread-preferences";
import { getUiLayout, setUiLayout } from "@/lib/ui-layout/preference";
import { isScreenPanelOpen, setScreenPanelOpen, takeScreenPanelPlace } from "@/lib/screen-panel";
import { splitBesideMain } from "@/lib/split-view";
import { downloadBotZip } from "@/lib/bot-zip";
import { DesktopCapabilitiesProvider, DesktopStrip } from "./DesktopCapabilities";
import { BotChatHeader } from "./BotHeaderPill";
import { BotSettingsDialog } from "./BotSettingsDialog";
import { ChatViewHeader } from "./ChatView.tsx-parts/ChatViewHeader";

vi.mock("@/lib/split-view", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/split-view")>(), splitBesideMain: vi.fn(),
}));
vi.mock("@/lib/export-transcript", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/export-transcript")>(),
  copyTranscriptToClipboard: vi.fn(async () => true), downloadMarkdownTranscript: vi.fn(),
}));
vi.mock("@/lib/bot-zip", () => ({ showBotZipExport: () => true, downloadBotZip: vi.fn() }));
vi.mock("@/lib/voice-mode/live-call-store", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/voice-mode/live-call-store")>(),
  useLiveCall: () => ({ botId: "other", startedAt: 1 }),
}));
vi.mock("@/lib/call", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/call")>(), useOnCall: () => "other",
}));

const bot = {
  id: "reef", threadId: "main", name: "Reef", title: "Studio", color: "teal",
  modelSelection: { instanceId: "gallery", model: "m" }, visibility: { people: ["demo"] },
  tasks: [{ threadId: "main", title: "Prints", createdAt: 1, updatedAt: 2 }],
  messages: [
    { id: "one", role: "user", kind: "text", text: "Hello", at: 1 },
    { id: "snap", role: "bot", kind: "tool", text: "", tool: { name: "browser__snapshot" }, at: 2 },
  ],
} as Bot;
const state = { ...initialState, selectedId: bot.id, bots: [bot, { ...bot, id: "other", name: "Fold" }] };
const dispatch = vi.fn();
const dataOpen = vi.fn();
let root: Root;
const find = (selector: string) => document.querySelector<HTMLElement>(selector);
function click(selector: string) {
  const target = find(selector);
  expect(target, selector).toBeTruthy();
  act(() => { target!.focus(); target!.click(); });
}
function menu(selector: string) {
  if (find("[data-conversation-menu]")?.getAttribute("aria-expanded") !== "true") click("[data-conversation-menu]");
  click(selector);
}
function Header() {
  const [open, setOpen] = useState(false);
  const toggle = () => setOpen(!open);
  dispatch.mockImplementation((action: Action) => {
    if (action.type === "toggleSettings" && action.open === false) setOpen(false);
  });
  return h("div", { className: "app-shell-row" }, h(ChatViewHeader, {
    bot, state, dispatch, botPill: null, chatHeader: h(BotChatHeader, { name: bot.name, avatar: null, panelOpen: open, onToggle: toggle }),
    headerDragProps: {}, headerNoDragStyle: {}, controlsShiftStyle: undefined, macInset: false, browser: false,
    panelOpen: open, pillPanelOpen: open, onTogglePanel: toggle, advanced: true, showInspector: true,
    showThreads: false, confidential: false, remoteClient: false, messages: bot.messages, liveTools: new Set(["snap"]),
    dataItem: { label: "Data", onOpen: dataOpen }, place: "auto",
  }), open && h(BotSettingsDialog, { bot }));
}
async function mount(platform = "win32") {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ogb", { platform, getCapabilities: async () => initialDesktopCapabilities() });
  cacheDesktopCapabilities(initialDesktopCapabilities());
  vi.stubGlobal("fetch", async () => Response.json({ items: [], tasks: [], live: [], recent: [] }));
  vi.stubGlobal("EventSource", class { close() {} addEventListener() {} removeEventListener() {} });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  const children = h(DesktopCapabilitiesProvider, { children: h(DesktopStrip, { children: h(Header) }) });
  await act(async () => root.render(h(BotEditorStore, { value: { state, dispatch, flushBotPatches: async () => bot, refreshInstances: async () => {}, refreshModels: async () => {} } as never, children })));
}
afterEach(() => {
  act(() => root?.unmount());
  document.body.replaceChildren();
  setScreenPanelOpen(false);
  setShowThreads(false);
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("desktop conversation controls", () => {
  it("centers the Mac sidebar button beside the lights, outside the drag region", async () => {
    interfaceLayoutChoice.set("claude");
    await mount("darwin");
    const strip = '[data-desktop-strip="mac-inset"]';
    const selector = '[data-ui-movable="collapse"] [data-mac-sidebar]';
    const button = find(selector);
    expect(button?.classList.contains("size-7")).toBe(true);
    expect(find(strip)?.classList.contains("absolute")).toBe(true);
    expect(find(strip)?.hasAttribute("data-window-drag")).toBe(true);
    expect(button?.closest(".window-no-drag")).toBeTruthy();
    expect(find(".app-shell-row")!.compareDocumentPosition(button!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    click(selector);
    expect(find(selector)).toBe(document.activeElement);
    expect(button?.getAttribute("aria-expanded")).toBe("false");
    click(selector);
    expect(button?.getAttribute("aria-expanded")).toBe("true");
  });

  it("honors the sidebar order and visibility in the Mac header", async () => {
    const layout = getUiLayout();
    const order = ["search", "collapse", "new"];
    const apply = (hidden: string[]) => setUiLayout({ ...layout, zones: {
      ...layout.zones, sidebar: { order, hidden },
    } });
    try {
      apply([]);
      await mount("darwin");
      expect(find("[data-mac-sidebar]")?.parentElement?.parentElement?.style.marginLeft).toBe("16px");
      act(() => { apply(["collapse"]); });
      expect(find("[data-mac-sidebar]")).toBeNull();
    } finally {
      act(() => { setUiLayout(layout); });
    }
  });

  for (const layout of ["sagax", "grok", "claude", "dots"] as const) {
    it(layout, async () => {
      interfaceLayoutChoice.set(layout);
      await mount();
      expect(document.querySelectorAll("[data-desktop-strip] > [data-window-drag]")).toHaveLength(1);
      expect(find("[data-desktop-strip] button")).toBeNull();
      const pill = "button[data-bot-header-pill]";
      if (layout === "grok" || layout === "sagax") {
        const button = find(pill);
        // A native button supplies Enter and Space activation.
        expect(button).toBeInstanceOf(HTMLButtonElement);
        expect(button?.tabIndex).toBe(0);
        expect(button?.getAttribute("aria-expanded")).toBe("false");
        act(() => button?.focus());
        expect(document.activeElement).toBe(button);
        click(pill);
        expect(button?.getAttribute("aria-expanded")).toBe("true");
        expect(find("[data-chat-bot-panel]")?.getAttribute("aria-expanded")).toBe("true");
        click(pill);
        expect(button?.getAttribute("aria-expanded")).toBe("false");
        expect(find("[data-chat-bot-panel]")?.getAttribute("aria-expanded")).toBe("false");
      } else {
        expect(find(pill)).toBeNull();
      }
      const toggle = "[data-chat-bot-panel], [data-dots-thread-head]";
      expect(document.querySelectorAll(toggle)).toHaveLength(1);
      if (layout === "grok") {
        const back = find("[data-history-back]") as HTMLButtonElement;
        const forward = find("[data-history-forward]") as HTMLButtonElement;
        expect(back.title).toBeTruthy();
        expect(forward.title).toBeTruthy();
        expect(back.disabled && forward.disabled).toBe(true);
        act(() => { window.dispatchEvent(new CustomEvent("conversation-history", { detail: { back: true, forward: false } })); });
        expect(back.disabled).toBe(false);
        expect(forward.disabled).toBe(true);
        const moved = vi.fn();
        window.addEventListener("conversation-back", moved, { once: true });
        click("[data-history-back]");
        expect(moved).toHaveBeenCalledOnce();
      }
      // Dots draws its head as its own buttons in a span (#11052): the name
      // button carries the panel's open state and label.
      const panelToggle = layout === "dots" ? "[data-dots-open-profile]" : toggle;
      const label = find(panelToggle)?.getAttribute("aria-label");
      click(panelToggle);
      expect(find(panelToggle)?.getAttribute("aria-expanded")).toBe("true");
      expect(find(panelToggle)?.getAttribute("aria-label")).not.toBe(label);
      expect(find("[data-bot-panel-close]")).toBeNull();
      act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      expect(dispatch).toHaveBeenCalledWith({ type: "toggleSettings", open: false });
      expect(find(panelToggle)?.getAttribute("aria-expanded")).toBe("false");
      expect(find("[data-panel-bot], [data-panel-card]")).toBeNull();
      expect(document.activeElement).toBe(find(panelToggle));
      expect(find("[data-share-pill=shared]")).toBeTruthy();
      click("[data-live-chip=call]");
      expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ id: "other" }));
      expect(document.querySelectorAll("[data-conversation-menu]")).toHaveLength(1);
      for (const edge of ["right", "bottom"]) {
        menu("[data-conversation-split=" + edge + "]");
        expect(splitBesideMain).toHaveBeenCalledWith({ kind: "bot", botId: bot.id }, edge);
      }
      menu("[data-conversation-inspector]");
      expect(dispatch).toHaveBeenCalledWith({ type: "toggleInspector" });
      menu("[data-data-window-button]");
      expect(dataOpen).toHaveBeenCalled();
      click("[data-conversation-menu]");
      const copy = [...document.querySelectorAll<HTMLElement>('[role=menuitem]')].find(item => item.textContent.includes("Copy as Markdown"));
      await act(async () => copy!.click());
      expect(copyTranscriptToClipboard).toHaveBeenCalledWith(expect.stringContaining("Hello"));
      menu("[data-export-submenu]");
      click("[data-export-choices] button");
      expect(downloadMarkdownTranscript).toHaveBeenCalledWith(expect.any(String), expect.stringContaining("Hello"));
      menu("[data-export-submenu]");
      click("[data-export-bot-zip]");
      expect(downloadBotZip).toHaveBeenCalled();
      menu("[data-chat-clear]");
      expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ id: bot.id }));
      menu("[data-follow-up]");
      const delay = find("input[name=minutes]") as HTMLInputElement;
      delay.value = "15";
      click('form button[type=submit]');
      expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "updateTask", patch: { followUpMinutes: 15 } }));
      menu("[data-conversation-watch]");
      expect(takeScreenPanelPlace()).toBe("browser");
      if (layout === "dots") {
        menu("[data-dots-screen-pane]");
        expect(isScreenPanelOpen()).toBe(false);
        menu("[data-dots-call] button");
        expect(find("[data-dots-call] [aria-expanded=true]")).toBeTruthy();
      }
      click("[data-share-pill=shared]");
      expect(find("[data-bot-share-popover]")).toBeTruthy();
    });
  }
  it("follows Customize and opens the thread picker from the same menu", async () => {
    interfaceLayoutChoice.set("sagax");
    setShowThreads(true);
    const layout = getUiLayout();
    setUiLayout({ ...layout, zones: { ...layout.zones, conversationHeader: {
      order: ["title", "tasks", "exportMenu", "botPanel"], hidden: ["liveCall"],
    } } });
    await mount();
    expect(find("[data-live-chip]")).toBeNull();
    expect(find("[data-conversation-menu]")!.compareDocumentPosition(find("[data-chat-bot-panel]")!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    menu("[data-conversation-tasks]");
    expect(find("[data-task-picker-menu]")).toBeTruthy();
    const input = find("[data-task-picker-menu] input")!;
    input.focus();
    act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(document.activeElement === find("[data-conversation-menu]")).toBe(true);
    menu("[data-conversation-tasks]");
    const row = find("[data-task-picker-menu] button")!;
    row.focus();
    act(() => { row.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(document.activeElement === find("[data-conversation-menu]")).toBe(true);
  });
});
