import { describe, expect, it } from "vitest";
import { providerCallOptions } from "./provider-options";

describe("providerCallOptions", () => {
  it("hides speed and language for system and Chatterbox", () => {
    expect(providerCallOptions("system")).toEqual({ speeds: null, languages: null });
    expect(providerCallOptions("chatterbox")).toEqual({ speeds: null, languages: null });
  });

  it("keeps speeds for ElevenLabs and Fish, Auto-detect only for language", () => {
    const eleven = providerCallOptions("elevenlabs");
    expect(eleven.speeds?.length).toBeGreaterThan(0);
    expect(eleven.languages?.map((l) => l.code)).toEqual(["auto"]);
  });

  it("announces the full speed and language lists for xAI and OpenAI", () => {
    const xai = providerCallOptions("xai");
    expect(xai.speeds).toContain(1.25);
    expect(xai.languages?.some((l) => l.code === "fr")).toBe(true);
    expect(providerCallOptions("openai").speeds).toEqual(xai.speeds);
  });
});
