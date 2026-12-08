import { describe, expect, it } from "vitest";

import { VOICE_MODE_LANGUAGES } from "../../shared/voice-mode.ts";
import { textLanguage } from "../../shared/looks-french.ts";
import { callBrainRequest } from "./call-brain.ts";
import {
  callLanguageClause,
  explicitCallLanguage,
  settleCallLanguage,
} from "./call-language.ts";
import { VoiceCallSessions } from "./voice-call-session.ts";
import { type VoiceCallMeta, voiceCallInstruction, voiceCallTurnPrompt } from "./voice-call-prompt.ts";

const CALL = "call-0123456789";

function admitted(calls: VoiceCallSessions, meta: VoiceCallMeta, text: string): VoiceCallMeta {
  const turn = calls.prepareReplyLanguage("t1", meta, text);
  turn.accept?.();
  return turn.mark;
}

describe("explicit call language", () => {
  it("reads an ask to switch, and not a title or a short line", () => {
    expect(explicitCallLanguage("parle-moi en français")).toBe("fr");
    expect(explicitCallLanguage("Parle-moi en Français")).toBe("fr");
    expect(explicitCallLanguage("switch to English")).toBe("en");
    expect(explicitCallLanguage("please speak in French")).toBe("fr");
    expect(explicitCallLanguage("en français")).toBe("fr");
    expect(explicitCallLanguage("passe à l'anglais")).toBe("en");
    expect(explicitCallLanguage("talk to me in French")).toBe("fr");
    expect(explicitCallLanguage("Could you speak French?")).toBe("fr");
    expect(explicitCallLanguage("In French.")).toBe("fr");
    expect(explicitCallLanguage("Do not switch to French")).toBeNull();
    expect(explicitCallLanguage("Open the ticket titled Switch to French")).toBeNull();
    expect(explicitCallLanguage("“Switch to French”")).toBeNull();
    expect(explicitCallLanguage("Could you speak French for that customer?")).toBeNull();
    expect(explicitCallLanguage("OK, 3:30")).toBeNull();
    expect(explicitCallLanguage("Open the ticket titled Bilan de la reunion")).toBeNull();
    expect(explicitCallLanguage("Can you speak about the French report")).toBeNull();
    expect(explicitCallLanguage("change the meeting to the English office")).toBeNull();
  });

  it("recognizes a request for every language offered by the voice picker", () => {
    for (const { code, label } of VOICE_MODE_LANGUAGES) {
      if (code !== "auto") expect(explicitCallLanguage(`Switch to ${label}.`)).toBe(code);
    }
  });
});

