// @vitest-environment happy-dom
import { createElement, type ComponentProps } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot, InstanceInfo, Message } from "@/state/store";
import type { ApprovalModeSelector } from "./ApprovalModeSelector";
import type { ModelPicker } from "./ModelPicker";

const fixture = vi.hoisted(() => ({
  dispatch: vi.fn(),
  showToolCalls: false,
}));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({
    state: { ...original.initialState, config: fixture.showToolCalls ? { features: { showToolCalls: true } } : null,
      instances: [{ instanceId: "test", driverKind: "codex", displayName: "Test" } as InstanceInfo] },
    dispatch: fixture.dispatch,
  }) };
});
vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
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
vi.mock("@/lib/cloud-guest", () => ({ useCanWriteIn: () => null }));
vi.mock("./CitationUI", async (importOriginal) => ({
  ...await importOriginal<typeof import("./CitationUI")>(),
  CitationSelectionToolbar: () => createElement("span"),
}));
vi.mock("./ModelPicker", () => ({ ModelPicker: (_props: ComponentProps<typeof ModelPicker>) => createElement("span") }));
vi.mock("./ApprovalModeSelector", () => ({ ApprovalModeSelector: (_props: ComponentProps<typeof ApprovalModeSelector>) => createElement("span") }));

const { ChatView } = await import("./ChatView");
const { interfaceLayoutChoice } = await import("@/lib/interface-layout");
const { formatTime } = await import("@/state/store");
const { UiCustomizeProvider, useUiCustomize } = await import("./ui-customize");
const { ConfirmProvider } = await import("./ConfirmProvider");

const bot: Bot = {
  id: "bot", threadId: "selected", name: "Pepper", title: "", description: "", color: "green",
  notifications: true, unread: false, busy: false, messages: [],
  modelSelection: { instanceId: "test", model: "profile-default" },
  tasks: [{ threadId: "selected", title: "Selected", createdAt: 1, busy: false, activity: "idle",
    modelSelection: { instanceId: "test", model: "thread-model" }, approvalMode: "ask" }],
};

let host: HTMLDivElement;
let root: Root;
const render = (shown: Bot) => flushSync(() => root.render(createElement(ChatView, { bot: shown })));

const T = Date.UTC(2026, 0, 5, 14, 0, 0);
const minute = (n: number) => T + n * 60_000;
const ask = (id: string, at: number): Message => ({ id, role: "user", kind: "text", at, text: id });
const reply = (id: string, at: number, turnId: string, terminal = false): Message =>
  ({ id, role: "bot", kind: "text", at, turnId, text: id, ...(terminal ? { turnTerminal: true } : {}) });
const step = (id: string, at: number, turnId: string): Message =>
  ({ id, role: "bot", kind: "activity", at, turnId, tool: { name: "Read", ok: true } });
const chain = (rows: Message[]): Message[] => rows.map((row, i) => ({ ...row, parentId: rows[i - 1]?.id ?? null }));

const two = () => chain([
  ask("ask-one", minute(0)), reply("a1", minute(1), "t1"), reply("a2", minute(2), "t1"), reply("a3", minute(3), "t1", true),
  ask("ask-two", minute(10)), reply("b1", minute(11), "t2"), reply("b2", minute(12), "t2"), reply("b3", minute(13), "t2", true),
]);

/** The bot's times drawn at rest: the time is painted, not text, and its bar is not faded out. */
const botTimesAtRest = () => [...host.querySelectorAll<HTMLElement>("[data-message-bar]")]
  .filter((bar) => !bar.closest("[data-retro-role=user]") && !bar.className.split(" ").includes("opacity-0"))
  .flatMap((bar) => [...bar.querySelectorAll<HTMLElement>("[data-message-time]")])
  .map((time) => time.getAttribute("data-time")!.trim())
  .filter(Boolean);
/** Every bot time there is to read, hover and touch included. */
const botTimes = () => [...host.querySelectorAll<HTMLElement>("[data-retro-role=bot] [data-message-time]")]
  .map((time) => time.getAttribute("data-time")!.trim())
  .filter(Boolean);

beforeEach(() => {
  fixture.showToolCalls = false;
  interfaceLayoutChoice.set("sagax");
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } })));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  interfaceLayoutChoice.set("sagax");
  vi.unstubAllGlobals();
});

