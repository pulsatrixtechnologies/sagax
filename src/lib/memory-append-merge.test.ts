import { describe, expect, it } from "vitest";

import { appendRetryMerge } from "./memory-append-merge";

describe("appendRetryMerge", () => {
  it("merges the appended tail into the typed text on the latest hash", () => {
    const merge = appendRetryMerge("a\n", "b\n", "a\nappended\n", "h2");
    expect(merge).toEqual({ text: "b\nappended\n", hash: "h2" });
  });

  it("adds the missing line break when the opened file ended on one", () => {
    const merge = appendRetryMerge("a\n", "b", "a\nappended\n", "h2");
    expect(merge?.text).toBe("b\nappended\n");
  });

  it("refuses when an earlier line changed", () => {
    expect(appendRetryMerge("a\n", "b\n", "changed\n", "h2")).toBeNull();
  });

  it("refuses when nothing was appended", () => {
    expect(appendRetryMerge("a\n", "b\n", "a\n", "h2")).toBeNull();
  });
});
