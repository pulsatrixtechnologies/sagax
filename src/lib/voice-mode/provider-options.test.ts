import { describe, expect, it } from "vitest";

import { loadLocale } from "@/lib/i18n";
import { providerCallOptions, shownVoiceName, voiceOptionLabel } from "./provider-options";

describe("providerCallOptions", () => {
  it("hides speed for system and Chatterbox, keeps the full language list", () => {
    expect(providerCallOptions("system").speeds).toBeNull();
    expect(providerCallOptions("chatterbox").speeds).toBeNull();
    expect(providerCallOptions("system").languages?.some((l) => l.code === "fr")).toBe(true);
    expect(providerCallOptions("chatterbox").languages?.some((l) => l.code === "fr")).toBe(true);
  });

  it("announces ElevenLabs speeds 0.7–1.2 and the full language list for ElevenLabs and Fish", () => {
    const eleven = providerCallOptions("elevenlabs");
    expect(eleven.speeds).toEqual([0.7, 1, 1.2]);
    expect(eleven.languages?.some((l) => l.code === "fr")).toBe(true);
    expect(eleven.languages?.some((l) => l.code === "auto")).toBe(true);
    const fish = providerCallOptions("fish");
    expect(fish.speeds?.length).toBeGreaterThan(0);
    expect(fish.languages?.some((l) => l.code === "fr")).toBe(true);
  });

  it("announces the full speed and language lists for xAI and OpenAI", () => {
    const xai = providerCallOptions("xai");
    expect(xai.speeds).toContain(1.25);
    // Six stops from 0.75x to 2x (#7288): the same list every hosted provider announces.
    expect(xai.speeds).toEqual([0.75, 1, 1.25, 1.5, 1.75, 2]);
    expect(xai.languages?.some((l) => l.code === "fr")).toBe(true);
    expect(providerCallOptions("openai").speeds).toEqual(xai.speeds);
  });
});

describe("voiceOptionLabel", () => {
  it("shows a model-server name with a capital and leaves a provider label", async () => {
    await loadLocale("en");
    expect(voiceOptionLabel({ id: "willow", label: "willow", isDefault: true }, "computer")).toBe("Willow (default)");
    expect(voiceOptionLabel({ id: "harbor", label: "harbor" }, "server:nimbus")).toBe("Harbor");
    expect(voiceOptionLabel({ id: "sage", label: "Sage" }, "computer")).toBe("Sage");
    expect(voiceOptionLabel({ id: "reader:fr", label: "reader:fr" }, "chatterbox")).toBe("Reader:fr");
    expect(shownVoiceName("ara", { provider: "xai" })).toBe("ara");
    expect(voiceOptionLabel({ id: "harbor", label: "harbor", own: true }, "elevenlabs")).toBe("harbor");
    expect(voiceOptionLabel({ id: "ada", label: "Ada", isDefault: true })).toBe("Ada (default)");
  });

  it("uses the French default suffix around the same name", async () => {
    await loadLocale("fr-CA");
    expect(voiceOptionLabel({ id: "willow", label: "willow", isDefault: true }, "computer")).toBe("Willow (par défaut)");
  });
});
