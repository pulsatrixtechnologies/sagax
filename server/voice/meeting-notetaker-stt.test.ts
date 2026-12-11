// #5416 point 4: the meeting notetaker follows the person's speech to text
// choice and fallback, as dictation does (server/voice/voice-mode.ts).
// xAI and OpenAI are local fakes: no real request, no real key.
import { afterEach, describe, expect, it, vi } from "vitest";
import { catalogVoiceWord } from "../tts/catalog-voice-words.ts";
import { personWord } from "../people/person-words.ts";
import { VOICE_MODE_STORAGE_KEY } from "../../shared/voice-mode.ts";
import { meetingVoiceTranscriber } from "../meetings/meeting-voice.ts";

import {
  resolveMeetingTranscriber,
  type VoiceModeDeps,
  type VoiceSpeaker,
  type VoiceUsage,
} from "./voice-mode.ts";

const ORG_XAI = "xai-ORGfake7Lm2Pq9Wz4Rt6Yb";
const OPENAI_KEY = "sk-OPENfake1Zx2Cv3Bn4Mm8Qq";
const WAV = (() => {
  const bytes = new Uint8Array(64);
  bytes.set([..."RIFF"].map((c) => c.charCodeAt(0)), 0);
  bytes.set([..."WAVE"].map((c) => c.charCodeAt(0)), 8);
  return bytes;
})();

const speaker: VoiceSpeaker = { principalId: "p-ada", sub: "sub-ada" };
const target = { botId: "b-quasar", botName: "Quasar", threadId: "t-ada", ownerPrincipalId: "p-owner" };

function deps(over: {
  xaiTranscribe?: VoiceModeDeps["xai"]["transcribe"];
  openaiTranscribe?: NonNullable<VoiceModeDeps["openai"]>["transcribe"];
  preference?: unknown;
  noXai?: boolean;
  providerKeys?: VoiceModeDeps["providerKeys"];
} = {}): { deps: VoiceModeDeps; usage: VoiceUsage[]; xai: { transcribe: ReturnType<typeof vi.fn> }; openai: { transcribe: ReturnType<typeof vi.fn> } } {
  const usage: VoiceUsage[] = [];
  const xai = {
    listVoices: vi.fn(async () => []),
    synthesize: vi.fn(async () => ({ bytes: new Uint8Array([1]), mime: "audio/mpeg" as const })),
    transcribe: vi.fn(over.xaiTranscribe ?? (async () => ({ text: "heard by xAI" }))),
  };
  const openai = {
    transcribe: vi.fn(over.openaiTranscribe ?? (async () => ({ text: "heard by OpenAI" }))),
  };
  const base: VoiceModeDeps = {
    organization: true,
    // Org xAI under Auto when the admin has allowed org means (#5675).
    orgMeansForMembers: () => true,
    speaker: () => speaker,
    target: () => target,
    serverKey: () => (over.noXai ? undefined : ORG_XAI),
    hasOwnKey: () => false,
    resolveOwnKey: async () => ({ ok: false as const, error: "no_key" as const }),
    xai,
    openai,
    providerKeys: over.providerKeys ?? ((provider) => (provider === "openai"
      ? [{ key: OPENAI_KEY, via: "speaker-key", source: "voice-key", last4: "8Qq", payerPrincipalId: "p-ada" }]
      : [])),
    preference: () => over.preference,
    utterances: (text) => (text ? [text] : []),
    recordUsage: (entry) => { usage.push(entry); },
  };
  return { deps: base, usage, xai, openai };
}

afterEach(() => vi.unstubAllGlobals());

