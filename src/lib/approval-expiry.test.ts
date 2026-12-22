import { describe, expect, it } from "vitest";
import { approvalTimeLeft } from "./approval-expiry";

const DAY = 86_400;

describe("approvalTimeLeft", () => {
  it("counts to the second only under an hour", () => {
    expect(approvalTimeLeft(65, true, "en")).toBe("1:05");
    expect(approvalTimeLeft(3599, true, "en")).toBe("59:59");
  });

  it("says a longer delay in words, in the app's language", () => {
    expect(approvalTimeLeft(3600, true, "en")).toBe("1 hour");
    expect(approvalTimeLeft(5 * 3600 + 120, true, "en")).toBe("5 hours");
    expect(approvalTimeLeft(167 * 3600 + 52 * 60 + 49, true, "en")).toBe("7 days");
    expect(approvalTimeLeft(7 * DAY - 1, true, "fr")).toMatch(/^7\sjours$/);
    expect(approvalTimeLeft(47 * 3600, true, "en")).toBe("47 hours");
    expect(approvalTimeLeft(2 * DAY, true, "en")).toBe("2 days");
    // a request made for two days, read a moment later
    expect(approvalTimeLeft(2 * DAY - 30, true, "en")).toBe("2 days");
  });

  it("never says more than an hour over what is left, in days", () => {
    expect(approvalTimeLeft(2 * DAY + 20 * 3600, true, "en")).toBe("2 days");
  });

  it("keeps the clock where the layout does not ask for words", () => {
    expect(approvalTimeLeft(167 * 3600 + 52 * 60 + 49, false, "en")).toBe("167:52:49");
    expect(approvalTimeLeft(65, false, "en")).toBe("1:05");
  });
});
