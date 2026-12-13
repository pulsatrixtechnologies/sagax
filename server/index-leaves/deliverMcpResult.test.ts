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
  deliver("nimbus", "removed", speaker, "discard");
  deliver("nimbus", "notes", speaker, "ready");
  expect(startTurn).toHaveBeenCalledTimes(1);
  expect(startTurn).toHaveBeenCalledWith("nimbus", "ready", { threadId: "notes", cardContinuation: true, speaker });
});
