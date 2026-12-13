import { expect, it, vi } from "vitest";
import { normalizeMathDelimiters } from "./ChatMarkdown";

it("protects many code spans and links without slicing the whole prefix per span", () => {
  const text = ("A long report " + "detail ".repeat(16) + "`code` [docs](https://example.test/doc) cost $5.\n\n").repeat(512);
  const slice = String.prototype.slice;
  let longPrefixes = 0;
  const spy = vi.spyOn(String.prototype, "slice").mockImplementation(function (this: string, start, end) {
    if (start === 0 && end !== undefined && end > text.length / 2) longPrefixes++;
    return slice.call(this, start, end);
  });
  let result: string;
  try {
    result = normalizeMathDelimiters(text, new Map());
  } finally {
    spy.mockRestore();
  }
  expect(result).toBe(text.replaceAll("$5", "\\$5"));
  expect(longPrefixes).toBeLessThan(10);
});
