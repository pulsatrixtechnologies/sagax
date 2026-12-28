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

it("reads a pasted web link as its words (#11262)", () => {
  expect(titleFromMessage("see the [docs](https://example.com/guide) today")).toBe("see the docs today");
  expect(titleFromMessage("read [items\\[0\\]](<https://example.com/a_(b)>) now")).toBe("read items[0] now");
  expect(titleFromMessage('read [Foo](https://example.com/a_(b)?q=1#x "Official"), then [Bar](http://example.com)')).toBe("read Foo, then Bar");
  // the words are kept whole, not cut in the middle of the address
  expect(titleFromMessage("review the [roadmap](https://example.com/roadmap/2026/quarter/four) with Ada")).toBe("review the roadmap with Ada");
  // a masked address never brings the Markdown back
  expect(titleFromMessage(`open [console](https://example.com/?api_key=sk-ant-api03-${"a".repeat(40)}) now`)).toBe("open console now");
  expect(threadTitleFrom("Audit [docs](https://example.com/guide)")).toBe("Audit docs");
});

it("keeps quoted code, image markup and unfinished links as typed", () => {
  for (const typed of ["fix `[a](https://e.test)`", "![alt](https://e.test/a.png)", "[a](https://e.test", "[a](mailto:a@e.test)", "items[0] (https://e.test)"]) {
    expect(titleFromMessage(typed)).toBe(typed);
  }
});
