// Who hears and speaks a phone call of a person with one of their bots
// (phone-call-voice.ts), from that bot's own voice settings: its primary
// voice, then the backup its settings name (D-20261215-007). A provider this
// server reaches itself is an engine behind `createLocalRealtimeSocket`; the
// realtime vendor is that person's credentials in the line's own order; a
// voice that cannot be reached is a refusal, with the app's own sentence.
import { cleanVoiceModeSettings } from "../../shared/voice-mode.ts";
import { effectiveVoiceChoice, isCatalogVoiceProvider, voiceProviderLabel, type EffectiveVoiceChoice, type VoiceSttChoice, type VoiceTtsChoice } from "../../shared/voice-providers.ts";
import { personLanguageCode } from "../people/person-words.ts";
import { catalogVoiceIn } from "../tts/catalog-voice-words.ts";
import type { LocalVoiceEngine } from "./local-realtime-socket.ts";
import { botListenerPreference } from "./shared-bot-speech.ts";
import { candidateProvider, type VoiceKeyCandidate } from "./voice-keys.ts";
import type { VoiceModeDeps, VoiceSpeaker, VoiceTarget } from "./voice-mode-types.ts";
import { onThisKey, resolveVoiceKeys, usageModel } from "./voice-mode.ts";
import { voiceAdapter, voiceProviderRoutes, withinVoiceBudget, type VoiceCandidate } from "./voice-provider-routing.ts";

/** What the choice of a call's voice reads: the app's voice mode. */
export interface CallVoiceDeps {
  voice: VoiceModeDeps;
}

/** Who hears and speaks one call, from its bot's own settings. */
export type CallVoice =
  | { refused: "not_selected" }
  /** `label` left out: nothing to note (the line's own vendor did not answer) */
  | { refused: "voice_unreachable"; provider: string; label?: string; words?: string }
  /** a provider this server reaches itself */
  | { engine: LocalVoiceEngine; provider: string; label: string; language?: string }
  /** the realtime vendor, on that person's credentials in the line's order;
   * `backup`: the voice the bot's settings name next when none of them opens (D-20261215-007) */
  | { keys: VoiceKeyCandidate[]; voice?: string; provider: "xai"; language?: string; backup?: () => Promise<CallVoice> };

/** The voice the bot's settings name did not show in time: refused, and
 * noted when it is a provider this server reaches itself. */
export function slowCallVoice(deps: CallVoiceDeps, speaker: VoiceSpeaker, target: VoiceTarget): CallVoice {
  const provider = effectiveVoiceChoice(cleanVoiceModeSettings(parsed(deps.voice.preference?.(speaker))), target.botId).tts;
  return { refused: "voice_unreachable", provider, ...(isCatalogVoiceProvider(provider) ? { label: voiceProviderLabel(provider) } : {}) };
}

/** The bot's own speech and hearing, from the app's voice routing: its
 * primary voice, then the backup its settings name (D-20261215-007). */
export async function callVoiceFor(deps: CallVoiceDeps, speaker: VoiceSpeaker, target: VoiceTarget, language: string | undefined): Promise<CallVoice> {
  const settings = cleanVoiceModeSettings(parsed(botListenerPreference(deps.voice, deps.voice.preference?.(speaker), target)));
  const choice = effectiveVoiceChoice(settings, target.botId);
  const spoken = language ?? target.language ?? (settings.language !== "auto" ? settings.language : undefined);
  const made = await voiceOf(deps, speaker, target, choice, spoken, choice.tts);
  const backup = choice.ttsBackup;
  if (!backup) return made;
  const next = () => voiceOf(deps, speaker, target, choice, spoken, backup);
  if ("keys" in made) return { ...made, backup: next };
  if (!("refused" in made)) return made;
  // the primary cannot take the call: the backup does, else the refusal that says the most
  const other = await next();
  return "refused" in other && other.refused === "not_selected" ? made : other;
}