describe("one language for the whole call (D-20261208-002)", () => {
  it("locks the first real sentence and ignores the signals that used to switch it", () => {
    // Measured on the old instruction: textLanguage("OK, 3:30") is null, and
    // textLanguage of a line that only adds a French title is "fr". The turn
    // then said "speak the language of their last message" and kept the
    // persona, so the reply followed the French title or the recalled French.
    expect(textLanguage("Can you check my calendar for this afternoon")).toBe("en");
    expect(textLanguage("OK, 3:30")).toBeNull();
    expect(textLanguage("Open the ticket titled Bilan de la reunion")).toBe("fr");
    expect(textLanguage("switch to English")).toBeNull();

    const calls = new VoiceCallSessions(() => 1_000);
    calls.start("t1", CALL);
    const say = (text: string) => admitted(calls, { callId: CALL }, text);

    expect(say("OK").language).toBeUndefined();
    expect(say("Can you check my calendar for this afternoon").language).toBe("en");
    expect(say("OK, 3:30").language).toBe("en");
    expect(say("Open the ticket titled Bilan de la reunion").language).toBe("en");

    const recalled = callBrainRequest({
      bot: { name: "Ada", description: "Tu reponds toujours en francais." },
      language: "en",
      rows: [
        { role: "user", kind: "text", text: "Can you check my calendar for this afternoon" },
        { role: "bot", kind: "text", text: "Je regarde ton agenda de cet apres-midi." },
        { role: "user", kind: "text", text: "Open the ticket titled Bilan de la reunion" },
      ],
    });
    const system = String(recalled.messages[0]?.content ?? "");
    expect(system).toContain("their call is set to English");
    expect(system).toContain("Tu reponds toujours en francais");
    expect(system).not.toContain("language of their last message");
    expect(JSON.stringify(recalled.messages)).toContain("Je regarde ton agenda de cet apres-midi.");
    expect(recalled.messages.at(-1)?.content).toContain("Answer the words below in English.");

    const mark = voiceCallTurnPrompt("OK, 3:30", { callId: CALL, language: "en" });
    expect(mark).toContain("their call is set to English");
    expect(mark).toContain("OK, 3:30");
    expect(voiceCallInstruction("Ada", { callId: CALL, language: "en" })).toContain(callLanguageClause("English"));

    expect(say("parle-moi en français").language).toBe("fr");
    expect(say("What time is the meeting tomorrow").language).toBe("fr");
    expect(textLanguage("What time is the meeting tomorrow")).toBe("en");

    // a heartbeat must not put the voice setting back over the choice
    calls.start("t1", CALL, "en", true);
    expect(calls.active("t1")?.language).toBe("fr");
    expect(calls.settledLanguage("t1")).toBe("fr");

    // the next call starts over: a new session, the first sentence again
    calls.end("t1", CALL);
    calls.start("t1", "call-new-00001");
    expect(calls.settledLanguage("t1")).toBeUndefined();
    expect(admitted(calls, { callId: "call-new-00001" }, "Peux-tu verifier le billet pour moi").language).toBe("fr");
  });

  it("uses the provisional language immediately and settles only the confirmed utterance", () => {
    const calls = new VoiceCallSessions(() => 1_000);
    calls.start("t1", CALL);
    const speech = { callId: CALL, speculative: true };
    const first = admitted(calls, { ...speech, utteranceId: "utt-first" }, "Can you check my calendar for this afternoon");
    expect(first.language).toBe("en");
    expect(calls.settledLanguage("t1")).toBeUndefined();
    calls.confirmUtterance("t1", CALL, "utt-first");
    expect(calls.settledLanguage("t1")).toBe("en");

    const rejected = admitted(calls, { ...speech, utteranceId: "utt-rejected" }, "Could you speak French?");
    expect(rejected.language).toBe("fr");
    expect(calls.settledLanguage("t1")).toBe("en");
    expect(admitted(calls, { callId: CALL }, "Open the ticket titled Bilan de la reunion").language).toBe("en");
    calls.confirmUtterance("t1", CALL, "utt-rejected");
    expect(calls.settledLanguage("t1")).toBe("en");

    const confirmed = admitted(calls, { ...speech, utteranceId: "utt-switch" }, "Could you speak French?");
    expect(confirmed.language).toBe("fr");
    calls.confirmUtterance("t1", CALL, "utt-switch");
    expect(admitted(calls, { callId: CALL }, "OK").language).toBe("fr");
  });

  it("does not change the established language for a refused send", () => {
    const calls = new VoiceCallSessions(() => 1_000);
    calls.start("t1", CALL);
    admitted(calls, { callId: CALL }, "What time is the meeting tomorrow");
    expect(calls.prepareReplyLanguage("t1", { callId: CALL }, "In French.").mark.language).toBe("fr");
    expect(calls.settledLanguage("t1")).toBe("en");
  });

  it("detects Spanish and German, uses the voice setting as a hint and supports other explicit languages", () => {
    const calls = new VoiceCallSessions(() => 1_000);
    calls.start("t1", CALL, "es-ES");
    const say = (text: string) => admitted(calls, { callId: CALL }, text).language;
    expect(say("Puedes revisar la agenda de la tarde")).toBe("es-ES");
    expect(say("OK")).toBe("es-ES");
    expect(say("Switch to German.")).toBe("de");
    expect(say("Puedes revisar la agenda de la tarde")).toBe("de");
    expect(say("Could you answer in Japanese?")).toBe("ja");
    expect(say("Could you answer in Arabic (Saudi Arabia)?")).toBe("ar-SA");

    expect(settleCallLanguage("de", false, "Wie wird das Wetter morgen").language).toBe("de");
    expect(settleCallLanguage("de", false, "Can you check my calendar for this afternoon").language).toBe("en");
    expect(settleCallLanguage(undefined, false, "明日の天気はどうですか").language).toBe("ja");
  });

  it("leaves a mark alone when the thread is not on a call", () => {
    const calls = new VoiceCallSessions(() => 1_000);
    expect(admitted(calls, { callId: CALL, language: "fr" }, "switch to English")).toEqual({ callId: CALL, language: "fr" });
  });

  it("a line too short to classify does not replace a language the call does not have yet", () => {
    expect(settleCallLanguage(undefined, false, "OK, 3:30")).toEqual({ language: undefined, fromSpeech: false });
    expect(settleCallLanguage("en", true, "Open the ticket titled Bilan de la reunion")).toEqual({ language: "en", fromSpeech: true });
    expect(settleCallLanguage("en", true, "switch to English")).toEqual({ language: "en", fromSpeech: true });
    expect(settleCallLanguage("en", true, "parle-moi en français")).toEqual({ language: "fr", fromSpeech: true });
  });
});
