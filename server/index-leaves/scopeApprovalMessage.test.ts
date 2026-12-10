import { expect, it } from "vitest";
import { createScopeApprovalMessage } from "./scopeApprovalMessage.ts";

it("projects the readable approval fallback only to the person who receives the card", () => {
  const scope = createScopeApprovalMessage(() => ({
    isApprovalCardMessage: () => true,
    teamMemoryMemberMayAnswer: () => false,
    botForApproval: () => ({ id: "helper" }),
    approvalHostOf: () => ({ kind: "fleet" }),
    cardAnswererId: () => "reader",
    approvalOwnerName: () => "Reader",
  }));
  const row = { kind: "options", card: {
    requestId: "held-report", tool: "read_report",
    plain: { title: "Allow Helper to read the report?", line: "Read the June report.", locale: "en" },
  } };
  const owner = { userId: "reader", deviceId: null };
  expect(scope("thread", row, owner)).toMatchObject({
    text: "Allow Helper to read the report?\nRead the June report.",
    card: row.card,
  });
  const other = scope("thread", { ...row, text: "Private command text" }, { userId: "colleague", deviceId: null });
  expect(other).toMatchObject({ state: "waiting-on-owner" });
  expect(other).not.toHaveProperty("card");
  expect(other).not.toHaveProperty("text");

  expect(scope("thread", { ...row, card: { ...row.card, answered: "allow", alwaysAllowed: "read_report" } }, owner).text)
    .toBe("Always allowed\nRead the June report.");
  expect(scope("thread", {
    ...row,
    card: { ...row.card, answered: "allow", customRuleSaved: { id: "report-rule", when: "reading this report" } },
  }, owner).text).toBe("Always allowed\nRead the June report.");
});
