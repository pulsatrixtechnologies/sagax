import { describe, expect, it, vi } from "vitest";
import { readShortSummary, reportMessageBug } from "./message-read-report";

const sentence = "Nova checked the north counter. The oat flour is low and the honey is fine. ";
const longText = sentence.repeat(16);
const nova = { id: "m-nova", text: longText };

describe("readShortSummary and reportMessageBug", () => {
  it("speaks and reports the message the menu was opened on", () => {
    const speak = vi.fn();
    const open = vi.fn();
    expect(readShortSummary({ clicked: nova, menu: nova, speak })).toBe("spoken");
    expect(speak).toHaveBeenCalledWith(expect.any(String), "m-nova:summary");
    expect(reportMessageBug({ clicked: nova, menu: nova, open })).toBe("reported");
    expect(open).toHaveBeenCalledWith(longText);
  });

  it("refuses a clicked message that is not the menu's message", () => {
    const speak = vi.fn();
    const open = vi.fn();
    expect(readShortSummary({ clicked: { id: "m-other", text: longText }, menu: nova, speak })).toBe("refused");
    expect(reportMessageBug({ clicked: { id: "m-other", text: longText }, menu: nova, open })).toBe("refused");
    expect(speak).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it("skips a message that is too short to summarise, and an empty report", () => {
    const speak = vi.fn();
    const open = vi.fn();
    const short = { id: "m-nova", text: "Nova checked the oven." };
    const blank = { id: "m-nova", text: "   " };
    expect(readShortSummary({ clicked: short, menu: short, speak })).toBe("skipped");
    expect(reportMessageBug({ clicked: blank, menu: blank, open })).toBe("skipped");
    expect(speak).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });
});
