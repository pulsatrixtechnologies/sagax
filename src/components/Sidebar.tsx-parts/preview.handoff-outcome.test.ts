// [M-20261210-002] [D-20261210-007] The sidebar says how a teammate's work
// ended in the app's language, from the record its result row carries: the
// same words as the chat row, never the English sentence the row is named
// with. A row stored before the record existed keeps its words.
import { afterEach, describe, expect, it } from "vitest";

import type { Bot, Message } from "@/state/store";
import { setLocale } from "@/lib/i18n";
import { lastVisibleStepFailed } from "@/lib/mascot";
import { preview } from "./preview";

const FOUR_HOURS = 4 * 60 * 60_000;
const nimbus = { id: "nimbus", name: "Nimbus" } as Bot;
const wren = { id: "wren", name: "Wren" } as Bot;

function result(outcome: Record<string, unknown> | undefined, name = "Nimbus — expired: the person did not answer within 240m"): Message {
  return {
    id: "r1", role: "bot", kind: "activity", at: 2_000, roomRequest: { id: "ask-1", phase: "result" },
    from: { botId: "nimbus", name: "Nimbus", color: "green" },
    tool: { name, ok: false, ...(outcome ? { outcome: { threadId: "work-1", askedBy: { botId: "wren", name: "Wren" }, ...outcome } } : {}) },
    threadRef: { botId: "nimbus", threadId: "work-1", title: "Count the stock" },
  } as unknown as Message;
}
const receipt = { id: "r0", role: "bot", kind: "activity", at: 1_000, from: { botId: "wren", name: "Wren", color: "blue" },
  tool: { name: "Asked by Wren", ok: true, handoffId: "ask-1" }, threadRef: { botId: "nimbus", threadId: "work-1", title: "Count the stock" } } as unknown as Message;

afterEach(() => setLocale("en"));

describe("the sidebar line of a teammate's work that did not complete", () => {
  it("says an expired request in plain words, with the wait read from the data", () => {
    const rows = [receipt, result({ status: "expired", reason: "no_answer", waitMs: FOUR_HOURS, questionMessageId: "q1" })];
    // on the teammate's own row its name is already there: who the work was for
    expect(preview(nimbus, rows, [])).toBe("Work for Wren expired: no answer from you in 4 h");
    // on the row of the bot that asked: whose work it was
    expect(preview(wren, rows.slice(1), [])).toBe("Nimbus's work expired: no answer from you in 4 h");
    expect(preview(nimbus, [receipt, result({ status: "expired", reason: "no_answer", waitMs: 30 * 60_000 })], [])).toBe("Work for Wren expired: no answer from you in 30 m");
  });

  it("says it in French, informally", () => {
    setLocale("fr");
    const rows = [receipt, result({ status: "expired", reason: "no_answer", waitMs: FOUR_HOURS })];
    expect(preview(nimbus, rows, [])).toBe("Le travail pour Wren a expiré : tu n'as pas répondu en 4 h");
    expect(preview(wren, rows.slice(1), [])).toBe("Le travail de Nimbus a expiré : tu n'as pas répondu en 4 h");
  });

  it("says each other ending with its own reason", () => {
    const line = (outcome: Record<string, unknown>) => preview(nimbus, [receipt, result(outcome, "Nimbus — failed: raw stored words")], []);
    expect(line({ status: "failed", reason: "stalled" })).toBe("Work for Wren did not finish: the bot stopped responding");
    expect(line({ status: "failed" })).toBe("Work for Wren did not finish");
    expect(line({ status: "failed", reason: "refused" })).toBe("Work for Wren was refused: the request could not go through");
    expect(line({ status: "cancelled", reason: "stopped" })).toBe("Work for Wren was stopped before it finished");
    expect(line({ status: "expired", reason: "question_gone" })).toBe("Work for Wren expired: its question could no longer be answered");
  });

  it("keeps the stored words of a row written before the outcome was data, and of a completed one", () => {
    expect(preview(nimbus, [receipt, result(undefined, "Nimbus — expired: the person did not answer within 4 h")], [])).toBe("Nimbus — expired: the person did not answer within 4 h");
    const done = { ...result({ status: "completed" }, "Nimbus replied"), tool: { name: "Nimbus replied", ok: true, outcome: { status: "completed", threadId: "work-1" } } } as unknown as Message;
    expect(preview(nimbus, [receipt, done], [])).toBe("Nimbus replied");
  });
});

describe("the sidebar mark of a teammate's work that did not complete", () => {
  const rows = [receipt, result({ status: "expired", reason: "no_answer", waitMs: FOUR_HOURS })];

  it("stays while the conversation is unread and goes once the person has opened it", () => {
    expect(lastVisibleStepFailed(rows, true)).toBe(true);
    expect(lastVisibleStepFailed(rows, false)).toBe(false);
  });

  it("keeps the one rule for every other failed step, and for a row stored without the record: until a newer row", () => {
    const old = [receipt, result(undefined)];
    expect(lastVisibleStepFailed(old, true)).toBe(true);
    expect(lastVisibleStepFailed(old, false)).toBe(true);
    const failedTurn = [{ kind: "activity", tool: { name: "error: boom", ok: false } }] as unknown as Message[];
    expect(lastVisibleStepFailed(failedTurn, false)).toBe(true);
    expect(lastVisibleStepFailed([...rows, { kind: "text" } as unknown as Message], true)).toBe(false);
  });
});