describe("meeting notetaker speech to text (#5416)", () => {
  it("uses the bot's computer for meeting clips, then books the paid fallback after its grant goes away", async () => {
    const { deps: d, usage, xai } = deps({ preference: { stt: "openai", bots: { [target.botId]: { stt: "computer" } } } });
    let connected = true;
    const answers = new Set<unknown>();
    d.mediaSourcesFor = async (principal, use, context) => {
      expect(context).toMatchObject({ botId: target.botId, threadId: target.threadId });
      // one answer per computer for the whole meeting, never a card per clip (D-20261202-014)
      answers.add(context?.answers);
      return connected && principal === speaker.principalId && use === "transcription"
      ? [{ id: "computer", label: "This computer", payer: "computer", baseUrl: "https://studio.test/v1", model: "meeting-demo", key: "fixture-grant" }] : [];
    };
    vi.stubGlobal("fetch", vi.fn(async (_input: unknown, init: RequestInit) => {
      expect((init.body as FormData).get("model")).toBe("meeting-demo");
      return Response.json({ text: "heard at the meeting" });
    }));
    const meeting = await resolveMeetingTranscriber(d, { speaker, target });
    if ("error" in meeting) throw new Error(meeting.error);
    await expect(meeting.transcribe(WAV, "audio/wav")).resolves.toBe("heard at the meeting");
    expect(xai.transcribe).not.toHaveBeenCalled();
    connected = false;
    await expect(meeting.transcribe(WAV, "audio/wav")).resolves.toBe("heard by xAI");
    expect(usage.map((row) => row.model)).toEqual(["computer-stt", "grok-stt"]);
    expect(answers.size).toBe(1);
    expect([...answers][0]).toBeInstanceOf(Map);
  });

  it("says the chosen computer is unavailable in the person's language", async () => {
    const { deps: d } = deps({ preference: { stt: "computer" }, noXai: true, providerKeys: async () => [] });
    d.mediaSourcesFor = async () => [];
    expect(await resolveMeetingTranscriber(d, { speaker, target, language: "fr" })).toEqual({ error: personWord("fr", "voiceProviders.error.computerUnavailable") });
    expect(await resolveMeetingTranscriber(d, { speaker, target })).toEqual({ error: catalogVoiceWord("computerUnavailable") });
  });

  it("honors a declined device-use card for a meeting clip", async () => {
    const { deps: d, usage, xai, openai } = deps({ preference: { stt: "computer" } });
    d.mediaSourcesFor = async () => [{ id: "computer", label: "This computer", payer: "computer", baseUrl: "https://studio.test/v1", model: "dictation-demo" }];
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 403, headers: { "x-sagax-computer-denied": "1" } })));
    const meeting = await resolveMeetingTranscriber(d, { speaker, target });
    if ("error" in meeting) throw new Error(meeting.error);
    await expect(meeting.transcribe(WAV, "audio/wav")).rejects.toThrow("was refused");
    expect(usage).toHaveLength(0);
    expect(xai.transcribe).not.toHaveBeenCalled();
    expect(openai.transcribe).not.toHaveBeenCalled();
  });

  it("uses the solo app's saved bot choice for a meeting", async () => {
    const { deps: d, xai, openai } = deps();
    d.organization = false;
    const stored = { stt: "xai", bots: { [target.botId]: { stt: "openai" } } };
    const ask = vi.fn(async () => ({ status: "done" as const, device: "desktop" as const, value: JSON.stringify(stored) }));
    const out = await meetingVoiceTranscriber({ ...target, principalId: speaker.principalId }, { name: target.botName }, d, { ask });
    expect(ask).toHaveBeenCalledWith(speaker.principalId, { op: "get", key: VOICE_MODE_STORAGE_KEY, botName: target.botName });
    if ("error" in out) throw new Error(out.error);
    await expect(out.transcribe(WAV, "audio/wav")).resolves.toBe("heard by OpenAI");
    expect(openai.transcribe).toHaveBeenCalledOnce();
    expect(xai.transcribe).not.toHaveBeenCalled();
  });

  it("hears with OpenAI when the person picks it", async () => {
    const { deps: d, xai, openai, usage } = deps({ preference: { stt: "openai" } });
    const out = await resolveMeetingTranscriber(d, { speaker, target });
    expect("error" in out).toBe(false);
    if ("error" in out) return;
    await expect(out.transcribe(WAV, "audio/wav")).resolves.toBe("heard by OpenAI");
    expect(openai.transcribe).toHaveBeenCalled();
    expect(xai.transcribe).not.toHaveBeenCalled();
    expect(usage.at(-1)).toMatchObject({ model: "openai-stt", provider: "openai", via: "speaker-key" });
  });

  it("falls back to OpenAI when xAI refuses for credits (Auto)", async () => {
    const { deps: d, xai, openai, usage } = deps({
      preference: { stt: "auto" },
      xaiTranscribe: async () => { throw new Error("The account has no credits left."); },
    });
    const out = await resolveMeetingTranscriber(d, { speaker, target });
    expect("error" in out).toBe(false);
    if ("error" in out) return;
    await expect(out.transcribe(WAV, "audio/wav")).resolves.toBe("heard by OpenAI");
    expect(xai.transcribe).toHaveBeenCalled();
    expect(openai.transcribe).toHaveBeenCalled();
    expect(usage.at(-1)).toMatchObject({ model: "openai-stt", provider: "openai" });
  });

  it("hears with xAI under Auto when both keys serve", async () => {
    const { deps: d, xai, openai, usage } = deps({ preference: { stt: "auto" } });
    const out = await resolveMeetingTranscriber(d, { speaker, target });
    expect("error" in out).toBe(false);
    if ("error" in out) return;
    await expect(out.transcribe(WAV, "audio/wav")).resolves.toBe("heard by xAI");
    expect(xai.transcribe).toHaveBeenCalled();
    expect(openai.transcribe).not.toHaveBeenCalled();
    expect(usage.at(-1)).toMatchObject({ model: "grok-stt" });
    expect(usage.at(-1)?.provider).toBeUndefined();
  });

  it("refuses with an OpenAI name when the person chose OpenAI and has no key", async () => {
    const { deps: d } = deps({
      preference: { stt: "openai" },
      noXai: true,
      providerKeys: () => [],
    });
    const out = await resolveMeetingTranscriber(d, { speaker, target });
    expect(out).toEqual({
      error: "Meeting notes need speech to text: add an OpenAI key in Settings > Account > Connected accounts.",
    });
  });

  it("refuses with an xAI name when the person chose xAI and has no key", async () => {
    const { deps: d } = deps({
      preference: { stt: "xai" },
      noXai: true,
      providerKeys: () => [],
    });
    const out = await resolveMeetingTranscriber(d, { speaker, target });
    expect(out).toEqual({
      error: "Meeting notes need speech to text: add an xAI key in Settings > Account > Connected accounts.",
    });
  });

  it("refuses naming both providers under Auto when nothing serves", async () => {
    const { deps: d } = deps({
      preference: { stt: "auto" },
      noXai: true,
      providerKeys: () => [],
    });
    const out = await resolveMeetingTranscriber(d, { speaker, target });
    expect(out).toEqual({
      error: "Meeting notes need speech to text: add an xAI or OpenAI key in Settings > Account > Connected accounts.",
    });
  });

  it("hears with OpenAI alone when the person has no xAI key", async () => {
    const { deps: d, openai, usage } = deps({ noXai: true, preference: { stt: "auto" } });
    const out = await resolveMeetingTranscriber(d, { speaker, target });
    expect("error" in out).toBe(false);
    if ("error" in out) return;
    await expect(out.transcribe(WAV, "audio/wav")).resolves.toBe("heard by OpenAI");
    expect(openai.transcribe).toHaveBeenCalled();
    expect(usage.at(-1)).toMatchObject({ model: "openai-stt", provider: "openai" });
  });

  it("follows the bot's own stt choice ahead of the person's", async () => {
    const { deps: d, openai, xai } = deps({
      preference: { stt: "xai", bots: { "b-quasar": { stt: "openai" } } },
    });
    const out = await resolveMeetingTranscriber(d, { speaker, target });
    expect("error" in out).toBe(false);
    if ("error" in out) return;
    await expect(out.transcribe(WAV, "audio/wav")).resolves.toBe("heard by OpenAI");
    expect(openai.transcribe).toHaveBeenCalled();
    expect(xai.transcribe).not.toHaveBeenCalled();
  });
});
