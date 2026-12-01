import { describe, expect, it } from "vitest";

import {
  CLAUDE_NO_RESPONSE,
  COMPACT_CONTINUE_PROMPT,
  MAX_COMPACT_CONTINUATIONS,
  compactContinuationExhausted,
  compactContinueStoppedMessage,
  isClaudeNoResponseText,
  needsCompactContinuation,
} from "./compact-continue.ts";

describe("compact-continue (#5910)", () => {
  it("treats the CLI sentence and empty as no response", () => {
    expect(isClaudeNoResponseText(CLAUDE_NO_RESPONSE)).toBe(true);
    expect(isClaudeNoResponseText(`  ${CLAUDE_NO_RESPONSE}  `)).toBe(true);
    expect(isClaudeNoResponseText("")).toBe(true);
    expect(isClaudeNoResponseText("   ")).toBe(true);
    expect(isClaudeNoResponseText("Here is the answer.")).toBe(false);
    expect(isClaudeNoResponseText(`${CLAUDE_NO_RESPONSE} more`)).toBe(false);
  });

  it("bounds post-compaction continuations at two", () => {
    expect(needsCompactContinuation({ sawCompaction: true, compactContinuations: 0 })).toBe(true);
    expect(needsCompactContinuation({ sawCompaction: true, compactContinuations: 1 })).toBe(true);
    expect(needsCompactContinuation({ sawCompaction: true, compactContinuations: 2 })).toBe(false);
    expect(needsCompactContinuation({ sawCompaction: true, answeredAfterCompact: true })).toBe(false);
    expect(needsCompactContinuation({ sawCompaction: false })).toBe(false);
    expect(compactContinuationExhausted({ sawCompaction: true, compactContinuations: 2 })).toBe(true);
    expect(compactContinuationExhausted({ sawCompaction: true, compactContinuations: 1 })).toBe(false);
    expect(MAX_COMPACT_CONTINUATIONS).toBe(2);
  });

  it("words the stopped line with Retry and never the raw CLI sentence", () => {
    expect(compactContinueStoppedMessage("Claude")).toMatch(/condensed/);
    expect(compactContinueStoppedMessage("Claude")).toMatch(/Retry/);
    expect(compactContinueStoppedMessage("Claude")).not.toContain(CLAUDE_NO_RESPONSE);
    expect(COMPACT_CONTINUE_PROMPT).toMatch(/condensed/);
    expect(COMPACT_CONTINUE_PROMPT).toMatch(/Continue the work/);
  });
});
