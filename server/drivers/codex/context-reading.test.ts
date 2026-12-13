import { describe, expect, it } from "vitest";

import { codexContextReading } from "./context-reading.ts";

describe("codexContextReading", () => {
  it.each([
    { last: { inputTokens: 200, cachedInputTokens: 120, outputTokens: 60, reasoningOutputTokens: 55, totalTokens: 260 }, expected: 260 },
    { last: { inputTokens: 200, cachedInputTokens: 120, outputTokens: 60, reasoningOutputTokens: 55 }, expected: 260 },
    { last: { inputTokens: 200, outputTokens: 60, totalTokens: -1 }, expected: 260 },
    { last: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0, totalTokens: 400 }, expected: 400 },
    { last: { inputTokens: 200, outputTokens: "60", totalTokens: null }, expected: undefined },
    { last: { inputTokens: 200 }, expected: undefined },
    { last: null, expected: undefined },
  ])("reads the last call's place in the window ($expected)", ({ last, expected }) => {
    const reading = codexContextReading(last);
    if (expected === undefined) expect(reading).toEqual({});
    else expect(reading).toEqual({ contextTokens: expected });
  });
});
