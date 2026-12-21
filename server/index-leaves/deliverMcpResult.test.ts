import { expect, it, vi } from "vitest";
import { createDeliverMcpResult } from "./deliverMcpResult.ts";

it("resumes the original speaker's thread once and ignores a removed thread", () => {
  const startTurn = vi.fn(async () => undefined);
  const resumes = vi.fn();
  const deliver = createDeliverMcpResult({
    exists: (bot, thread) => bot === "nimbus" && thread === "notes",
    busy: () => false,
    startTurn,
    resumes,
  });
  const speaker = { origin: "person" as const, principalId: "ada" };
  deliver("nimbus", "removed", speaker, true, "discard");
  deliver("nimbus", "notes", speaker, false, "ready");
  expect(startTurn).toHaveBeenCalledTimes(1);
  expect(resumes, "an ordinary turn left it at work").not.toHaveBeenCalled();
  expect(startTurn).toHaveBeenCalledWith("nimbus", "ready", { threadId: "notes", cardContinuation: true, speaker });
  // a confined turn left it at work: the conversation is confined before the turn that reads the result starts
  startTurn.mockImplementationOnce(async () => { expect(resumes).toHaveBeenCalledWith("notes"); return undefined; });
  deliver("nimbus", "notes", speaker, true, "ready");
  expect(startTurn).toHaveBeenCalledTimes(2);
});
