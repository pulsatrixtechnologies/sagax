// @vitest-environment happy-dom
// The person sees the time a run finished once per run (#9862): on the
// closing message's own bar (never a second time beside it), only once the
// turn is settled, under a row without a bar when the turn ends on a step,
// and that row's time hides with its customize zone.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AppState, Bot, InstanceInfo, Message } from "@/state/store";
import { formatTime } from "@/state/store";

vi.mock("./ChatMarkdown", async (importOriginal) => ({
  ...await importOriginal<typeof import("./ChatMarkdown")>(),
  ChatMarkdown: ({ text }: { text: string }) => createElement("p", null, text),
}));
vi.mock("./ToolActivity", async (importOriginal) => ({
  ...await importOriginal<typeof import("./ToolActivity")>(),
  ToolActivity: ({ tool }: { tool: { name: string } }) => createElement("span", null, tool.name),
}));
vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false } }, ready: true }),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/cloud-guest", () => ({ useCanWriteIn: () => true }));
vi.mock("./ModelPicker", () => ({ ModelPicker: () => null }));

const { ChatView } = await import("./ChatView");
const { BotEditorStore, initialState } = await import("@/state/store");
const { UiCustomizeProvider } = await import("./ui-customize");
const { UI_LAYOUT_KEY } = await import("@/lib/ui-layout/types");
const { resetUiLayoutStoreForTests } = await import("@/lib/ui-layout/preference");

const message = (id: string, parentId: string | undefined, fields: Partial<Message>): Message =>
  ({ id, parentId, role: "bot", kind: "text", at: new Date(2026, 9, 3, 9, Number(id.slice(1))).getTime(), ...fields });
// Two runs: a question, then three bot messages, the last closing its turn.
const ordered: Message[] = [];
for (let run = 0; run < 2; run++) {
  const at = run * 10;
  ordered.push(
    message(`u${at + 3}`, ordered.at(-1)?.id, { role: "user", text: `Question ${run}` }),
    message(`m${at}`, `u${at + 3}`, { turnId: `t${run}` }),
    message(`m${at + 1}`, `m${at}`, { turnId: `t${run}` }),
    message(`m${at + 2}`, `m${at + 1}`, { turnId: `t${run}`, turnTerminal: true }),
  );
}
const at = (hour: number, minute: number) => new Date(2026, 9, 3, hour, minute).getTime();
// A turn still writing: rows after the turn started, none terminal.
const liveRows: Message[] = [
  { id: "u-live", parentId: null, role: "user", kind: "text", at: at(22, 1), text: "Live question" },
  { id: "m-live-1", parentId: "u-live", role: "bot", kind: "text", at: at(22, 2), text: "One", turnId: "live" },
  { id: "m-live-2", parentId: "m-live-1", role: "bot", kind: "text", at: at(22, 3), text: "Two", turnId: "live" },
] as Message[];
// A settled turn that ends on a step: no answer text closes it.
const stepRow = (id: string, parentId: string, minute: number, name: string): Message =>
  ({ id, parentId, role: "bot", kind: "activity", at: at(22, minute), turnId: "tool", tool: { name, input: "{}", ok: true, durationMs: 100 } }) as Message;
// A note between the steps: the layout's kept bar rests on it, the turn ends
// on the step after it.
const toolRows: Message[] = [
  { id: "u-tool", parentId: null, role: "user", kind: "text", at: at(22, 1), text: "Tool question" },
  stepRow("s-tool-1", "u-tool", 2, "Read"),
  stepRow("s-tool-2", "s-tool-1", 3, "Grep"),
  { id: "t-note", parentId: "s-tool-2", role: "bot", kind: "text", at: at(22, 4), text: "Reading it again.", turnId: "tool" },
  stepRow("s-tool-3", "t-note", 5, "Bash"),
] as Message[];

const profile = (id: string, extra: Partial<Bot> = {}): Bot => ({
  id, threadId: `${id}-thread`, name: id, title: "", description: "", color: "green",
  notifications: true, unread: false, busy: false, messages: [], modelSelection: { instanceId: "test", model: "m" },
  tasks: [{ threadId: `${id}-thread`, title: "Thread", createdAt: 1, busy: false, activity: "idle", modelSelection: { instanceId: "test", model: "m" }, approvalMode: "ask" }],
  ...extra,
});