describe("the end time of a run", () => {
  it("shows exactly two times for two runs of three messages each, at rest and on hover", () => {
    render({ ...bot, messages: two() });
    const expected = [formatTime(minute(3)), formatTime(minute(13))];
    expect(botTimesAtRest()).toEqual(expected);
    expect(botTimes()).toEqual(expected);
  });

  it("stamps a run that ends on a tool step with the time it finished", () => {
    fixture.showToolCalls = true;
    render({ ...bot, messages: chain([ask("ask-one", minute(0)), reply("a1", minute(1), "t1"), reply("a2", minute(2), "t1", true), step("s1", minute(4), "t1")]) });
    expect(botTimesAtRest()).toEqual([formatTime(minute(4))]);
  });

  it("gives a run still in progress no end time", () => {
    const task = bot.tasks![0]!;
    render({
      ...bot, busy: true, turnStartedAt: minute(10),
      tasks: [{ ...task, busy: true, activity: "working", turnStartedAt: minute(10) }],
      messages: chain([ask("ask-one", minute(0)), reply("a1", minute(1), "t1", true), ask("ask-two", minute(10)), reply("b1", minute(11), "t2"), reply("b2", minute(12), "t2")]),
    });
    expect(botTimesAtRest()).toEqual([formatTime(minute(1))]);
  });

  it("leaves the inspired layouts' at-rest look as it was, still with one time per run", () => {
    for (const layout of ["grok", "dots", "claude"] as const) {
      interfaceLayoutChoice.set(layout);
      render({ ...bot, messages: two() });
      expect(botTimes(), layout).toEqual([formatTime(minute(3)), formatTime(minute(13))]);
      // Claude already keeps the last reply's bar beneath it; nothing more shows
      expect(botTimesAtRest(), layout).toEqual(layout === "claude" ? [formatTime(minute(13))] : []);
    }
  });

  // the row layout (narrow or touch) lays a bar on one line: the hidden
  // actions must not stand between the bubble and the time
  it("marks the bar whose time shows at rest, and the row layout puts that time first", () => {
    render({ ...bot, messages: two() });
    const marked = [...host.querySelectorAll("[data-message-bar][data-time-at-rest]")]
      .map((bar) => bar.querySelector("[data-message-time]")!.getAttribute("data-time"));
    expect(marked).toEqual([formatTime(minute(3)), formatTime(minute(13))]);
    // the rules that move it must reach the painted time itself, which sits
    // inside the customize wrapper (no box of its own, but a DOM parent)
    const css = readFileSync("src/styles.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
    const rule = (media: string) => {
      const found = css.split(`@media ${media} { `).slice(1).map((block) => block.slice(0, block.indexOf("{ order: -1; }")).trim())
        .find((selector) => selector && !selector.includes("{"));
      expect(found, media).toBeTruthy();
      return found!;
    };
    // a mouse in a narrow window: the chat's actions are hidden at rest
    expect(host.querySelectorAll(rule("(max-width: 767.98px) and (hover: hover) and (pointer: fine)"))).toHaveLength(2);
    // a room's actions are hidden at rest on every row layout, touch included
    const room = document.body.appendChild(document.createElement("div"));
    room.innerHTML = `<div data-transcript-viewport><div data-room-message-bar="bot" class="time-at-rest"><span style="display: contents"><span data-room-time></span></span></div></div>`;
    expect(room.querySelectorAll(rule("(max-width: 767.98px), (hover: none), (pointer: coarse)"))).toHaveLength(1);
    room.remove();
  });

  it("keeps the times as they are while customizing, and sets only those with words", () => {
    let api!: ReturnType<typeof useUiCustomize>;
    const Probe = () => { api = useUiCustomize(); return null; };
    flushSync(() => root.render(createElement(ConfirmProvider, null, createElement(UiCustomizeProvider, null, createElement(Probe), createElement(ChatView, { bot: { ...bot, messages: two() } })))));
    const before = botTimes();
    flushSync(() => api.begin());
    expect(botTimes()).toEqual(before);
    const set = [...host.querySelectorAll("[data-ui-movable=time][data-ui-edit] [data-message-time]")];
    expect(set.length).toBeGreaterThan(0);
    for (const time of set) expect(time.getAttribute("data-time")!.trim()).not.toBe("");
  });
});
