import { expect, it, vi } from "vitest";
import { createDeliverMcpResult } from "./deliverMcpResult.ts";

it("resumes the original speaker's thread once and ignores a removed thread", () => {
  const steps: unknown[] = [];
  const startTurn = vi.fn(async () => { steps.push("starts"); });
  const setOff = vi.fn((by: { confined?: boolean }, into: string) => { steps.push([by.confined, into]); });
  const deliver = createDeliverMcpResult({
    exists: (bot, thread) => bot === "nimbus" && thread === "notes",
    busy: () => false,
    startTurn,
    setOff,
  });
  const speaker = { origin: "person" as const, principalId: "ada" };
  deliver("nimbus", "removed", speaker, true, "discard");
  deliver("nimbus", "notes", speaker, false, "ready");
  expect(startTurn).toHaveBeenCalledTimes(1);
  expect(steps, "an ordinary turn left it at work").toEqual([[false, "notes"], "starts"]);
  expect(startTurn).toHaveBeenCalledWith("nimbus", "ready", { threadId: "notes", cardContinuation: true, speaker });
  // a confined turn left it at work: the conversation is confined before the turn that reads the result starts
  deliver("nimbus", "notes", speaker, true, "ready");
  expect(steps.slice(2)).toEqual([[true, "notes"], "starts"]);
});
