// @vitest-environment happy-dom
// #9583 review: the Dots layout's Cmd/Ctrl+L opens the find bar for a line
// through the conversation's own listener. Exercise the real ChatView in the
// Dots layout with the product's chord handler over it, and check the bar
// ChatView itself draws: open, its field focused.
import { createElement, Fragment, useEffect, useReducer } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockApprovalGeometry } from "@/testing/approval-geometry";
import { BotEditorStore, initialState, reducer, type Action, type AppState, type Bot, type Message } from "@/state/store";
import { INTERFACE_LAYOUT_KEY, interfaceLayoutChoice } from "@/lib/interface-layout";
import { useLayoutChords } from "@/App.tsx-parts/useLayoutChords";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fixture = vi.hoisted(() => ({ dispatch: vi.fn(), state: {} as Partial<AppState> }));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({
    state: { ...original.initialState, instances: [], ...fixture.state },
    dispatch: fixture.dispatch,
  }) };
});
vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useCaptionChrome: () => ({}),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false, reasonCode: "x", message: "" } }, ready: true }),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/thread-preferences", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/thread-preferences")>(),
  useShowThreads: () => true, useThreadsMode: () => "header" as "one" | "header" | "sidebar",
}));
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => true, setAdvancedMode: vi.fn() }));
vi.mock("./SidebarPopoverMenu", async (importOriginal) => ({
  ...await importOriginal<typeof import("./SidebarPopoverMenu")>(),
  SidebarPopoverMenu: (props: { renderTrigger: (state: { open: boolean }) => unknown }) => props.renderTrigger({ open: false }),
}));
vi.mock("@/lib/cloud-guest", () => ({ useCanWriteIn: () => true }));
vi.mock("./CitationUI", async (importOriginal) => ({
  ...await importOriginal<typeof import("./CitationUI")>(),
  CitationSelectionToolbar: () => createElement("span"),
}));
vi.mock("./ModelPicker", () => ({ ModelPicker: () => createElement("span") }));
vi.mock("./ApprovalModeSelector", () => ({ ApprovalModeSelector: () => createElement("span") }));

const { ChatView } = await import("./ChatView");

const openChat = {
  id: "atlas", threadId: "t-atlas", name: "Atlas", title: "", description: "", color: "green",
  notifications: true, unread: false, busy: false, messages: [],
  modelSelection: { instanceId: "test", model: "m" },
  tasks: [{ threadId: "t-atlas", title: "Open chat", createdAt: 2, busy: false, activity: "idle" }],
} as Bot;
const words: Message = { id: "w1", role: "bot", kind: "text", at: 1, text: "A line about the deploy",
  from: { botId: "atlas", name: "Atlas", color: "green" } } as unknown as Message;

/** The store the chord handler reads and the ChatView draws. */
function Store() {
  const [state, apply] = useReducer(reducer, { ...initialState, connected: true, hydrated: true,
    selectedId: "atlas", bots: [{ ...openChat, messages: [words] }] } as AppState);
  fixture.state = state;
  return createElement(BotEditorStore, { value: { state, dispatch: (action: Action) => apply(action),
    flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} } as never,
    children: createElement(Fragment, null, createElement(ChatView, { bot: { ...openChat, messages: [words] } }), createElement(Listener)) });
}

/** The shell's key listener: the product's chord handler answers first. */
function Listener() {
  const chords = useLayoutChords({ stepBot: () => true, setDrawerOpen: () => {} });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { void chords(event); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [chords]);
  return null;
}

let host: HTMLDivElement;
let root: Root;
let restoreGeometry: () => void;
async function mount() {
  interfaceLayoutChoice.set("dots");
  (window as unknown as { ogb?: unknown }).ogb = { platform: "darwin" };
  await act(async () => { root.render(createElement(Store)); });
}

beforeEach(() => {
  fixture.dispatch.mockClear();
  fixture.state = {};
  restoreGeometry = mockApprovalGeometry({ visible: () => true, width: () => 1200 });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  restoreGeometry();
  delete (window as unknown as { ogb?: unknown }).ogb;
  interfaceLayoutChoice.set("sagax");
  localStorage.removeItem(INTERFACE_LAYOUT_KEY);
  vi.clearAllMocks();
});

describe("Cmd/Ctrl+L opens the conversation's find bar in the Dots layout", () => {
  it("opens the bar the ChatView draws, focused on its field", async () => {
    await mount();
    expect(host.querySelector("[data-chat-bubbles]")).not.toBeNull();
    expect(host.querySelector("[data-chat-find]")).toBeNull();
    const event = new KeyboardEvent("keydown", { key: "l", metaKey: true, bubbles: true, cancelable: true });
    await act(async () => { document.body.dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(true);
    const field = host.querySelector<HTMLInputElement>("[data-chat-find] input");
    expect(field).not.toBeNull();
    expect(document.activeElement).toBe(field);
  });
});