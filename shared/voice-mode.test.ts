// botSpeech (shared/voice-mode.ts): how a bot speaks to a person, the one
// helper the console's bot page and get_agent (#4236) answer `speech` with.
import { describe, expect, it } from "vitest";

import { decodeProviderVoices, effectiveVoiceChoice, encodeProviderVoices, providerOrder, voiceRoleAvailable } from "./voice-providers.ts";
import { BOT_SPEECH_PERSONA_MAX, botSpeech, cleanVoiceModeSettings, stripDictationFillers } from "./voice-mode.ts";

describe("botSpeech", () => {
  const preference = { voice: "ara", speed: 1.2, language: "en", bots: { bot_a: { tts: "xai", voices: { xai: "rex" } } } };

  it("answers the bot's effective voice for that person, as before", () => {
    expect(botSpeech(preference, "bot_a")).toMatchObject({ xaiVoice: "rex", provider: "xai", voice: "rex", language: "en" });
    expect(botSpeech(preference, "bot_a", "fr").language).toBe("fr");
  });

  it("#4236: the bot's own voice speed wins, else the person's, left out at 1", () => {
    expect(botSpeech(preference, "bot_a", undefined, { voiceSpeed: 0.8 }).speed).toBe(0.8);
    expect(botSpeech(preference, "bot_a", undefined, {}).speed).toBe(1.2);
    expect(botSpeech(preference, "bot_a", undefined, { voiceSpeed: 9 }).speed).toBe(1.2);
    expect(botSpeech({ ...preference, speed: 1 }, "bot_a", undefined, {})).not.toHaveProperty("speed");
  });

  it("#4236: the bot's persona and instructions text, line breaks kept, at most 4000 characters, left out when empty", () => {
    expect(botSpeech(preference, "bot_a", undefined, { persona: "  You are calm.\nAnswer in one sentence.\n" }).persona).toBe("You are calm.\nAnswer in one sentence.");
    expect(botSpeech(preference, "bot_a", undefined, { persona: "x".repeat(BOT_SPEECH_PERSONA_MAX + 50) }).persona).toHaveLength(BOT_SPEECH_PERSONA_MAX);
    expect(botSpeech(preference, "bot_a", undefined, { persona: "   " })).not.toHaveProperty("persona");
    expect(botSpeech(preference, "bot_a")).not.toHaveProperty("persona");
  });

  it("#4231: under Auto, the provider the server resolves for the owner and its voice; xAI only when that is it", () => {
    const auto = { voice: "ara", speed: 1, language: "fr", voices: { openai: "cedar" } };
    expect(botSpeech(auto, "bot_a", undefined, undefined, "openai")).toEqual({ xaiVoice: "ara", provider: "openai", voice: "cedar", language: "fr" });
    expect(botSpeech(auto, "bot_a", undefined, undefined, "xai")).toMatchObject({ provider: "xai", voice: "ara" });
    expect(botSpeech(auto, "bot_a")).toMatchObject({ provider: "xai", voice: "ara" });
    // a provider picked on the bot is never replaced by the owner's Auto
    expect(botSpeech(preference, "bot_a", undefined, undefined, "openai")).toMatchObject({ provider: "xai", voice: "rex" });
  });

  it("#4231: a persona cut at 4000 characters never keeps half a character pair", () => {
    expect(botSpeech(preference, "bot_a", undefined, { persona: `${"x".repeat(BOT_SPEECH_PERSONA_MAX - 1)}\u{1F600}tail` }).persona).toBe("x".repeat(BOT_SPEECH_PERSONA_MAX - 1));
  });
});

