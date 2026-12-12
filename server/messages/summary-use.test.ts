import { describe, expect, it } from "vitest";

import { SUMMARY_CANNOT_WRITE, SUMMARY_OFF_LIST, SUMMARY_UNASSIGNED, summaryChoiceRefusal } from "./summary-use.ts";

describe("summary model refusal", () => {
  const choice = { instanceId: "desk", model: "nimbus-local" };

  it("refuses a model off the provider list, an unassigned model, and a writer that cannot run", () => {
    expect(summaryChoiceRefusal({ choice, offered: [], assigned: true })).toBe(SUMMARY_OFF_LIST);
    expect(summaryChoiceRefusal({
      choice, offered: [choice], assigned: false,
    })).toBe(SUMMARY_UNASSIGNED);
    expect(summaryChoiceRefusal({
      choice, offered: [choice], assigned: true, policyRefusal: "the organisation does not allow this engine",
    })).toBe("the organisation does not allow this engine");
    expect(summaryChoiceRefusal({
      choice, offered: [choice], assigned: true, writer: null,
    })).toBe(SUMMARY_CANNOT_WRITE);
    expect(summaryChoiceRefusal({
      choice, offered: [choice], assigned: true, writer: { enabled: true, canWrite: false },
    })).toBe(SUMMARY_CANNOT_WRITE);
    expect(summaryChoiceRefusal({ choice, offered: [choice], assigned: true })).toBeNull();
  });
});
