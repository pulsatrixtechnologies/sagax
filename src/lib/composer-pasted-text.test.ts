// Unit tests for src/lib/composer-pasted-text.ts (#6173, the pasted-text family).
// The expectations come from each function's own comment: appendPastedText
// moves a pasted attachment into the draft without running the text back
// through the paste threshold, and pastedTextNeedsFile keeps a paste too big
// for one send's body as a file the way a picked file is kept.
import { describe, expect, it } from "vitest";
import { INLINE_DROP_LIMIT, appendPastedText, pastedTextNeedsFile } from "./composer-pasted-text.ts";

describe("appendPastedText", () => {
  it("takes an empty draft as-is, with no separator to add", () => {
    expect(appendPastedText("", "x")).toBe("x");
  });

  it("separates a draft that does not end in a newline by a blank line", () => {
    expect(appendPastedText("abc", "x")).toBe("abc\n\nx");
  });

  it("adds no blank line when the draft already ends in a newline", () => {
    expect(appendPastedText("abc\n", "x")).toBe("abc\nx");
  });

  it("keeps a draft that already ends in a blank line as it is", () => {
    expect(appendPastedText("abc\n\n", "x")).toBe("abc\n\nx");
  });
});

describe("pastedTextNeedsFile", () => {
  it("leaves a short paste inside the words", () => {
    expect(pastedTextNeedsFile("court")).toBe(false);
  });

  it("keeps a paste past the inline drop limit as a file", () => {
    expect(pastedTextNeedsFile("a".repeat(INLINE_DROP_LIMIT + 1))).toBe(true);
  });
});