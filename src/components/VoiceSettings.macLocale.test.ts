// #10557: the paired Mac's own voices say their language in the bot's picker.
import { describe, expect, it } from "vitest";

const { macVoiceLabel } = await import("./VoiceSettings");

describe("the paired Mac's voice names", () => {
  it("adds the language when the Mac says it", () => {
    expect(macVoiceLabel({ label: "Samantha", locale: "en-US" })).toBe("Samantha (en-US)");
    expect(macVoiceLabel({ label: "Alex" })).toBe("Alex");
  });
});
