import { afterEach, expect, it, vi } from "vitest";

import { serverApprovalWords } from "../approvals/approval-words.ts";
import { createStartMeetingSummary } from "./startMeetingSummary.ts";

afterEach(() => { vi.useRealTimers(); });

const OUTSIDE = "unproven:a1";
function meeting(start: () => Promise<void> = async () => {}, language = "en") {
  const order: string[] = [], rows: Record<string, unknown>[] = [];
  const started: Record<string, unknown>[] = [];
  let free = true;
  const host = {
    turnSpeakers: new Map(), store: { bot: () => ({}), taskByThread: () => ({}), appendMessage: (_thread: string, row: Record<string, unknown>) => rows.push(row) }, failedTurnTool: (name: string) => ({ name, ok: false }),
    approvalOwnerId: () => "ada", languageOfPerson: () => language, serverApprovalWords,
    canAdmitDirectTurn: () => free, botmailConfined: { setOff: (by: { confined: unknown }) => { order.push(`confined ${by.confined}`); return by; } },
    startTurn: (_bot: string, _prompt: string, turn: Record<string, unknown>) => { order.push("turn"); started.push(turn); return start(); },
  };
  return { summarize: createStartMeetingSummary(() => host), order, rows, started, set: (value: boolean) => { free = value; } };
}

it("a summary with a voice from outside goes on confined, one between colleagues does not [D-20261226-008]", () => {
  const h = meeting();
  h.summarize("b", "t", "Sum up.", { confined: OUTSIDE });
  h.summarize("b", "t", "Sum up.", { confined: undefined });
  expect(h.order).toEqual([`confined ${OUTSIDE}`, "turn", "turn"]);
  expect(h.started).toEqual([{ threadId: "t", cardContinuation: true, provenance: "unproven", confined: OUTSIDE }, { threadId: "t", cardContinuation: true, provenance: "unproven" }]);
});

it("it waits for the turn at work there, which it never confines", async () => {
  vi.useFakeTimers();
  const h = meeting();
  h.set(false);
  h.summarize("b", "t", "Sum up.", { confined: OUTSIDE });
  expect(h.order).toEqual([]);
  h.set(true);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(h.order).toEqual([`confined ${OUTSIDE}`, "turn"]);
});

it("on an engine that cannot ask, what was said stays for the person, and the line says why", async () => {
  const h = meeting(async () => { throw Object.assign(new Error("no"), { code: "botmail_engine" }); });
  h.summarize("b", "t", "Sum up.", { confined: OUTSIDE, transcript: "[00:00:00] We ship Friday." });
  await vi.waitFor(() => expect(h.rows).toHaveLength(2));
  expect(h.rows[0]).toEqual({ role: "bot", kind: "text", callerData: true, text: "Meeting transcript.\n\n[00:00:00] We ship Friday." });
  expect((h.rows[1]!.tool as { name: string }).name).toMatch(/^The summary could not be written: someone from outside your organization may have spoken.*Use Claude or Codex/);
  const french = meeting(async () => { throw Object.assign(new Error("no"), { code: "botmail_engine" }); }, "fr");
  french.summarize("b", "t", "Sum up.", { confined: OUTSIDE });
  await vi.waitFor(() => expect(french.rows).toHaveLength(1));
  expect((french.rows[0]!.tool as { name: string }).name, "in the language of the person who reads it").toMatch(/^Le résumé n'a pas pu être écrit/);
  const down = meeting(async () => { throw new Error("The engine is down."); });
  down.summarize("b", "t", "Sum up.", {});
  await vi.waitFor(() => expect(down.rows).toHaveLength(1));
  expect((down.rows[0]!.tool as { name: string }).name).toBe("the meeting notes could not start: The engine is down.");
});
