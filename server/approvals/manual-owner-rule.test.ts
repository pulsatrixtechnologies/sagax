import { expect, it } from "vitest";
import { recognizeOwnerRule } from "./manual-owner-rule.ts";

it("returns the matched bot's server name when the typed phrase differs in case", () => {
  const result = recognizeOwnerRule(
    'Ask tool Read on any target for bot "ledger"',
    [{ id: "bot-ledger", name: "Ledger" }],
  );
  expect(result.draft.botId).toBe("bot-ledger");
  expect(result.botName).toBe("Ledger");
});