/** One provider's voice for the call. */
async function voiceOf(deps: CallVoiceDeps, speaker: VoiceSpeaker, target: VoiceTarget, choice: EffectiveVoiceChoice, spoken: string | undefined, provider: VoiceTtsChoice): Promise<CallVoice> {
  if (provider === "auto" || provider === "xai") {
    // The vendor that speaks on the line today (the app's call on Auto):
    // its realtime voice hears and speaks, on the line's own order of that
    // person's credentials, and the bot's own turn writes every reply. At
    // the spending cap it is not taken here: the line goes on as today.
    const own = await resolveVoiceKeys(deps.voice, speaker, undefined, { phoneLine: true });
    let keys = own.ok ? own.keys.filter((candidate) => candidateProvider(candidate) === "xai") : [];
    try { deps.voice.assertWithinBudget?.(); } catch { keys = []; }
    if (keys.length) return { keys, provider: "xai", ...(choice.voices.xai ? { voice: choice.voices.xai } : {}), ...(spoken ? { language: spoken } : {}) };
    // Nothing of that vendor serves this person here. Auto never names a
    // computer or a server by itself (the app's own order of Auto holds
    // vendors only), so the line's own voice answers as today.
    return { refused: "not_selected" };
  }
  if (!isCatalogVoiceProvider(provider)) return { refused: "not_selected" };
  const device = { botId: target.botId, threadId: target.threadId, answers: new Map<string, Promise<boolean>>() };
  const resolved = await resolveVoiceKeys(deps.voice, speaker, target.threadId, { phoneLine: true });
  const routes = await voiceProviderRoutes(deps.voice, speaker, { tts: provider, stt: choice.stt, ...(choice.sttBackup ? { sttBackup: choice.sttBackup } : {}) }, resolved, { device });
  const affordable = (keys: VoiceCandidate[]) => {
    try { return withinVoiceBudget(deps.voice, keys); } catch { return []; }
  };
  const speech = affordable((routes.speech.serving.get(provider) ?? []).filter((candidate) => voiceAdapter(deps.voice, candidate)?.synthesizeStream));
  const canHear = (candidate: VoiceCandidate) => Boolean(voiceAdapter(deps.voice, candidate)?.transcribe);
  const hearing = routes.sttKeys.filter((candidate) => canHear(candidate)
    && (!isCatalogVoiceProvider(choice.stt) || candidateProvider(candidate) === choice.stt || candidateProvider(candidate) === choice.sttBackup));
  // Auto can reach the cap mid-call. Keep the computer behind the metered route.
  if (choice.stt === "auto" && (!hearing.length || provider === "computer")) {
    const own = await voiceProviderRoutes(deps.voice, speaker, { tts: provider, stt: provider as VoiceSttChoice }, resolved, { device });
    hearing.push(...own.sttKeys.filter((candidate) => candidateProvider(candidate) === provider && canHear(candidate)));
  }
  const label = speech[0]?.providerLabel ?? voiceProviderLabel(provider);
  // nothing of that provider answers for this person now: the app's own sentence for it
  if (!speech.length || !affordable(hearing).length) return { refused: "voice_unreachable", provider, label, words: catalogVoiceIn("unreachable", personLanguageCode(spoken)) };
  const voice = choice.voices[provider] || undefined;
  const usage = (candidate: VoiceCandidate, role: "tts" | "stt", input: number) => deps.voice.recordUsage({
    target, speaker, via: candidate.via, input, provider: candidateProvider(candidate),
    model: usageModel(candidateProvider(candidate), role),
    ...(candidate.payerPrincipalId ? { payerPrincipalId: candidate.payerPrincipalId } : {}),
  });
  const each = async <T>(candidates: VoiceCandidate[], attempt: (candidate: VoiceCandidate) => Promise<T>): Promise<T> => {
    let last: unknown = new Error("no source");
    for (const candidate of withinVoiceBudget(deps.voice, candidates)) {
      try { return await onThisKey(candidate, () => attempt(candidate)); } catch (error) { last = error; }
    }
    throw last;
  };
  const engine: LocalVoiceEngine = {
    speak: (text, signal) => each(speech, async (candidate) => {
      const audio = await voiceAdapter(deps.voice, candidate)!.synthesizeStream!(text, voice, candidate.key, { ...(target.speed ? { speed: target.speed } : {}), ...(spoken ? { language: spoken } : {}) }, signal);
      usage(candidate, "tts", text.length);
      return audio;
    }),
    transcribe: (wav) => each(hearing, async (candidate) => {
      const heard = await voiceAdapter(deps.voice, candidate)!.transcribe!(wav, "audio/wav", candidate.key, spoken);
      usage(candidate, "stt", wav.byteLength);
      return heard.text;
    }),
  };
  return { engine, provider, label, ...(spoken ? { language: spoken } : {}) };
}

function parsed(preference: unknown): unknown {
  if (typeof preference !== "string") return preference;
  try { return JSON.parse(preference) as unknown; } catch { return null; }
}
