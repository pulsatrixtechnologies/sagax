import { describe, expect, it } from "vitest";

import { draftFollowUpLines } from "./summary-follow-ups.ts";

describe("follow-up suggestions on the summary model", () => {
  it("asks the chosen model, and refuses a reply that is not two or three questions", async () => {
    const calls: Array<{ prompt: string; model?: string }> = [];
    const lines = await draftFollowUpLines("Demo kept the open question.", async (prompt, options) => {
      calls.push({ prompt, model: options?.model });
      return "What is still open?\nWho answers it next?";
    }, "nimbus-local");
    expect(lines).toEqual(["What is still open?", "Who answers it next?"]);
    expect(calls[0]?.model).toBe("nimbus-local");
    expect(calls[0]?.prompt).toContain("Demo kept the open question.");
    await expect(draftFollowUpLines("Demo.", async () => "Only one line", "nimbus-local")).resolves.toBeUndefined();
    await expect(draftFollowUpLines("Demo.", async () => { throw new Error("refused"); }, "nimbus-local")).resolves.toBeUndefined();
  });
});