// The running state lives on the thread's task (currentTaskBot reads it there).
const stateFor = (rows: Message[], task: Partial<NonNullable<AppState["bots"][number]["tasks"]>[number]> = {}): AppState => ({
  ...initialState,
  connected: true,
  selectedId: "pepper",
  bots: [profile("pepper", {
    messages: rows,
    activeLeafId: rows.at(-1)!.id,
    tasks: [{ threadId: "pepper-thread", title: "Thread", createdAt: 1, busy: false, activity: "idle", modelSelection: { instanceId: "test", model: "m" }, approvalMode: "ask", ...task }],
  }), profile("scout")],
  instances: [{ instanceId: "test", driverKind: "codex", displayName: "Test", snapshot: { state: "available" }, models: { options: [{ id: "m", label: "Model M" }] } } as unknown as InstanceInfo],
  config: { features: { showToolCalls: true } } as AppState["config"],
});
const dispatch = vi.fn();
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
async function draw(state: AppState, customize = false) {
  const container = document.createElement("div");
  document.body.append(container);
  const root: Root = createRoot(container);
  const value = { state, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  const children = createElement(ChatView, { bot: state.bots.find((bot) => bot.id === "pepper")! });
  flushSync(() => root.render(customize
    ? createElement(UiCustomizeProvider, null, createElement(BotEditorStore, { value, children }))
    : createElement(BotEditorStore, { value, children })));
  await settle();
  return () => {
    flushSync(() => root.unmount());
    container.remove();
  };
}
const runEndTimes = () => [...document.querySelectorAll("[data-run-end-time]")];
const runEndBars = () => [...document.querySelectorAll("[data-message-time][data-run-end]")];

beforeAll(() => {
  // late on the day of the thread, so its separator reads "Today"
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 9, 3, 23, 0));
  vi.stubGlobal("fetch", () => new Promise(() => {}));
});
afterAll(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("chat run end time", () => {
  it("shows exactly one local time under the last message of each run", async () => {
    const clean = await draw(stateFor(ordered));
    // the closing messages' own bars carry the run's end time, never a second line
    expect(runEndBars().map((node) => node.getAttribute("data-time"))).toEqual([formatTime(ordered[3]!.at), formatTime(ordered[7]!.at)]);
    expect(runEndTimes()).toHaveLength(0);
    clean();
  });

  it("leaves a running turn unstamped", async () => {
    const clean = await draw(stateFor(liveRows, { busy: true, activity: "working", turnStartedAt: at(22, 0) }));
    expect(runEndBars()).toHaveLength(0);
    expect(runEndTimes()).toHaveLength(0);
    clean();
  });

  it("stamps a settled turn that ends on a step under its row", async () => {
    const clean = await draw(stateFor(toolRows));
    const times = runEndTimes();
    expect(times).toHaveLength(1);
    expect(times[0]!.textContent).toBe(formatTime(at(22, 5)));
    // the element is registered like its neighbours: movable and hideable
    expect(times[0]!.closest("[data-ui-movable]")?.getAttribute("data-ui-zone")).toBe("runEndTimes");
    expect(runEndBars()).toHaveLength(0);
    clean();
  });

  it("yields the step row's end time to the layout's kept bar", async () => {
    // Claude keeps the last reply's bar in sight: its time already reads for
    // the turn, so the step row adds no second one.
    localStorage.setItem("sagax.interfaceLayout.v1", "claude");
    const clean = await draw(stateFor(toolRows));
    expect(runEndTimes()).toHaveLength(0);
    clean();
    localStorage.removeItem("sagax.interfaceLayout.v1");
  });

  it("hides the step row's end time with its customize zone", async () => {
    resetUiLayoutStoreForTests();
    localStorage.setItem(UI_LAYOUT_KEY, JSON.stringify({ version: 1, zones: { runEndTimes: { hidden: ["chat.runEndTimes.time"] } } }));
    const clean = await draw(stateFor(toolRows), true);
    expect(runEndTimes()).toHaveLength(0);
    clean();
    resetUiLayoutStoreForTests();
  });
});