// [M-20261210-002] How a teammate's work ended travels as data on its result
// row (shared/handoff-outcome.ts): the status, the reason, the wait that ran
// out, the work thread and the message that held the question. The row's
// stored name stays the English line, and a row stored before the record
// existed still reads as its words. Neutral names only.
import { describe, expect, it } from "vitest";

import { storedHandoffOutcome } from "../../shared/handoff-outcome.ts";
import type { WireMessage } from "../../shared/wire.ts";
import { createIncomingHandoffReceipts, handoffResultName, waitingQuestionMessageId } from "./incomingHandoffReceipts.ts";

const HOME = "thread-home";
const WORK = "thread-work";
const asker = { id: "wren", name: "Wren", color: "blue" as const };
const worker = { id: "nimbus", name: "Nimbus", color: "green" as const };

function world() {
  const threads = new Map<string, WireMessage[]>([[HOME, []], [WORK, []]]);
  const unread: string[] = [];
  let next = 0;
  const store = {
    taskByThread: (botId: string, threadId: string) => (botId === worker.id && threads.has(threadId)
      ? { threadId, ...(threadId === WORK ? { title: "Count the stock", openedBy: { kind: "work", botId: asker.id, name: asker.name } } : { title: "Chat" }) } : undefined),
    messagesFor: (threadId: string) => threads.get(threadId) ?? [],
    activePath: (threadId: string) => threads.get(threadId) ?? [],
    appendMessage: (threadId: string, message: Omit<WireMessage, "id" | "at">) => {
      const stored = { ...message, id: `m${++next}`, at: next } as WireMessage;
      threads.get(threadId)!.push(stored);
      return stored;
    },
    patchTask: (_botId: string, threadId: string, patch: { unread?: boolean }) => { if (patch.unread) unread.push(threadId); },
  };
  const host = { store, conversationThreadFor: () => HOME, achievementThreadPerson: () => null };
  return { ...createIncomingHandoffReceipts(() => host), store, threads, unread };
}

const settled = (over: Record<string, unknown> = {}) => ({ id: "ask-1", threadId: WORK, status: "expired", outcome: "expired", result: "the person did not answer within 240m", ...over });

