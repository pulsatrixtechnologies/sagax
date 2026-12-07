import { transpileTs } from "../testing/transpile.ts";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { RuntimeEvent } from "../contracts.ts";
import { classifyContinuable, makeCapContinuationSubscriber, writeTurnHandoff } from "./turn-continuation.ts";

let temp: string | undefined;
afterEach(() => {
  if (temp) { rmSync(temp, { recursive: true, force: true }); temp = undefined; }
  delete process.env.SAGAX_DATA_DIR;
  vi.restoreAllMocks();
});

function withTempDataDir(): string {
  temp = mkdtempSync(join(tmpdir(), "omb-handoff-"));
  process.env.SAGAX_DATA_DIR = temp;
  return temp;
}

describe("writeTurnHandoff", () => {
  it("uses the active task instead of an older request or a later image message", () => {
    withTempDataDir();
    const path = writeTurnHandoff({
      threadId: "current", turnId: "turn", toolCalls: 0,
      task: "Repair the parser test",
      messages: [
        { role: "user", content: "List repository files" },
        { role: "assistant", content: "Listed the files" },
        { role: "user", content: [{ type: "text", text: "Repair the parser test" }, { type: "image_url", image_url: { url: "[base64 image/png data removed]" } }] },
        { role: "user", content: [{ type: "text", text: "Screenshot result from tool call read" }] },
      ],
    });
    const text = readFileSync(path!, "utf8");
    expect(text).toContain("Repair the parser test");
    expect(text).not.toContain("List repository files");
    expect(text).not.toContain("data:image");
    expect(text).not.toContain("Screenshot result");
  });

  it("retains delivered updates in order without treating internal user messages as instructions", () => {
    withTempDataDir();
    const path = writeTurnHandoff({
      threadId: "updated", turnId: "turn", toolCalls: 0, task: "Prepare a release",
      updates: ["Draft only; do not publish", "Use version 2"],
      messages: [
        { role: "user", content: "Prepare a release" },
        { role: "user", content: "Draft only; do not publish" },
        { role: "user", content: "Use version 2" },
        { role: "user", content: "Synthetic internal corrective prompt" },
      ],
    });
    const text = readFileSync(path!, "utf8");
    expect(text).toContain("Draft only; do not publish");
    expect(text).toContain("Use version 2");
    expect(text.indexOf("Draft only")).toBeLessThan(text.indexOf("Use version 2"));
    expect(text).not.toContain("Synthetic internal corrective prompt");
  });

  it("writes a structured handoff with the original task, ordered tool calls, and last text", () => {
    const dir = withTempDataDir();
    const path = writeTurnHandoff({
      threadId: "thread-abc", turnId: "turn-xyz", model: "test-model",
      hasUsage: true, usage: { input: 10, output: 20 },
      failure: "Stopped after 64 steps without a final answer",
      toolCalls: 3,
      task: "Build the thing",
      messages: [
        { role: "user", content: "Build the thing" },
        { role: "assistant", content: null, tool_calls: [{ function: { name: "host_shell_exec", arguments: "{\"command\":\"ls\"}" } }] },
        { role: "tool", content: JSON.stringify({ ok: true, result: "files" }) },
        { role: "tool", content: JSON.stringify({ ok: false, result: "boom" }) },
        { role: "assistant", content: "Almost done" },
      ],
    });
    expect(path).not.toBeNull();
    expect(path).toContain(join(dir, "handoffs", "cap-"));
    const text = readFileSync(path!, "utf8");
    expect(text).toContain("# Handoff - turn ended without a final answer");
    expect(text).toContain("## Current task");
    expect(text).toContain("Build the thing");
    expect(text).toContain("1. host_shell_exec - {\"command\":\"ls\"}");
    expect(text).toContain("result ok: {\"ok\":true,\"result\":\"files\"}");
    expect(text).toContain("result FAILED: {\"ok\":false,\"result\":\"boom\"}");
    expect(text).toContain("Almost done");
    expect(text).toContain("Stop reason: Stopped after 64 steps");
    expect(text).toContain("Tokens this turn: 10 in / 20 out");
  });

  it("returns null when the handoff cannot be written", () => {
    process.env.SAGAX_DATA_DIR = join(tmpdir(), "omb-handoff-", "does-not-exist", "nested");
    expect(writeTurnHandoff({ threadId: "t", turnId: "u", toolCalls: 0, task: "Continue", messages: [] })).not.toBeNull();
    rmSync(join(tmpdir(), "omb-handoff-"), { recursive: true, force: true });
  });
});

