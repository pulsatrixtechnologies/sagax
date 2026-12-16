import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import type { AppConfig } from "../config.ts";
import { createDecider, deciderReady, type Decider } from "./index.ts";
import { deciderLogFileFor, flushDeciderLog } from "./log.ts";
import { relaySeam } from "./relay.ts";
import { ROOM_ROUTING_TIMEOUT_MS } from "./room-routing.ts";
import {
  TASK_CLASS_INSTRUCTIONS, TASK_CLASS_OPTIONS, TASK_CLASS_TIMEOUT_MS, decideTaskClass, isDecidedTaskClass, taskClassRequest,
} from "./task-class.ts";
import type { ChoiceAnswer, DeciderResult } from "./types.ts";

type Choose = Decider["choose"];

function answering(result: DeciderResult<ChoiceAnswer>) {
  const choose = vi.fn(async () => result) as unknown as Choose & ReturnType<typeof vi.fn>;
  return { choose };
}

const picked = (choice: string, pTop: number): DeciderResult<ChoiceAnswer> =>
  ({ ok: true, provider: "jev", latencyMs: 340, answers: { type: "choice", choice, pTop, margin: pTop - 0.05, probabilities: { [choice]: pTop } } });

const INPUT = { text: "Why does the nightly import fail on the second page?", botTitle: "Data Engineer" };

describe("task class request", () => {
  it("offers the classes the words decide, never the measured one, and sends the request and the bot's title only", () => {
    const { state, question } = taskClassRequest(INPUT);
    expect(Object.keys(question.options)).toEqual(["vision", "long-reading", "coding", "reasoning", "automation", "quick", "general"]);
    expect(question.options).not.toHaveProperty("large-context");
    expect(question.instructions).toBe(TASK_CLASS_INSTRUCTIONS);
    expect(question.instructions).toBe("Which kind of task is this request?");
    expect(state).toEqual({ request: INPUT.text, bot_title: "Data Engineer" });
  });

  it("bounds the request and the title, and leaves out a title the bot does not have", () => {
    const { state } = taskClassRequest({ text: `  ${"x".repeat(20_000)}  `, botTitle: `Lead\n${"y".repeat(300)}` });
    expect(state.request.length).toBe(8_000);
    expect(state.bot_title!.length).toBe(120);
    expect(state.bot_title).not.toContain("\n");
    expect(taskClassRequest({ text: "hello", botTitle: "  " }).state).toEqual({ request: "hello" });
  });

  it("knows which answers are classes it offered", () => {
    for (const cls of Object.keys(TASK_CLASS_OPTIONS)) expect(isDecidedTaskClass(cls)).toBe(true);
    for (const other of ["large-context", "toString", "", undefined, 3]) expect(isDecidedTaskClass(other)).toBe(false);
  });
});

describe("decideTaskClass", () => {
  it("asks the taskClass job once, within room routing's budget", async () => {
    const decider = answering(picked("coding", 0.91));
    expect(await decideTaskClass(decider, INPUT)).toEqual({ kind: "class", taskClass: "coding", probability: 0.91 });
    expect(decider.choose).toHaveBeenCalledTimes(1);
    const [seam, state, question, options] = decider.choose.mock.calls[0]!;
    expect(seam).toBe("taskClass");
    expect(state).toEqual({ request: INPUT.text, bot_title: "Data Engineer" });
    expect(question.instructions).toBe(TASK_CLASS_INSTRUCTIONS);
    expect(options.timeoutMs).toBe(TASK_CLASS_TIMEOUT_MS);
    expect(TASK_CLASS_TIMEOUT_MS).toBe(ROOM_ROUTING_TIMEOUT_MS);
  });

  it("follows an answer in time whatever its probability: no threshold", async () => {
    expect(await decideTaskClass(answering(picked("reasoning", 0.21)), INPUT)).toEqual({ kind: "class", taskClass: "reasoning", probability: 0.21 });
  });

  it.each(["disabled", "job_off", "no_key", "timeout", "unreachable", "rejected", "rate_limited", "overloaded", "http_error", "malformed"] as const)(
    "falls back to the keywords on %s",
    async (reason) => {
      expect(await decideTaskClass(answering({ ok: false, reason }), INPUT)).toEqual({ kind: "fallback", reason });
    },
  );

  it("falls back on a class that was never offered, and on a decider that throws", async () => {
    expect(await decideTaskClass(answering(picked("large-context", 0.99)), INPUT)).toEqual({ kind: "fallback", reason: "malformed" });
    expect(await decideTaskClass(answering(picked("poetry", 0.99)), INPUT)).toEqual({ kind: "fallback", reason: "malformed" });
    const throwing = { choose: vi.fn(async () => { throw new Error("boom"); }) as unknown as Choose };
    expect(await decideTaskClass(throwing, INPUT)).toEqual({ kind: "fallback", reason: "malformed" });
  });

  it("never asks about a request with no words", async () => {
    const decider = answering(picked("quick", 0.9));
    expect(await decideTaskClass(decider, { text: "   " })).toEqual({ kind: "fallback", reason: "no_text" });
    expect(decider.choose).not.toHaveBeenCalled();
  });
});