describe("a teammate's result row", () => {
  it("carries how an expired request ended as data, with the question's message and who asked", () => {
    const w = world();
    w.store.appendMessage(WORK, { role: "bot", kind: "text", text: "I counted the shelves.\n\nNEEDS INPUT: Should I count the back room too?" });
    const question = w.threads.get(WORK)!.at(-1)!.id;
    w.noteIncomingHandoff({ id: "ask-1", threadId: WORK, text: "Count the stock" }, worker, asker);
    w.noteIncomingHandoffResult(settled({ outcomeCause: { code: "no_answer", waitMs: 4 * 60 * 60_000 } }), worker, asker);
    const [receipt, result] = w.threads.get(HOME)!;
    expect(receipt!.tool).toMatchObject({ name: "Asked by Wren", handoffId: "ask-1", input: "Count the stock" });
    expect(result!.roomRequest).toEqual({ id: "ask-1", phase: "result" });
    expect(result!.tool!.ok).toBe(false);
    // the stored English line is unchanged: an app without the record reads it
    expect(result!.tool!.name).toBe("Nimbus — expired: the person did not answer within 240m");
    expect(result!.tool!.outcome).toEqual({
      status: "expired", reason: "no_answer", waitMs: 4 * 60 * 60_000, threadId: WORK,
      questionMessageId: question, askedBy: { botId: "wren", name: "Wren" },
    });
    expect(result!.threadRef).toEqual({ botId: "nimbus", threadId: WORK, title: "Count the stock" });
    // the question's words are never copied onto the row: only its message id
    expect(JSON.stringify(result)).not.toContain("back room");
    // news the person has not seen: the teammate's conversation reads unread
    expect(w.unread).toEqual([HOME]);
  });

  it("says each other ending with its own status and reason, and a completed one as today", () => {
    const cases: Array<[Record<string, unknown>, Record<string, unknown>]> = [
      [{ status: "failed", outcome: "stalled", result: "no activity for 20m" }, { status: "failed", reason: "stalled" }],
      [{ status: "failed", outcome: "provider_error", result: "model error" }, { status: "failed", reason: "provider_error" }],
      [{ status: "failed", outcome: "refused", result: "not reachable" }, { status: "failed", reason: "refused" }],
      [{ status: "cancelled", outcome: "stopped", result: "Stopped by user" }, { status: "cancelled", reason: "stopped" }],
      [{ status: "expired", outcome: "expired", outcomeCause: { code: "question_gone" }, result: "its question can no longer be answered" }, { status: "expired", reason: "question_gone" }],
      [{ status: "expired", outcome: "expired", outcomeCause: { code: "never_started" }, result: "never started" }, { status: "expired", reason: "never_started" }],
      [{ status: "completed", outcome: "done", result: "42 boxes" }, { status: "completed" }],
    ];
    for (const [facts, expected] of cases) {
      const w = world();
      w.noteIncomingHandoff({ id: "ask-1", threadId: WORK, text: "Count the stock" }, worker, asker);
      w.noteIncomingHandoffResult(settled(facts), worker, asker);
      const result = w.threads.get(HOME)!.at(-1)!;
      expect(result.tool!.outcome).toEqual({ ...expected, threadId: WORK, askedBy: { botId: "wren", name: "Wren" } });
      expect(result.tool!.ok).toBe(facts.status === "completed");
      expect(w.unread).toEqual(facts.status === "completed" ? [] : [HOME]);
    }
    const done = world();
    done.noteIncomingHandoff({ id: "ask-1", threadId: WORK, text: "Count the stock" }, worker, asker);
    done.noteIncomingHandoffResult(settled({ status: "completed", outcome: "done", result: "42 boxes" }), worker, asker);
    expect(done.threads.get(HOME)!.at(-1)!.tool).toMatchObject({ name: "Nimbus replied", ok: true, output: "42 boxes" });
  });

  it("is written once, and only where the receipt is", () => {
    const w = world();
    w.noteIncomingHandoffResult(settled(), worker, asker);
    expect(w.threads.get(HOME)).toHaveLength(0);
    w.noteIncomingHandoff({ id: "ask-1", threadId: WORK, text: "Count the stock" }, worker, asker);
    w.noteIncomingHandoff({ id: "ask-1", threadId: WORK, text: "Count the stock" }, worker, asker);
    w.noteIncomingHandoffResult(settled(), worker, asker);
    w.noteIncomingHandoffResult(settled(), worker, asker);
    expect(w.threads.get(HOME)).toHaveLength(2);
  });

  it("names the question's message: the newest card still there, else the teammate's line that ends on its question", () => {
    const rows = [
      { id: "a", role: "bot", kind: "text", text: "NEEDS INPUT: First?" },
      { id: "b", role: "user", kind: "text", text: "NEEDS INPUT: not the bot's" },
      { id: "c", role: "bot", kind: "text", text: "Done so far.\nNEEDS INPUT: Second?" },
      { id: "d", role: "bot", kind: "text", text: "Nothing to ask." },
    ] as WireMessage[];
    expect(waitingQuestionMessageId(rows)).toBe("c");
    expect(waitingQuestionMessageId(rows, ["gone", "a"])).toBe("a");
    expect(waitingQuestionMessageId(rows.slice(3))).toBeUndefined();
  });
});

describe("a result row stored before the record existed", () => {
  it("has no record and keeps its stored words", () => {
    const old = { name: handoffResultName("Nimbus", { status: "expired", result: "the person did not answer within 4 h" }), ok: false };
    expect(old.name).toBe("Nimbus — expired: the person did not answer within 4 h");
    expect(storedHandoffOutcome(old)).toBeUndefined();
    // nothing is guessed from a malformed or unknown record either
    expect(storedHandoffOutcome({ outcome: { status: "paused", threadId: WORK } })).toBeUndefined();
    expect(storedHandoffOutcome({ outcome: { status: "expired" } })).toBeUndefined();
    expect(storedHandoffOutcome({ outcome: { status: "expired", reason: "made_up", waitMs: -1, threadId: WORK } })).toEqual({ status: "expired", threadId: WORK });
  });
});