describe("classifyContinuable", () => {
  it.each([
    ["budget cap message", "error", "Stopped after 64 steps without a final answer. The steps so far already ran, so ask only for what's left.", "cap"],
    ["legacy limit message", "error", "model-call limit reached before a final response", "cap"],
    ["tool-call cap message", "error", "Stopped after 200 tool calls without a final answer. The steps so far already ran, so ask only for what's left.", "cap"],
    // A provider's error is not a spent budget, whatever its words: a new
    // thread would only hit the same limit again.
    ["provider rate limit (429)", "error", "upstream HTTP 429: {\"error\":{\"message\":\"Rate limit reached\"}}", null],
    ["provider quota", "error", "upstream HTTP 429: {\"error\":{\"message\":\"Monthly usage limit reached\"}}", null],
    ["provider body quoting the cap", "error", "upstream HTTP 500: Stopped after 3 steps without a final answer", null],
    ["provider usage limit", "error", "You have reached your usage limit reached for today", null],
    // A tool error includes a person's denial: never continued by itself.
    ["tool_error terminal", "tool_error", "One or more tool operations failed or were denied. See the tool results; the final response is not an execution receipt.", null],
    ["provider config 400 (non-multimodal)", "error", "upstream HTTP 400: {\"error\":{\"message\":\"deepseek-ai/DeepSeek-V4-Flash-0731 is not a multimodal model\"}}", null],
    ["unknown model", "error", "Model \"nope\" does not exist", null],
    ["no failure text", "error", undefined, null],
    ["successful turn", null, "done", null],
  ] as const)("%s → %s", (_name, stopReason, failure, expected) => {
    expect(classifyContinuable(stopReason, failure)).toBe(expected);
  });
});

interface FakeHarness {
  sub: (event: RuntimeEvent) => void;
  calls: { createTask: unknown[][]; dispatch: unknown[][]; append: unknown[][] };
  setClock: (now: number) => void;
  failNextStart: () => void;
}

function harness(options?: { taskTitle?: string; taskForEveryThread?: boolean; requested?: Set<string> }): FakeHarness {
  const calls: FakeHarness["calls"] = { createTask: [], dispatch: [], append: [] };
  const task = { threadId: "thread-cont", title: "Continue: Whatever", projectId: undefined as string | undefined, approvalMode: "ask" as const, modelSelection: undefined };
  let clock = 1_000_000;
  let failNext = false;
  const taskTitle = options?.taskTitle ?? "Build the thing";
  const store = {
    botByThread: (threadId: string) => (threadId === "thread-1" || options?.taskForEveryThread ? { id: "bot-1", name: "B" } : undefined),
    taskByThread: (_botId: string, threadId: string) =>
      (threadId === "thread-1" || options?.taskForEveryThread ? { title: taskTitle, projectId: undefined as string | undefined, approvalMode: "ask" as const, modelSelection: undefined } : undefined),
    createTask: (...args: unknown[]) => { calls.createTask.push(args); return task; },
    appendMessage: (...args: unknown[]) => { calls.append.push(args); return {}; },
  };
  const dispatch = async (...args: unknown[]) => {
    calls.dispatch.push(args);
    if (failNext) throw new Error("thread_busy");
  };
  const sub = makeCapContinuationSubscriber({
    store: store as unknown as Parameters<typeof makeCapContinuationSubscriber>[0]["store"],
    dispatch: dispatch as unknown as Parameters<typeof makeCapContinuationSubscriber>[0]["dispatch"],
    reportsToRequester: (threadId) => options?.requested?.has(threadId) === true,
    now: () => clock,
  });
  return {
    sub, calls,
    setClock: (now: number) => { clock = now; },
    failNextStart: () => { failNext = true; },
  };
}

function capEvent(threadId = "thread-1", over: Partial<RuntimeEvent> = {}): RuntimeEvent {
  return { threadId, type: "cap.exhausted", handoffPath: "/tmp/handoff.md", reason: "cap", ...over } as RuntimeEvent;
}

