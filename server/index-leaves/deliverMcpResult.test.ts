import { expect, it, vi } from "vitest";
import { createDeliverMcpResult } from "./deliverMcpResult.ts";

it("resumes the original speaker's thread once and ignores a removed thread", () => {
  const startTurn = vi.fn(async () => undefined);
  const deliver = createDeliverMcpResult({
    exists: (bot, thread) => bot === "nimbus" && thread === "notes",
    busy: () => false,
    startTurn,
  });
  const speaker = { origin: "person" as const, principalId: "ada" };
  deliver("nimbus", "removed", speaker, undefined, "discard");
  deliver("nimbus", "notes", speaker, undefined, "ready");
  expect(startTurn).toHaveBeenCalledTimes(1);
  expect(startTurn).toHaveBeenCalledWith("nimbus", "ready", { threadId: "notes", cardContinuation: true, speaker });
});

it("hands the wake the run its launching turn carried, and none when that turn carried none", () => {
  const startTurn = vi.fn(async () => undefined);
  const deliver = createDeliverMcpResult({ exists: () => true, busy: () => false, startTurn });
  deliver("nimbus", "notes", undefined as never, "run-1", "ready");
  expect(startTurn).toHaveBeenLastCalledWith("nimbus", "ready", { threadId: "notes", cardContinuation: true, routineRunId: "run-1" });
  deliver("nimbus", "notes", undefined as never, undefined, "ready");
  expect(startTurn).toHaveBeenLastCalledWith("nimbus", "ready", { threadId: "notes", cardContinuation: true });
});
