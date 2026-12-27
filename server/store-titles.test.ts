import { describe, expect, it } from "vitest";
import { threadTitleFrom, titleFromMessage, UNTITLED_TASK } from "./store-titles.ts";


describe("titleFromMessage", () => {
  it("names a message that starts with pasted text by the pasted text, not its wrapper", () => {
    expect(titleFromMessage('<pasted-text index="1">\n\n  Stack trace from the build\nline two\n</pasted-text>')).toBe("Stack trace from the build");
    expect(titleFromMessage('<pasted-text index="1">\n</pasted-text>\n\n<pasted-text index="2">\nSecond paste\n</pasted-text>')).toBe("Second paste");
    expect(titleFromMessage('<pasted-text index="1">\n\n</pasted-text>')).toBe(UNTITLED_TASK);
    expect(titleFromMessage('<pasted-text index="1">\n\n</pasted-text>\n\n<attached-file path="/tmp/a.txt" name="a.txt" />')).toBe(UNTITLED_TASK);
  });

  it("keeps typed text first, and a typed wrapper with no pasted block stays as typed", () => {
    expect(titleFromMessage('Fix this\n\n<pasted-text index="1">\nerror\n</pasted-text>')).toBe("Fix this");
    expect(titleFromMessage('<pasted-text index="1">\nnot closed')).toBe('<pasted-text index="1">');
  });
});

it("names a topic from readable document labels before cutting it", () => {
  expect(titleFromMessage("Voir **[Plan.pdf](/api/threads/earlier-topic/files/document)** demain")).toBe("Voir Plan.pdf demain");
});

it("preserves numbered titles and unrelated API paths", () => {
  expect(threadTitleFrom("1. Audit /api/orders")).toBe("1. Audit /api/orders");
  expect(titleFromMessage("Review /api/orders")).toBe("Review /api/orders");
});