describe("the taskClass job through the decider", () => {
  const KEY = "tsk_task_class_test_key";
  const ON: AppConfig = { decider: { enabled: true, key: KEY, jobs: { taskClass: true } } };
  const jevAnswer = (choice: string) => new Response(JSON.stringify({
    answers: { answer: { type: "choice", choice, probabilities: { [choice]: 0.88, general: 0.12 } } },
    usage: { input_tokens: 90 },
  }), { status: 200, headers: { "content-type": "application/json" } });

  it("is off until switched on, and has its own switch", () => {
    expect(deciderReady(ON, "taskClass")).toBe(true);
    expect(deciderReady(ON, "roomRouting")).toBe(true);
    // a job left out of `jobs` (an install from before this job): nothing is asked
    const absent: AppConfig = { decider: { enabled: true, key: KEY } };
    expect(deciderReady(absent, "taskClass")).toBe(false);
    expect(deciderReady(absent, "roomRouting")).toBe(true);
    const off: AppConfig = { decider: { ...ON.decider, jobs: { taskClass: false } } };
    expect(deciderReady(off, "taskClass")).toBe(false);
    expect(deciderReady(off, "roomRouting")).toBe(true);
    expect(deciderReady({ decider: { ...ON.decider, enabled: false } }, "taskClass")).toBe(false);
    expect(deciderReady({ decider: { enabled: true } }, "taskClass")).toBe(false);
  });

  it("does not ride the included token: the relay does not take this job", () => {
    expect(relaySeam("taskClass")).toBe(false);
  });

  it("logs one row per call under its own seam, without the request's words", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "task-class-log-"));
    try {
      const fetchImpl = vi.fn(async () => jevAnswer("coding")) as unknown as typeof fetch;
      const decider = createDecider({ config: () => ON, fetch: fetchImpl, dataDir });
      const secret = "Refactor the zebra-crossing parser";
      expect(await decideTaskClass(decider, { text: secret, botTitle: "Parser Owner" })).toMatchObject({ kind: "class", taskClass: "coding" });
      await flushDeciderLog(dataDir);
      const raw = readFileSync(deciderLogFileFor(dataDir, new Date()), "utf8");
      const rows = raw.trim().split("\n").map((line) => JSON.parse(line));
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ seam: "taskClass", provider: "jev", ok: true, choice: "coding", pTop: 0.88 });
      expect(raw).not.toContain("zebra");
      expect(raw).not.toContain("Parser Owner");
      expect(raw).not.toContain(KEY);
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("answers job_off without a network call when its switch is off", async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const decider = createDecider({ config: () => ({ decider: { ...ON.decider, jobs: { taskClass: false } } }), fetch: fetchImpl });
    expect(await decideTaskClass(decider, INPUT)).toEqual({ kind: "fallback", reason: "job_off" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
