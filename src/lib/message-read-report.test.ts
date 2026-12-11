import { describe, expect, it, vi } from "vitest";
import { readShortSummary, reportMessageBug } from "./message-read-report";

const sentence = "Nova checked the north counter. The oat flour is low and the honey is fine. ";
const longText = sentence.repeat(16);
const readable = [{ id: "m-nova", text: longText }];

describe("readShortSummary and reportMessageBug", () => {
  it("speaks and reports one readable message by its id", () => {
    const speak = vi.fn();
    const open = vi.fn();
    expect(readShortSummary({ messageId: "m-nova", readable, speak })).toBe("spoken");
    expect(speak).toHaveBeenCalledWith(expect.any(String), "m-nova:summary");
    expect(reportMessageBug({ messageId: "m-nova", readable, open })).toBe("reported");
    expect(open).toHaveBeenCalledWith(longText);
  });

  it("refuses another person's message", () => {
    const speak = vi.fn();
    const open = vi.fn();
    expect(readShortSummary({ messageId: "m-other", readable, speak })).toBe("refused");
    expect(reportMessageBug({ messageId: "m-other", readable, open })).toBe("refused");
    expect(speak).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it("skips a readable message that is too short to summarise, and an empty report", () => {
    const speak = vi.fn();
    const open = vi.fn();
    const short = [{ id: "m-nova", text: "Nova checked the oven." }];
    expect(readShortSummary({ messageId: "m-nova", readable: short, speak })).toBe("skipped");
    expect(reportMessageBug({ messageId: "m-nova", readable: [{ id: "m-nova", text: "   " }], open })).toBe("skipped");
    expect(speak).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });
});
