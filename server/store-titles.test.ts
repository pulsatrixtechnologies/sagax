import { describe, expect, it } from "vitest";
import { addHeldSecretScrubber, HELD_SECRET_MASK, openValueAt } from "../shared/redact.ts";
import { threadTitleFrom, titleFromLlm, titleFromMessage, UNTITLED_TASK } from "./store-titles.ts";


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

describe("a very long first line", () => {
  const fill = (unit: string) => unit.repeat(Math.ceil(200_000 / unit.length));

  // The bound is far above what a linear read takes, even on a busy machine.
  const timed = (read: () => unknown) => {
    const start = performance.now();
    read();
    return performance.now() - start;
  };

  it.each(["[", "\\[", "**[", "![", "[a](/api/threads/x/files/", "a-", "word "])("is named in bounded time (%s)", (unit) => {
    expect(timed(() => titleFromMessage(fill(unit)))).toBeLessThan(1_000);
    expect(timed(() => threadTitleFrom(fill(unit)))).toBeLessThan(1_000);
  }, 120_000);

  it.each(["[", "*", "`", "."])("reads a model's title reply in bounded time (%s)", (unit) => {
    expect(timed(() => titleFromLlm(`a${fill(unit)}b`))).toBeLessThan(1_000);
  }, 120_000);

  it("keeps the title its beginning gives", () => {
    const start = "Review the [notes] and **[Plan.pdf](/api/threads/earlier/files/document)** ";
    expect(titleFromMessage(start + fill("word "))).toBe("Review the [notes] and Plan.pdf word word word …");
    expect(titleFromMessage(`Decode ${fill("Ab1")}`)).toBe(`Decode ${"Ab1".repeat(14).slice(0, 40)}…`);
  });

  it("never shows part of a secret the bound cuts", () => {
    const link = (length: number) => `[Plan](/api/threads/x/files/${"a".repeat(length)})`;
    const key = `sk-ant-${"Q7".repeat(40)}`;
    for (let length = 3_900; length < 4_100; length++) {
      expect(titleFromMessage(`${link(length)} ${key} ${fill("word ")}`)).not.toContain("Q7");
      expect(titleFromMessage(`${link(length)}${key}${fill("b")}`)).not.toContain("Q7");
    }
    expect(titleFromMessage(`-----BEGIN PRIVATE KEY----- ${fill("Q7")} -----END PRIVATE KEY-----`)).not.toContain("Q7");
    const held = `violet ${"Q7 ".repeat(20)}harbor`;
    const forget = addHeldSecretScrubber((text) => text.replaceAll(held, HELD_SECRET_MASK), (text) => openValueAt(text, [held]));
    try {
      for (let length = 3_950; length < 4_100; length++) {
        expect(titleFromMessage(`${link(length)} ${held} ${fill("word ")}`)).not.toMatch(/violet|Q7/);
      }
    } finally {
      forget();
    }
  });
});

it("reads labels with brackets, escapes and unfinished links", () => {
  const address = "(/api/threads/x/files/y)";
  expect(threadTitleFrom(`[Draft] see [a [b]${address}`)).toBe("[Draft] see a [b");
  expect(threadTitleFrom(`[Plan \\[v2\\].pdf]${address}`)).toBe("Plan [v2].pdf");
  expect(threadTitleFrom(`[open **[Plan]${address}`)).toBe("open **[Plan");
  expect(threadTitleFrom("[Plan.pdf](/api/threads/x/fi…")).toBe("Plan.pdf");
  expect(titleFromLlm('## "Deploy *the* app".**')).toBe('"Deploy *the* app"');
});