describe("makeCapContinuationSubscriber", () => {
  it("creates a Continue task, hands the runtime a turn seeded with the handoff, and posts an activity message", async () => {
    const h = harness();
    h.sub(capEvent());
    await vi.waitFor(() => expect(h.calls.createTask.length).toBe(1));
    expect(h.calls.createTask[0][1]).toBe("Continue: Build the thing");
    // The continuation never takes over the person's open thread.
    expect(h.calls.createTask[0][2]).toBe(false);
    // 2026-10-28: opened by the bot itself, so with one conversation it is a
    // job beside the conversation, never a new topic in it; and it is not
    // confidential when the thread it continues is not.
    expect(h.calls.createTask[0][4]).toMatchObject({ botId: "bot-1", name: expect.any(String) });
    expect(h.calls.createTask[0][10]).toBe(false);
    await vi.waitFor(() => expect(h.calls.dispatch.length).toBe(1));
    // On the job runtime: the bot's notice to itself, from the stopped thread to the new one.
    expect(h.calls.dispatch[0].slice(0, 3)).toEqual(["bot-1", "thread-1", "thread-cont"]);
    expect(h.calls.dispatch[0][3]).toContain("/tmp/handoff.md");
    await vi.waitFor(() => expect(h.calls.append.length).toBe(1));
    expect(h.calls.append[0][1]).toMatchObject({ kind: "activity", tool: { ok: true } });
  });

  it("refuses to continue a continuation (title already starts with 'Continue: ')", async () => {
    const h = harness({ taskTitle: "Continue: Build the thing" });
    h.sub(capEvent());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.calls.createTask.length).toBe(0);
    expect(h.calls.dispatch.length).toBe(0);
  });

  it("never continues the same source thread twice", async () => {
    const h = harness();
    h.sub(capEvent());
    h.sub(capEvent());
    await vi.waitFor(() => expect(h.calls.createTask.length).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.calls.createTask.length).toBe(1);
  });

  it("caps at five continuations per bot per hour", async () => {
    const h = harness({ taskForEveryThread: true });
    for (let i = 0; i < 6; i += 1) h.sub(capEvent(`thread-${i}`));
    await vi.waitFor(() => expect(h.calls.createTask.length).toBe(5));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.calls.createTask.length).toBe(5);
    // A fresh hour window resets the budget.
    h.setClock(1_000_000 + 3600e3 + 1);
    h.sub(capEvent("thread-6"));
    await vi.waitFor(() => expect(h.calls.createTask.length).toBe(6));
  });

  it("escalates with a failing activity message when the runtime refuses the continuation", async () => {
    const h = harness();
    h.failNextStart();
    h.sub(capEvent());
    await vi.waitFor(() => expect(h.calls.append.length).toBe(1));
    const msg = h.calls.append[0][1] as { kind: string; tool: { name: string; ok?: boolean } };
    expect(msg).toMatchObject({ kind: "activity", tool: { ok: false } });
    expect(String(msg.tool.name)).toContain("auto-continuation failed");
    expect(String(msg.tool.name)).toContain("/tmp/handoff.md");
  });

  // A teammate's assigned turn returns its stop and handoff to the requester,
  // who sends what is left: an unattended second owner would redo the same
  // work beside that re-send, and its result would never reach the requester.
  it("leaves work another bot awaits to that requester, and keeps continuing a person's own", async () => {
    const requested = new Set(["thread-1"]);
    const h = harness({ requested });
    h.sub(capEvent());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.calls.createTask.length).toBe(0);
    expect(h.calls.dispatch.length).toBe(0);
    expect(h.calls.append.length).toBe(0);
    // Read when the cap lands: once the assignment settled, the thread is the person's again.
    requested.clear();
    h.sub(capEvent());
    await vi.waitFor(() => expect(h.calls.dispatch.length).toBe(1));
  });

  it("ignores events that are not cap.exhausted", async () => {
    const h = harness();
    h.sub({ threadId: "thread-1", type: "turn.completed", ok: false } as RuntimeEvent);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.calls.createTask.length).toBe(0);
  });
});

// Which turns are their requester's to recover (index.ts reportsToRequester),
// run without starting a server. Only a requester that is handed the outcome
// can decide what to send next; where none is, the step cap continues the
// work on its own as before, rather than leaving it stopped with no one told.
describe("the harness's reportsToRequester", () => {
  const source = readFileSync(new URL("../index.ts", import.meta.url), "utf8");
  const from = source.indexOf("\nfunction reportsToRequester("), to = source.indexOf("\n/** Consume one delegated-turn watch");
  if (from < 0 || to <= from) throw new Error("reportsToRequester section moved");
  const code = transpileTs(source.slice(from, to));
  function owed(watch: Record<string, unknown>, rooms: string[] = []): boolean {
    const context = vm.createContext({
      delegationWatch: new Map([["work", watch]]), awaitedAsks: new Set(), coordinator: { all: () => [], active: () => [], runningIn: () => [] },
      store: {
        botByThread: (threadId: string) => threadId === "chief-dm" ? { id: "chief" } : undefined,
        groupByThread: (threadId: string) => rooms.includes(threadId) ? { id: `group-${threadId}` } : undefined,
        taskByThread: (botId: string, threadId: string) => botId === "chief" && threadId === "chief-dm" ? { threadId } : undefined,
      },
    });
    vm.runInContext(code, context, { filename: "index.ts (reportsToRequester fixture)" });
    return context.reportsToRequester("work") as boolean;
  }

  it("owes a delegation's step cap to a requester that is woken or polls, not to a room's transcript", () => {
    // a Chief's own conversation is woken with the outcome
    expect(owed({ sourceBotId: "chief", sourceThreadId: "chief-dm" })).toBe(true);
    expect(owed({ sourceThreadId: "chief-dm" })).toBe(true);
    // an external runtime polls the receipt
    expect(owed({ sourceBotId: "chief", sourceThreadId: "room", completionOwner: "external" }, ["room"])).toBe(true);
    // a room or group DM wakes no one: the work continues on its own
    expect(owed({ sourceBotId: "chief", sourceThreadId: "room" }, ["room"])).toBe(false);
    // a one-way send hands the work over
    expect(owed({ sourceBotId: "chief", sourceThreadId: "chief-dm", oneWay: true })).toBe(false);
  });
});
