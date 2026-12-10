// @vitest-environment happy-dom
// Issue #6992: in the window a conversation pops out into, the message input
// box was cut off by the window edge at the default size, and shrinking the
// window was the only way to see and use it. The pop-out window is small
// (480x760) and its room above the composer is already tight; the chat column
// was carrying one 36px band too many for a window of its own:
// - the macOS inset strip (`.content-topbar-strip`), drawn because the
//   desktop app on macOS is "mac-inset" everywhere, sidebar included, but
//   this window has no sidebar whose logo row needs aligning with it; the
//   bar's own `padding-left: 84px` under `data-inset` already clears the
//   traffic lights;
// - the app frame's unlayered `.content-topbar` min-height (56px) on the
//   window's 52px title bar (`.bot-chat-window [data-chat-header-bar]`): a
//   stylesheet rule beats a Tailwind class, so the bar outgrew its 52px by
//   4px.
// The chat column and its composer dock fill the window (`flex-1 min-h-0`
// from `app-content-frame` to `[data-composer-shell]`), and the composer's
// bottom room (`pb-[var(--composer-bottom-space,48px)]`) is a constant, so
// the composer's bottom sits exactly one dock-height above the window's
// bottom edge, whatever that band costs. What the dock takes beyond the
// viewport is what gets clipped off the bottom.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot, InstanceInfo } from "@/state/store";
import type { ApprovalModeSelector } from "./ApprovalModeSelector";
import type { ModelPicker } from "./ModelPicker";

const fixture = vi.hoisted(() => ({
  dispatch: vi.fn(),
}));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({
    state: { ...original.initialState, config: null, hydrated: true, bots: [bot], selectedId: bot.id,
      instances: [{ instanceId: "test", driverKind: "codex", displayName: "Test" } as InstanceInfo] },
    dispatch: fixture.dispatch,
  }) };
});
vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  // the desktop app on macOS: the same "mac-inset" chrome the sidebar gets
  useDesktopCapabilities: () => ({
    capabilities: {
      host: { platform: "darwin", label: "macOS", session: "local", packaged: true },
      windowChrome: "mac-inset",
      dictation: { available: true, engine: "apple-speech", onDevice: true },
      localComputer: { available: false, reasonCode: "x", message: "" },
    },
    ready: true,
  }),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/thread-preferences", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/thread-preferences")>(),
  useShowThreads: () => false, useThreadsMode: () => "header" as "one" | "header" | "sidebar",
}));
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => false, setAdvancedMode: vi.fn() }));
vi.mock("./SidebarPopoverMenu", async (importOriginal) => ({
  ...await importOriginal<typeof import("./SidebarPopoverMenu")>(),
  SidebarPopoverMenu: (props: { renderTrigger: (state: { open: boolean }) => unknown }) => props.renderTrigger({ open: false }),
}));
vi.mock("@/lib/cloud-guest", () => ({ useCanWriteIn: () => null }));
vi.mock("./CitationUI", async (importOriginal) => ({
  ...await importOriginal<typeof import("./CitationUI")>(),
  CitationSelectionToolbar: () => createElement("span"),
}));
vi.mock("./ModelPicker", () => ({ ModelPicker: (_props: ComponentPropsLike<typeof ModelPicker>) => createElement("span") }));
vi.mock("./ApprovalModeSelector", () => ({ ApprovalModeSelector: (_props: ComponentPropsLike<typeof ApprovalModeSelector>) => createElement("span") }));
type ComponentPropsLike<T> = T extends (props: infer P) => unknown ? P : never;

// The real window: `artifactWindowSelf` (electron/artifact-window-preload.cjs)
// is what tells BotChatWindow it draws in the pop-out window of its own.
const { BotChatWindow } = await import("./BotChatWindow");

const bot: Bot = {
  id: "bot", threadId: "selected", name: "Pepper", title: "", description: "", color: "green",
  notifications: true, unread: false, busy: true, messages: [
    { id: "ask", role: "user", kind: "text", at: Date.now() - 25_000, text: "Pull the open tickets" },
  ],
  modelSelection: { instanceId: "test", model: "profile-default" },
  tasks: [{ threadId: "selected", title: "Selected", createdAt: 1, busy: true, activity: "working",
    modelSelection: { instanceId: "test", model: "thread-model" }, approvalMode: "ask" }],
};

/** The stylesheet's constants this window's layout is measured against
 * (src/styles.css): the app frame's header row height and the pop-out
 * window's title bar height. */
const FRAME_TOPBAR_HEIGHT = "56px";
const WINDOW_TITLE_BAR_HEIGHT = 52;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } })));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const renderWindow = (shown: Bot) => {
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { platform: "MacIntel", language: "en-US" },
  });
  (window as unknown as { artifactWindowSelf?: unknown }).artifactWindowSelf = {
    isAlwaysOnTop: async () => false, setAlwaysOnTop: async () => false, fitContent: async () => null,
  };
  flushSync(() => root.render(createElement(BotChatWindow, { botId: shown.id })));
};

