import { describe, expect, it } from "vitest";

import { voiceQueuePrompt } from "./voice-turn.ts";

describe("voiceQueuePrompt", () => {
  it("answers the newest line and keeps the earlier ones as context", () => {
    expect(voiceQueuePrompt(["only"])).toBe("only");
    const prompt = voiceQueuePrompt(["first  one", "second"]);
    expect(prompt).toContain('- "first one"');
    expect(prompt.endsWith("\n\nsecond")).toBe(true);
  });
});
