import { describe, expect, it } from "vitest";

import { botSpeech } from "../../shared/voice-mode.ts";
import { callerBotSpeech, sharedBotSpeech } from "./shared-bot-speech.ts";

describe("sharedBotSpeech", () => {
  const bot = { id: "bot_a", voiceLanguage: "en" as const };

  it("reports the provider Auto resolves to, including a computer, and keeps an explicit choice", async () => {
    const auto = { voice: "ara", language: "fr", voices: { openai: "cedar", computer: "warm" } };
    // without a resolved provider, Auto is reported as xAI
    expect(botSpeech(auto, bot.id, bot.voiceLanguage)).toMatchObject({ provider: "xai", voice: "ara" });
    expect(await sharedBotSpeech(auto, bot, async () => "openai")).toMatchObject({ provider: "openai", voice: "cedar", xaiVoice: "ara" });
    expect(await sharedBotSpeech(auto, bot, async () => "computer")).toMatchObject({ provider: "computer", voice: "warm" });
    // a failure to resolve leaves today's fallback
    expect(await sharedBotSpeech(auto, bot, async () => { throw new Error("down"); })).toMatchObject({ provider: "xai", voice: "ara" });
    // an explicit xAI choice is not replaced by the resolved provider
    expect(await sharedBotSpeech({ tts: "xai", voice: "rex" }, bot, async () => "openai")).toMatchObject({ provider: "xai", voice: "rex" });
  });
});

describe("callerBotSpeech (#9673)", () => {
  const preferences: Record<string, unknown> = { pr_ada: { voice: "rex" }, pr_owner: { voice: "eve" } };
  const deps = {
    voiceModeDeps: { organization: true, legacyChoice: () => ({ provider: "xai" as const }), preference: (speaker: { principalId: string }) => preferences[speaker.principalId] },
    voiceModeRoutes: { autoSpeakingProvider: async () => "xai" as const },
    voiceSpeakerOf: (principalId: string) => ({ principalId }),
    effectiveBotOwner: () => "pr_owner",
  } as unknown as Parameters<typeof callerBotSpeech>[0];

  it("reports the owner's default for a shared bot, and the voice set on it over that", async () => {
    expect(await callerBotSpeech(deps, "pr_ada", { id: "bot_a" })).toMatchObject({ voice: "eve", xaiVoice: "eve" });
    expect(await callerBotSpeech(deps, "pr_ada", { id: "bot_a", voice: "sal" })).toMatchObject({ voice: "sal", xaiVoice: "sal" });
  });
});
