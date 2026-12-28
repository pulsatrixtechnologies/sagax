import { describe, expect, it } from "vitest";

import { USER_PREFERENCE_KEYS } from "../../../shared/user-preferences";
import { DEFAULT_VOICE_MODE_SETTINGS, VOICE_MODE_STORAGE_KEY, cleanVoiceLocale, cleanVoiceModeSettings, heardLanguage, heardWords, stripFillers, sttLanguage, sttRequest, ttsLanguage } from "../../../shared/voice-mode";
import { encodeWav, toPcm16 } from "./audio";
import { voiceModeListenUrl } from "./api";
import { readVoiceModeSettings, speedLabel, writeVoiceModeSettings } from "./settings";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

describe("voice mode settings", () => {
  it("defaults to ara, 1x, Auto-detect", () => {
    expect(readVoiceModeSettings(memoryStorage())).toEqual({ voice: "ara", speed: 1, language: "auto" });
  });

  it("persists a change under the key that travels with the person", () => {
    const storage = memoryStorage();
    writeVoiceModeSettings({ voice: "ara" }, storage);
    writeVoiceModeSettings({ speed: 1.25, language: "fr" }, storage);
    expect(JSON.parse(storage.data.get(VOICE_MODE_STORAGE_KEY)!)).toEqual({ voice: "ara", speed: 1.25, language: "fr" });
    expect(readVoiceModeSettings(storage)).toEqual({ voice: "ara", speed: 1.25, language: "fr" });
    expect(USER_PREFERENCE_KEYS).toContain(VOICE_MODE_STORAGE_KEY);
  });

  it("reads a value the server synced into storage", () => {
    const storage = memoryStorage({ [VOICE_MODE_STORAGE_KEY]: JSON.stringify({ voice: "eve", speed: 0.75, language: "ar-EG" }) });
    expect(readVoiceModeSettings(storage)).toEqual({ voice: "eve", speed: 0.75, language: "ar-EG" });
  });

  it("drops what is broken or out of range", () => {
    expect(readVoiceModeSettings(memoryStorage({ [VOICE_MODE_STORAGE_KEY]: "{not json" }))).toEqual(DEFAULT_VOICE_MODE_SETTINGS);
    expect(cleanVoiceModeSettings({ voice: "../x", speed: 9, language: "klingon" })).toEqual(DEFAULT_VOICE_MODE_SETTINGS);
    const storage = memoryStorage();
    writeVoiceModeSettings({ speed: 3 }, storage);
    expect(readVoiceModeSettings(storage).speed).toBe(1);
  });

  it("maps languages to what xAI takes", () => {
    expect(ttsLanguage("fr")).toBe("fr");
    expect(ttsLanguage("fr-CA")).toBe("fr");
    expect(ttsLanguage("ca")).toBe("auto");
    expect(sttLanguage("pt-BR")).toBe("pt");
    expect(sttLanguage("zh")).toBeUndefined();
    expect(sttLanguage("auto")).toBeUndefined();
    expect(speedLabel(1)).toBe("1.0x");
    expect(speedLabel(1.25)).toBe("1.25x");
  });

  it("asks xAI for French and formatting when auto meets a French locale", () => {
    // auto on a fr-CA computer: the French waits and formatting apply
    expect(sttRequest("auto", "fr-CA")).toEqual({ language: "fr", format: true });
    expect(sttRequest("auto", "fr")).toEqual({ language: "fr", format: true });
    // auto elsewhere stays pure detection
    expect(sttRequest("auto", "en-US")).toEqual({ format: false });
    expect(sttRequest("auto")).toEqual({ format: false });
    // an explicit language: formatting where xAI formats it (en, fr)
    expect(sttRequest("fr")).toEqual({ language: "fr", format: true });
    expect(sttRequest("en", "fr-CA")).toEqual({ language: "en", format: true });
    expect(sttRequest("pt-BR")).toEqual({ language: "pt", format: false });
    // no STT language for it: detection, no formatting
    expect(sttRequest("zh", "fr-CA")).toEqual({ format: false });
  });

  it("sends the computer's locale beside auto only", () => {
    const auto = new URL(voiceModeListenUrl("b-1", "auto", "t-1", "https://app.test", "fr-CA"));
    expect(auto.protocol).toBe("wss:");
    expect(auto.searchParams.get("locale")).toBe("fr-CA");
    expect(new URL(voiceModeListenUrl("b-1", "en", "t-1", "https://app.test", "fr-CA")).searchParams.get("locale")).toBeNull();
    expect(new URL(voiceModeListenUrl("b-1", "auto", undefined, "https://app.test", "")).searchParams.get("locale")).toBeNull();
  });

  it("keeps only a well formed locale", () => {
    expect(cleanVoiceLocale("fr-CA")).toBe("fr-CA");
    expect(cleanVoiceLocale("en")).toBe("en");
    expect(cleanVoiceLocale("zh-Hant-TW")).toBe("zh-Hant-TW");
    expect(cleanVoiceLocale("fr-CA; drop table")).toBeUndefined();
    expect(cleanVoiceLocale("")).toBeUndefined();
    expect(cleanVoiceLocale(42)).toBeUndefined();
    expect(cleanVoiceLocale("x".repeat(40))).toBeUndefined();
  });

  it("removes fillers from the words a bot reads, never the words themselves", () => {
    expect(stripFillers("Euh, peux-tu regarder le billet euh de CONTOSO?")).toBe("Peux-tu regarder le billet de CONTOSO?");
    expect(stripFillers("um so the uh server is down", "en")).toBe("so the server is down");
    expect(stripFillers("Hum... ok, regarde", "fr")).toBe("Ok, regarde");
    expect(stripFillers("euh")).toBe("");
    // words that only look like fillers stay
    expect(stripFillers("Humain, humble, Uhaul")).toBe("Humain, humble, Uhaul");
    expect(stripFillers("Ben oui")).toBe("Ben oui");
    // a backchannel is not a filler: the call decides what to do with it
    expect(stripFillers("mm-hmm")).toBe("mm-hmm");
  });

  // #10569: a hesitation sound of one language is a word of another. Every
  // sentence here is ordinary speech, with the language known and not.
  it.each([
    ["de", "Er kommt um acht Uhr"],
    ["de", "Um acht Uhr ist er da, um zu helfen."],
    ["pt-BR", "Um casa e um carro"],
    ["pt-BR", "Quero um, não dois."],
    ["fr", "Coupe une plaque de 5 mm"],
    ["fr", "La largeur en mm, pas en cm, et 3 hm."],
    ["fr", "Le chiffre 5 mm, puis 12,5 mm."],
    ["en", "Take him to the ER now"],
    ["en", "The hum of the server, then hum along."],
    ["en", "A 5 um filter and a 5um one"],
    ["es", "El hombre usa un humidificador de 5 mm"],
    ["hi", "\u092e\u0948\u0902 5 mm \u0915\u093e \u092a\u0947\u091a \u0932\u093e\u092f\u093e"],
    ["ja", "ER\u306f5 mm\u3067\u3059"],
    ["uk", "\u0412\u0456\u043d \u043a\u0443\u043f\u0438\u0432 5 mm \u0434\u0440\u0456\u0442, \u0443\u043c \u0456 \u0445\u0443\u043c\u043e\u0440"],
    ["zh", "ER \u9700\u8981 5 mm \u7684\u87ba\u4e1d"],
    ["zh", "ER \u9700\u8981 5 mm \u7684\u87ba\u7d72"],
    ["nl", "Er is niemand"],
    ["ca", "Heu vist el cotxe?"],
    ["en", "heureux, umbrella, euhler, summer"],
  ])("keeps every real word (%s): %s", (language, sentence) => {
    expect(stripFillers(sentence, language.split("-")[0])).toBe(sentence);
    expect(stripFillers(sentence)).toBe(sentence);
    expect(heardWords({ removeFillers: false }, sentence, language)).toBe(sentence);
  });

  it.each([
    [undefined, "Tu viens, euh?", "Tu viens?"],
    [undefined, "Tu viens, euh ?", "Tu viens ?"],
    [undefined, "Fini. Euh, on continue.", "Fini. On continue."],
    [undefined, "Le billet, euh, de Marie.", "Le billet, de Marie."],
    [undefined, "On part, euh... demain.", "On part, demain."],
    [undefined, "On part euh.", "On part."],
    [undefined, "Il faut, euh euh, partir", "Il faut, partir"],
    [undefined, "on part, euh Marie aussi", "on part, Marie aussi"],
    [undefined, "Mm, yes. Mmm... no", "Yes. No"],
    ["en", "So, um, I think er we go.", "So, I think we go."],
    ["en", "Er, take him to the ER.", "Take him to the ER."],
    ["fr", "Heu, on y va, hum!", "On y va!"],
    [undefined, "eu", "eu"],
    [undefined, "euh", ""],
  ])("leaves clean punctuation and capitals (%s): %s", (language, sentence, clean) => {
    expect(stripFillers(sentence, language)).toBe(clean);
    expect(heardWords({ removeFillers: false }, sentence, language)).toBe(sentence);
  });

  it("knows the language heard only when nothing contradicts it", () => {
    expect(heardLanguage({ picked: "pt-BR" })).toBe("pt");
    expect(heardLanguage({ picked: "auto", locale: "fr-CA" })).toBe("fr");
    // an English computer says nothing of the language spoken to it
    expect(heardLanguage({ picked: "auto", locale: "en-US" })).toBeUndefined();
    expect(heardLanguage({ picked: "auto", announced: "en" })).toBe("en");
    expect(heardLanguage({ picked: "en", announced: "de" })).toBeUndefined();
    expect(heardLanguage({ announced: "" })).toBeUndefined();
  });
});

describe("voice mode audio", () => {
  it("resamples to 16 kHz 16-bit and writes a WAV header", () => {
    const pcm = toPcm16([new Float32Array(48_000).fill(0.5)], 48_000);
    expect(pcm.length).toBe(16_000);
    expect(pcm[0]).toBe(Math.round(0.5 * 0x7fff));
    const wav = encodeWav(pcm);
    const ascii = (from: number, to: number) => String.fromCharCode(...wav.subarray(from, to));
    expect(ascii(0, 4)).toBe("RIFF");
    expect(ascii(8, 12)).toBe("WAVE");
    const view = new DataView(wav.buffer);
    expect(view.getUint32(24, true)).toBe(16_000);
    expect(view.getUint32(40, true)).toBe(32_000);
    expect(wav.byteLength).toBe(44 + 32_000);
  });
});
