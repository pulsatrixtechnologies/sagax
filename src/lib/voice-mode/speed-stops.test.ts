import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { adjacentSpeedStop, nearestSpeedStop, speedStopAtPointer, speedStopShare } from "./speed-stops";
import { providerDefaultVoiceId, voiceCardStep, voiceTraitText } from "./voice-traits";

const STOPS = [0.75, 1, 1.25, 1.5, 1.75, 2];

describe("call speed stops", () => {
  it("snaps to the nearest announced stop, and a tie keeps the lower one", () => {
    expect(nearestSpeedStop(STOPS, 1.1)).toBe(1);
    expect(nearestSpeedStop(STOPS, 1.125)).toBe(1);
    expect(nearestSpeedStop(STOPS, 1.13)).toBe(1.25);
    expect(nearestSpeedStop(STOPS, 2.4)).toBe(2);
  });

  it("moves one stop with the arrows and stays on the ends", () => {
    expect(adjacentSpeedStop(STOPS, 1, 1)).toBe(1.25);
    expect(adjacentSpeedStop(STOPS, 1, -1)).toBe(0.75);
    expect(adjacentSpeedStop(STOPS, 1.1, 1)).toBe(1.25);
    expect(adjacentSpeedStop(STOPS, 1.1, -1)).toBe(1);
    expect(adjacentSpeedStop(STOPS, 2, 1)).toBe(2);
    expect(adjacentSpeedStop(STOPS, 0.75, -1)).toBe(0.75);
  });

  it("places a pointer on the stop under it", () => {
    const rect = { left: 0, width: 224 };
    expect(speedStopAtPointer(STOPS, 12, rect)).toBe(0.75);
    expect(speedStopAtPointer(STOPS, 212, rect)).toBe(2);
    expect(speedStopShare(STOPS, 1)).toBeCloseTo(0.2);
  });
});

describe("voice traits and the provider default", () => {
  it("uses the catalog for a known xAI or OpenAI voice, and the provider's words for ElevenLabs", () => {
    expect(voiceTraitText("xai", "ara")).toBe("Warm and clear");
    expect(voiceTraitText(undefined, "eve")).toBe("Bright and lively");
    expect(voiceTraitText("openai", "marin")).toBe("Clear and warm");
    expect(voiceTraitText("elevenlabs", "ara")).toBeUndefined();
    expect(voiceTraitText("xai", "custom")).toBeUndefined();
    const french = JSON.parse(readFileSync(new URL("../../locales/fr.json", import.meta.url), "utf8")) as Record<string, string>;
    expect(french["voiceTrait.xai.ara"]).toBe("Chaleureuse et claire");
    expect(french["voiceTrait.openai.marin"]).toBe("Claire et chaleureuse");
  });

  it("names the provider's default voice, and the first ElevenLabs voice when none is flagged", () => {
    const voices = [{ id: "eve" }, { id: "ara" }];
    expect(providerDefaultVoiceId("xai", voices)).toBe("ara");
    expect(providerDefaultVoiceId("auto", voices)).toBe("ara");
    expect(providerDefaultVoiceId("openai", [{ id: "cedar" }, { id: "marin" }])).toBe("marin");
    expect(providerDefaultVoiceId("elevenlabs", [{ id: "rachel" }, { id: "adam" }])).toBe("rachel");
    expect(providerDefaultVoiceId("openai", [{ id: "cedar", isDefault: true }, { id: "marin" }])).toBe("cedar");
    // A local speech server that publishes no voice leaves the empty id as
    // the server's default; a server that names its default marks that one.
    expect(providerDefaultVoiceId("chatterbox", [])).toBe("");
    expect(providerDefaultVoiceId("server:model.local", [{ id: "" }])).toBe("");
    expect(providerDefaultVoiceId("chatterbox", [{ id: "", isDefault: true }])).toBe("");
    expect(providerDefaultVoiceId("server:model.local", [{ id: "willow", isDefault: true }, { id: "" }])).toBe("willow");
    expect(providerDefaultVoiceId("server:model.local", [{ id: "", isDefault: true }, { id: "willow" }])).toBe("");
    // A provider with no built-in default marks nothing.
    expect(providerDefaultVoiceId("fish", [{ id: "abc123" }])).toBeUndefined();
    // No provider stored yet starts on xAI: its default is marked when listed.
    expect(providerDefaultVoiceId(undefined, voices)).toBe("ara");
    expect(providerDefaultVoiceId("auto", [{ id: "marin" }, { id: "cedar" }])).toBe("ara");
  });

  it("steps the two-column voice grid by one card or one row", () => {
    const ids = ["altair", "ara", "atlas"];
    expect(voiceCardStep(ids, "ara", "ArrowRight")).toBe("atlas");
    expect(voiceCardStep(ids, "ara", "ArrowLeft")).toBe("altair");
    expect(voiceCardStep(ids, "altair", "ArrowDown")).toBe("atlas");
    expect(voiceCardStep(ids, "altair", "ArrowLeft")).toBe("altair");
  });
});
