// #5954: a chat send is one JSON body, and the send route reads it whole.
// These numbers are what both sides weigh a message against, so the app never
// offers a message the route has already decided it cannot take.
import { describe, expect, it } from "vitest";

import {
  INLINE_TEXT_MAX_BYTES,
  SEND_BODY_MAX_BYTES,
  inlineTextFits,
  jsonTextBytes,
  utf8Bytes,
} from "./send-body-limit.ts";

/** A pasted log as reported: 35,000 lines of ordinary log noise. */
const pastedLog = "2026-12-02 07:14:22 INFO worker-3 handled a request in 12ms\n".repeat(35_000);

describe("what one send can carry", () => {
  it("keeps the inline share inside the body ceiling it is a share of", () => {
    expect(INLINE_TEXT_MAX_BYTES).toBeLessThan(SEND_BODY_MAX_BYTES);
    // JSON escaping at worst doubles a wall of short lines; the rest of the
    // body (the words typed with it, the page context) keeps the difference.
    expect(INLINE_TEXT_MAX_BYTES * 2).toBeLessThanOrEqual(SEND_BODY_MAX_BYTES);
  });

  it("refuses a 35,000-line paste instead of letting the send fail", () => {
    expect(utf8Bytes(pastedLog)).toBeGreaterThan(SEND_BODY_MAX_BYTES);
    expect(inlineTextFits(pastedLog)).toBe(false);
  });

  it("accepts a wall of text the route can take, in lines and in characters", () => {
    const log = "2026-12-02 07:14:22 INFO worker-3 handled a request in 12ms\n".repeat(7_000);
    expect(inlineTextFits(log)).toBe(true);
    // the two quotes JSON wraps the string in are part of what the text costs
    expect(inlineTextFits("x".repeat(INLINE_TEXT_MAX_BYTES - 2))).toBe(true);
    expect(inlineTextFits("x".repeat(INLINE_TEXT_MAX_BYTES - 1))).toBe(false);
  });

  it("counts what JSON escaping adds, not just the raw text", () => {
    // 480 KiB of newlines weighs 960 KB escaped: too much for one send, even
    // though the text itself sits under the ceiling.
    const newlines = "\n".repeat(INLINE_TEXT_MAX_BYTES - 40 * 1024);
    expect(utf8Bytes(newlines)).toBeLessThan(INLINE_TEXT_MAX_BYTES);
    expect(jsonTextBytes(newlines)).toBeGreaterThan(INLINE_TEXT_MAX_BYTES);
    expect(inlineTextFits(newlines)).toBe(false);
  });

  it("weighs bytes, not UTF-16 units", () => {
    const accented = "é".repeat(100);
    const cjk = "世".repeat(100);
    expect(accented.length).toBe(100);
    expect(utf8Bytes(accented)).toBe(200);
    expect(utf8Bytes(cjk)).toBe(300);
  });
});