describe("catalog speech preferences", () => {
  it("keeps server and voice identifiers with delimiters, per person and per bot", () => {
    const server = "server:studio:west";
    const voices = { [server]: "reader:one, FR%20", system: "Voice (fr)", xai: "ara" };
    const preference = cleanVoiceModeSettings({ tts: server, stt: "computer", voices, bots: { demo: { tts: "computer", stt: server, voices: { computer: "custom" } } } });
    expect(effectiveVoiceChoice(preference, "demo")).toMatchObject({ tts: "computer", stt: server, voices: { ...voices, computer: "custom" } });
    expect(effectiveVoiceChoice(preference)).toMatchObject({ tts: server, stt: "computer", voices });
    expect(decodeProviderVoices(encodeProviderVoices(voices))).toEqual(voices);
    const localDefaults = { computer: "", [server]: "", chatterbox: "sage:fr, Québec" };
    expect(decodeProviderVoices(encodeProviderVoices(localDefaults))).toEqual(localDefaults);
    expect(decodeProviderVoices("server:studio:west:warm")).toEqual({ [server]: "warm" });
    expect(decodeProviderVoices("xai:eve,system:Voice (fr),bad%:ignored")).toEqual({ xai: "eve", system: "Voice (fr)" });
  });

  it("only puts a catalog transport in the chain when selected and eligible", () => {
    const available = ["computer", "server:studio", "xai", "openai"];
    const defaults = ["xai", "openai"];
    expect(providerOrder("auto", available, defaults)).toEqual(defaults);
    expect(providerOrder("computer", available, defaults)).toEqual(["computer", ...defaults]);
    expect(providerOrder("server:gone", available, defaults)).toEqual(defaults);
    expect(voiceRoleAvailable(["computer"], "auto", false)).toBe(false);
    expect(voiceRoleAvailable(["computer"], "computer", false)).toBe(true);
  });
});

describe("a backup voice (D-20261215-007)", () => {
  it("keeps a backup for each role, per person and per bot, and drops one equal to the primary", () => {
    const preference = cleanVoiceModeSettings({
      tts: "xai", ttsBackup: "computer", sttBackup: "computer",
      bots: { demo: { tts: "computer", ttsBackup: "openai" }, same: { tts: "computer", ttsBackup: "computer" }, bad: { ttsBackup: "nowhere" } },
    });
    expect(preference).toMatchObject({ ttsBackup: "computer", sttBackup: "computer", bots: { demo: { tts: "computer", ttsBackup: "openai" } } });
    expect(preference.bots).not.toHaveProperty("bad");
    expect(effectiveVoiceChoice(preference)).toMatchObject({ tts: "xai", stt: "auto", ttsBackup: "computer", sttBackup: "computer" });
    expect(effectiveVoiceChoice(preference, "demo")).toMatchObject({ tts: "computer", ttsBackup: "openai", sttBackup: "computer" });
    expect(effectiveVoiceChoice(preference, "same")).not.toHaveProperty("ttsBackup");
    expect(cleanVoiceModeSettings({ ttsBackup: "auto", sttBackup: "elsewhere" })).not.toHaveProperty("ttsBackup");
  });

  it("puts the backup right after the primary, a computer included, and Auto's first provider stays first", () => {
    const available = ["computer", "xai", "openai"];
    const defaults = ["xai", "openai"];
    expect(providerOrder("xai", available, defaults, "computer")).toEqual(["xai", "computer", "openai"]);
    expect(providerOrder("auto", available, defaults, "computer")).toEqual(["xai", "computer", "openai"]);
    expect(providerOrder("computer", available, defaults, "openai")).toEqual(["computer", "openai", "xai"]);
    // a backup that does not serve now is left out, as a primary is
    expect(providerOrder("xai", ["xai", "openai"], defaults, "computer")).toEqual(["xai", "openai"]);
    // the computer alone, the primary's provider gone: the backup serves
    expect(providerOrder("xai", ["computer"], defaults, "computer")).toEqual(["computer"]);
  });
});

it.each([
  ["We are leaving; erm. uhm", false, "We are leaving."],
  ["I have 5, erm. uhm", true, "I have 5."],
  ["I have 5, erm. uhm 6", true, "I have 5, 6"],
] as const)("keeps a single closing mark after trailing sounds in %s", (text, open, expected) => {
  expect(stripDictationFillers([{ text, language: "en" }], open)).toBe(expected);
});
