// A trailing newline is not an extra line. memoryCapacity must use the same
// count as loadMemory (memoryLineCount), or a file of exactly the line budget
// reads as one line over and warns that a line is not loaded.
import { describe, expect, it } from "vitest";

import { MEMORY_MAX_LINES } from "../workspace/workspace.ts";
import { memoryLineCount } from "./memory-entries.ts";
import { memoryCapacity } from "./memory-store.ts";

function linesEndingWithNewline(count: number): string {
  return Array.from({ length: count }, (_, index) => `note ${index + 1}`).join("\n") + "\n";
}

describe("memoryCapacity line count", () => {
  it("counts a file that ends in a newline the way memoryLineCount does", () => {
    const exact = linesEndingWithNewline(MEMORY_MAX_LINES);
    const atBudget = memoryCapacity(exact);
    expect(memoryLineCount(exact)).toBe(MEMORY_MAX_LINES);
    expect(atBudget.lines).toBe(MEMORY_MAX_LINES);
    expect(atBudget.loadedLines).toBe(MEMORY_MAX_LINES);
    expect(atBudget.truncated).toBe(false);

    const under = linesEndingWithNewline(MEMORY_MAX_LINES - 1);
    const almost = memoryCapacity(under);
    expect(almost.lines).toBe(MEMORY_MAX_LINES - 1);
    expect(almost.truncated).toBe(false);

    const over = linesEndingWithNewline(MEMORY_MAX_LINES + 60);
    const cut = memoryCapacity(over);
    expect(cut.lines).toBe(MEMORY_MAX_LINES + 60);
    expect(cut.loadedLines).toBe(MEMORY_MAX_LINES);
    expect(cut.truncated).toBe(true);
    expect(cut.lines - cut.loadedLines).toBe(60);
  });
});
