import { expect, it } from "vitest";

import { settleSafetyHold } from "../safety/safety-review.ts";
import { createConfirmHeldCard } from "./confirmHeldCard.ts";

it("a line that is cut says so, and what an always keeps does not change with it", async () => {
  const rows: any[] = [], looked: any[] = [];
  const host = {
    DATA_DIR: "/nonexistent", appendDecision: () => {}, deliverableNotification: () => ({}), notify: () => {}, autoAnswerStepUp: () => [],
    keptCardRule: (_bot: unknown, _thread: string, candidate: unknown, _classes: unknown, from: unknown) => { looked.push({ candidate, from }); return undefined; },
    store: { bot: () => ({ id: "b", name: "Nimbus" }), botByThread: () => undefined, messagesFor: () => rows, appendMessage: (_thread: string, row: any) => { rows.push({ id: `m${rows.length}`, ...row }); return rows.at(-1); }, patchMessage: () => {} },
  };
  const confirm = createConfirmHeldCard(() => host);
  const asks = async (summary: string, source?: string) => {
    const answer = confirm({ threadId: "t", botId: "b", tool: "place_phone_call", summary, ...(source ? { source } : {}) });
    const { card } = rows.at(-1);
    settleSafetyHold(card.requestId, "deny");
    expect(await answer).toBe("deny");
    return card.subtitle as string;
  };
  const long = `Ben: ${"word ".repeat(150)}`;
  expect(await asks(long)).toMatch(/word…$/);
  expect((await asks(long)).length).toBeLessThanOrEqual(500);
  expect(await asks("Ben: Hi.", "email")).toBe("Ben: Hi.");
  expect(looked.at(-1).from, "where it is asked from").toBe("email");
  // the digest of the words as they were cut before
  const { wholeCallDigest } = await import("../approvals/owner-approval.ts");
  expect(looked[0].candidate.scope.action).toBe(wholeCallDigest(long.replace(/\s+/g, " ").trim().slice(0, 500)));
});
