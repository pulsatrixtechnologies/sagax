// @vitest-environment happy-dom
// A send draws one bubble that does not jump. The server's copy of the message takes the place of its optimistic
// stand-in in the same row (the stand-in used to be thrown away and a new row mounted, which cut the entrance short),
// and the working line is drawn with the bubble, from the send, instead of arriving with the frame that says the bot
// is busy and pushing the bubble up then.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AppState, Bot, InstanceInfo, Message } from "@/state/store";

vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false } }, ready: true }),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/cloud-guest", () => ({ useCanWriteIn: () => true }));
vi.mock("./ModelPicker", () => ({ ModelPicker: () => null }));

const { ChatView } = await import("./ChatView");
const { BotEditorStore, initialState } = await import("@/state/store");
const { reducer } = await import("@/state/store/reducer");
const { resetMessageEntrances } = await import("@/lib/message-entrance");
type Action = import("@/state/store/model").Action;

const THREAD = "wren-thread";
const earlier = new Date(2026, 9, 3, 9, 0).getTime();
const settled: Message[] = [
  { id: "m1", parentId: undefined, role: "user", kind: "text", text: "Where is the report?", at: earlier },
  { id: "m2", parentId: "m1", role: "bot", kind: "text", text: "In the shared folder.", at: earlier + 1000 },
] as Message[];
const wren: Bot = {
  id: "wren", threadId: THREAD, name: "Wren", title: "", description: "", color: "green", notifications: true, unread: false, busy: false,
  messages: settled, activeLeafId: "m2", modelSelection: { instanceId: "test", model: "m" },
  tasks: [{ threadId: THREAD, title: "Thread", createdAt: 1, busy: false, activity: "idle", modelSelection: { instanceId: "test", model: "m" }, approvalMode: "ask" }],
} as unknown as Bot;

let state: AppState = {
  ...initialState,
  connected: true,
  selectedId: "wren",
  bots: [wren],
  instances: [{ instanceId: "test", driverKind: "codex", displayName: "Test", snapshot: { state: "available" }, models: { options: [{ id: "m", label: "Model M" }] } } as unknown as InstanceInfo],
  config: { features: {} } as AppState["config"],
};
let root: Root;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
/** What the commit itself drew, read before any later effect can add to it. */
let drawnWithCommit = { line: false };
async function apply(action?: Action) {
  if (action) state = reducer(state, action);
  const value = { state, dispatch: vi.fn(), flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  const children = createElement(ChatView, { bot: state.bots[0]! });
  flushSync(() => root.render(createElement(BotEditorStore, { value, children })));
  drawnWithCommit = { line: line() !== null };
  await settle();
}
const sentRow = () => [...document.querySelectorAll<HTMLElement>('[data-retro-role="user"]')].at(-1)!;
const line = () => document.querySelector("[data-turn-presence-slot] [data-bot-activity]");

beforeAll(async () => {
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  resetMessageEntrances();
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await apply();
});
afterAll(() => {
  root.unmount();
  vi.unstubAllGlobals();
});

describe("a send in the open chat", () => {
  it("draws the bubble and the working line together, before the bot is busy", async () => {
    expect(line()).toBeNull();
    await apply({ type: "send", botId: "wren", text: "Count the fixtures", sendId: "send-7" });
    expect(sentRow().textContent).toContain("Count the fixtures");
    expect(sentRow().className).toContain("animate-msg-in");
    expect(sentRow().closest("[data-mid]")?.getAttribute("data-mid")).toBe("optimistic-send-7");
    expect(drawnWithCommit.line, "the line is in the commit that draws the bubble").toBe(true);
    expect(document.querySelector("[data-turn-presence-slot] [data-turn-stop]"), "nothing to stop before the turn exists").toBeNull();
  });

  it("keeps the bubble's row when the server's copy takes the stand-in's place, its entrance still playing", async () => {
    const before = sentRow();
    const copy = { id: "m3", parentId: "m2", sendId: "send-7", role: "user", kind: "text", text: "Count the fixtures", at: Date.now() } as Message;
    await apply({ type: "messageAdded", threadId: THREAD, message: copy });
    expect(sentRow().closest("[data-mid]")?.getAttribute("data-mid")).toBe("m3");
    expect(sentRow(), "the same element, not a new row").toBe(before);
    expect(sentRow().className).toContain("animate-msg-in");
    expect(line(), "the line stays through the gap before the busy frame").not.toBeNull();
  });

  it("keeps the line when the bot turns busy, and offers Stop from then", async () => {
    const before = line();
    const startedAt = Date.now();
    state = { ...state, bots: state.bots.map((bot) => ({ ...bot, busy: true, turnStartedAt: startedAt, tasks: bot.tasks?.map((task) => ({ ...task, busy: true, turnStartedAt: startedAt })) })) };
    await apply();
    expect(line()).toBe(before);
    expect(document.querySelector("[data-turn-presence-slot] [data-turn-stop]")).not.toBeNull();
  });
});

it("labels the first message of a quick exchange only once in the normal conversation", async () => {
  await apply({ type: "send", botId: "wren", text: "Check the list", sendId: "quick-bar-1234567890" });
  expect(sentRow().textContent).toContain("Quick bar");
  await apply({ type: "send", botId: "wren", text: "Continue", sendId: "another-1234567890" });
  expect(sentRow().textContent).not.toContain("Quick bar");
});