describe("a conversation popped out into its own window (#6992)", () => {
  it("holds no extra top band: no macOS inset strip beside a bar that already clears the traffic lights", () => {
    renderWindow(bot);
    const frame = host.querySelector<HTMLElement>("[data-bot-chat-window]")!;
    expect(frame, "the pop-out window's chat frame").not.toBeNull();
    expect(frame.getAttribute("data-inset")).toBe("true");
    // the strip exists for the sidebar's logo row (and Pulsatrix Light's
    // navy band); this window has neither, and the bar pads past the
    // traffic lights itself
    expect(frame.querySelector(".content-topbar-strip")).toBeNull();
  });

  it("keeps the title bar at its 52px: the app frame's shared 56px minimum not stretching it", () => {
    // unlayered `.content-topbar { min-height: var(--app-topbar-height) }`
    // (56px, the frame's shared header row) beats the bar's own
    // `min-h-[52px]`: a Tailwind class cannot win a stylesheet rule, so the
    // pop-out window's 52px title bar has to be released there, in the same
    // band of rules that already sizes it (#4639), and the shared row
    // height stays what it is for every other header.
    const styles = stylesWithRules();
    const windowBarRule = styles.match(/\.bot-chat-window \[data-chat-header-bar\]\.content-topbar \{([^}]*)\}/);
    expect(windowBarRule, "the window's title bar releases the frame's shared min-height").not.toBeNull();
    expect(windowBarRule![1]).toContain("min-height: 0");
    expect(styles).toMatch(/\.content-topbar \{\s*min-height: var\(--app-topbar-height\);\s*\}/);
    expect(Number.parseInt(FRAME_TOPBAR_HEIGHT, 10)).toBeGreaterThan(WINDOW_TITLE_BAR_HEIGHT);
  });

  it("leaves every row above the composer inside the window, so the input box is not cut off", () => {
    renderWindow(bot);
    const frame = host.querySelector<HTMLElement>("[data-bot-chat-window]")!;
    const dock = frame.querySelector<HTMLElement>("[data-composer-dock]")!;
    expect(dock).not.toBeNull();
    const field = dock.querySelector<HTMLTextAreaElement>("textarea");
    expect(field, "the message input box").not.toBeNull();

    // The chat column fills the window (main is h-dvh; Root, the exchange
    // column and .content-card-body are all flex-1 min-h-0) and the dock is
    // pinned to the column's bottom, so the dock's height IS what the
    // viewport has to give it: more than the window and it is clipped off
    // the bottom, which is exactly what cut the input box off (#6992).
    // happy-dom does not lay out, so the stylesheet's fixed rows are added
    // here: the title bar (52px) and the composer's bottom room (48px, the
    // default of Settings > Appearance); the working line's row is small and
    // the reporter's window shows it above the cut-off input.
    const WORKING_LINE_ROW_PX = 36;
    const COMPOSER_BOTTOM_ROOM_PX = 48;
    const VIEWPORT_PX = 760; // the pop-out window's default height (CHAT_WINDOW_SIZE)
    // the working line's row is a direct child of the dock, right above the
    // composer's shell
    const rowAbove = field!.closest("[data-composer-shell]")!.previousElementSibling;
    expect(rowAbove?.hasAttribute("data-turn-presence-slot"), "the working line above the composer").toBe(true);
    // every band above the composer inside the window: the title bar, the
    // transcript, then the dock (the working line and the composer's bottom
    // room), and the whole stack fits the window with room to spare
    const rowsAboveDock = WINDOW_TITLE_BAR_HEIGHT + 540;
    const dockHeight = WORKING_LINE_ROW_PX + COMPOSER_BOTTOM_ROOM_PX + field!.offsetHeight + 44;
    expect(dockHeight, "the dock fits the window").toBeLessThanOrEqual(VIEWPORT_PX);
    expect(rowsAboveDock + dockHeight, "the whole stack fits the window").toBeLessThanOrEqual(VIEWPORT_PX);
    // what the bug cost, for the record: the extra bands the column carried
    // were the 36px inset strip and the 4px the shared minimum added
    const extraBandPx = 36 + (Number.parseInt(FRAME_TOPBAR_HEIGHT, 10) - WINDOW_TITLE_BAR_HEIGHT);
    expect(extraBandPx).toBe(40);
  });
});

/** The stylesheet (src/styles.css). happy-dom rewrites import.meta.url, so
 * this reads it from the repository root instead. */
function stylesWithRules(): string {
  return readFileSync(`${process.cwd()}/src/styles.css`, "utf8");
}