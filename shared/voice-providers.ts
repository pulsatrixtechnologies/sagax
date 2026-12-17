// Which provider hears and which one speaks on a call, read aloud and in
// dictation (2026-10-29). Shared by the renderer, the server and the iPhone
// (which reads the same synced preference, `omb.voiceMode.v1`).
//
// Roles:
//   - speech to text (STT): xAI or OpenAI
//   - the bot's voice (TTS): xAI, OpenAI or ElevenLabs
// The bot stays the brain in every combination: what is heard becomes an
// ordinary turn of the bot, and only the bot's own reply is spoken.
//
// A choice is per person (Settings > Voice) and per person and bot (Edit
// bot > Voice, `bots[botId]` of the same preference). "auto" takes the
// first vendor or installed voice that serves them in the default order.
// Whatever the choice, a provider that fails or reaches its limit gives way
// to the next one the person has a key for (server/voice/voice-mode.ts), silently,
// with a line in the thread's Events lens.

import { vendorsForKeyUse, type VendorForKeyUse } from "./provider-catalog.ts";
import { COMPUTER_PROVIDER_ID, COMPUTER_PROVIDER_LABEL } from "./model-provider.ts";
import { PERSONAL_PROVIDER_NAMES } from "./provider-accounts.ts";

export type CatalogVoiceProvider = "computer" | `server:${string}`;
type InstalledVoiceProvider = "system" | "chatterbox";
export type VoiceTtsProvider = VendorForKeyUse<"speech"> | InstalledVoiceProvider | CatalogVoiceProvider;
export type VoiceSttProvider = VendorForKeyUse<"transcription"> | CatalogVoiceProvider;
export type VoiceProviderId = VoiceTtsProvider | VoiceSttProvider;
export type VoiceTtsChoice = "auto" | VoiceTtsProvider;
export type VoiceSttChoice = "auto" | VoiceSttProvider;

export function isCatalogVoiceProvider(value: unknown): value is CatalogVoiceProvider {
  return value === COMPUTER_PROVIDER_ID || (typeof value === "string" && /^server:[\w.:-]+$/.test(value));
}

export function isLocalSpeechVoiceProvider(provider: VoiceProviderId): boolean {
  return provider === "chatterbox" || isCatalogVoiceProvider(provider);
}

export function voiceProviderLabel(provider: VoiceProviderId, label?: string): string {
  if (provider === "system") return "System voices";
  if (provider === "chatterbox") return "Chatterbox";
  if (provider === COMPUTER_PROVIDER_ID) return COMPUTER_PROVIDER_LABEL;
  if (isCatalogVoiceProvider(provider)) return label || "Model server";
  return PERSONAL_PROVIDER_NAMES[provider];
}

/** Installed voices remain last under Auto until the legacy settings migrate. */
export const autoSpeechProviders = [...vendorsForKeyUse("speech"), "system", "chatterbox"] as const;
const autoHearingProviders = vendorsForKeyUse("transcription");

/** What one TTS provider announces for the call panel (M-20261130-015):
 * speeds and language codes. Same pattern as the one provider list
 * (shared/provider-catalog.ts): the provider's own definition carries what
 * it supports; the panel reads that, never an if-chain on names.
 * `null` = the control is hidden. Language codes resolve against
 * VOICE_MODE_LANGUAGES in shared/voice-mode.ts. */
export interface VoiceTtsCallAnnouncement {
  /** Speeds this provider takes on a call; null hides the slider. */
  speeds: readonly number[] | null;
  /** BCP-47 codes (and "auto") this provider takes; null hides Language. */
  languages: readonly string[] | null;
}

/** Speeds the hosted TTS providers announce: six stops from 0.75x to 2x. */
export const VOICE_TTS_ANNOUNCED_SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2] as const;

/** Speeds ElevenLabs takes on a call (voice_settings.speed is 0.7–1.2). */
export const VOICE_TTS_ELEVENLABS_SPEEDS = [0.7, 1, 1.2] as const;

/** Full language-code list the call panel offers (labels live in
 * shared/voice-mode.ts VOICE_MODE_LANGUAGES). Same setting drives STT
 * recognition and the TTS adapters that take a language. */
export const VOICE_TTS_ANNOUNCED_LANGUAGE_CODES = [
  "auto", "en", "ar-EG", "ar-SA", "ar-AE", "bn", "ca", "zh", "cs", "da", "nl",
  "fil", "fi", "fr", "de", "hi", "id", "it", "ja", "ko", "ms", "fa", "pl",
  "pt-BR", "pt-PT", "ro", "ru", "es-MX", "es-ES", "sv", "th", "tr", "vi",
] as const;

/** Each TTS provider's own announcement for the call panel. */
export const VOICE_TTS_CALL_ANNOUNCEMENTS: Partial<Record<VoiceTtsProvider, VoiceTtsCallAnnouncement>> = {
  xai: { speeds: VOICE_TTS_ANNOUNCED_SPEEDS, languages: VOICE_TTS_ANNOUNCED_LANGUAGE_CODES },
  openai: { speeds: VOICE_TTS_ANNOUNCED_SPEEDS, languages: VOICE_TTS_ANNOUNCED_LANGUAGE_CODES },
  elevenlabs: { speeds: VOICE_TTS_ELEVENLABS_SPEEDS, languages: VOICE_TTS_ANNOUNCED_LANGUAGE_CODES },
  fish: { speeds: VOICE_TTS_ANNOUNCED_SPEEDS, languages: VOICE_TTS_ANNOUNCED_LANGUAGE_CODES },
  // System and local Chatterbox: no in-app speed; Language stays (STT + call setting).
  system: { speeds: null, languages: VOICE_TTS_ANNOUNCED_LANGUAGE_CODES },
  chatterbox: { speeds: null, languages: VOICE_TTS_ANNOUNCED_LANGUAGE_CODES },
};

/** OpenAI's built-in voices for /v1/audio/speech (gpt-4o-mini-tts). Marin
 * and Cedar are OpenAI's own recommendation for quality. */
export const OPENAI_TTS_VOICES = ["marin", "cedar", "alloy", "ash", "ballad", "coral", "echo", "fable", "nova", "onyx", "sage", "shimmer", "verse"] as const;
export const OPENAI_DEFAULT_VOICE = "marin";

/** xAI's public voice used when tts.voice is empty (#5179). */
export const XAI_DEFAULT_VOICE = "ara";

/** A saved voice, or the provider's built-in voice when the saved one is empty. */
export function fallbackVoiceId(provider: string, voice: string | undefined): string | undefined {
  const trimmed = voice?.trim();
  if (trimmed) return trimmed;
  if (provider === "xai") return XAI_DEFAULT_VOICE;
  if (provider === "openai") return OPENAI_DEFAULT_VOICE;
  return undefined;
}

/** A voice id as a provider lists it: short and plain (ElevenLabs ids are
 * 20 characters of letters and digits, OpenAI's are names). */
export const PROVIDER_VOICE_ID = /^[\w.-]{1,64}$/;

/** Installed voice names can contain spaces, accents and parentheses. */
export function isProviderVoiceId(provider: VoiceProviderId, value: string): boolean {
  return isLocalSpeechVoiceProvider(provider) ? value.length > 0 && value.length <= 128 && !/[\p{Cc}\p{Cs}]/u.test(value)
    : provider === "system"
    ? value.length > 0 && value.length <= 128 && !/[\p{Cc},:]/u.test(value)
    : PROVIDER_VOICE_ID.test(value);
}

export function isVoiceTtsProvider(value: unknown): value is VoiceTtsProvider {
  return typeof value === "string" && ((autoSpeechProviders as readonly string[]).includes(value) || isCatalogVoiceProvider(value));
}

export function isVoiceSttProvider(value: unknown): value is VoiceSttProvider {
  return typeof value === "string" && ((autoHearingProviders as readonly string[]).includes(value) || isCatalogVoiceProvider(value));
}

export function cleanTtsChoice(value: unknown): VoiceTtsChoice | undefined {
  return value === "auto" || isVoiceTtsProvider(value) ? value : undefined;
}

/** A backup names one provider: "auto" is no backup (D-20261215-007). */
export function cleanTtsBackup(value: unknown): VoiceTtsProvider | undefined {
  return value !== "auto" && isVoiceTtsProvider(value) ? value : undefined;
}

export function cleanSttBackup(value: unknown): VoiceSttProvider | undefined {
  return value !== "auto" && isVoiceSttProvider(value) ? value : undefined;
}

export function cleanSttChoice(value: unknown): VoiceSttChoice | undefined {
  return value === "auto" || isVoiceSttProvider(value) ? value : undefined;
}

/** A voice per provider. xAI's lives in `VoiceModeSettings.voice` too (the
 * older field), kept in step. */
export type ProviderVoices = Partial<Record<VoiceTtsProvider, string>>;

export function cleanProviderVoices(value: unknown): ProviderVoices | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out: ProviderVoices = {};
  for (const [provider, voice] of Object.entries(value)) {
    if (!isVoiceTtsProvider(provider) || typeof voice !== "string") continue;
    if (isProviderVoiceId(provider, voice) || (voice === "" && (provider === "xai" || isLocalSpeechVoiceProvider(provider)))) out[provider] = voice;
  }
  return Object.keys(out).length ? out : undefined;
}

/** What one bot changes for this person: its own providers and voices. */
export interface BotVoiceChoice {
  tts?: VoiceTtsChoice;
  stt?: VoiceSttChoice;
  /** D-20261215-007: the provider tried right after the primary, a computer included */
  ttsBackup?: VoiceTtsProvider;
  sttBackup?: VoiceSttProvider;
  voices?: ProviderVoices;
}

/** At most this many bots keep a choice of their own (a preference stays small). */
export const MAX_BOT_VOICE_CHOICES = 200;
const BOT_ID = /^[\w-]{1,128}$/;

export function cleanBotVoiceChoices(value: unknown): Record<string, BotVoiceChoice> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out: Record<string, BotVoiceChoice> = {};
  for (const [botId, raw] of Object.entries(value as Record<string, unknown>)) {
    if (Object.keys(out).length >= MAX_BOT_VOICE_CHOICES) break;
    if (!BOT_ID.test(botId) || !raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const record = raw as Record<string, unknown>;
    const tts = cleanTtsChoice(record.tts);
    const stt = cleanSttChoice(record.stt);
    const voices = cleanProviderVoices(record.voices);
    const ttsBackup = cleanTtsBackup(record.ttsBackup);
    const sttBackup = cleanSttBackup(record.sttBackup);
    const choice: BotVoiceChoice = {
      ...(tts ? { tts } : {}), ...(stt ? { stt } : {}),
      ...(ttsBackup ? { ttsBackup } : {}), ...(sttBackup ? { sttBackup } : {}),
      ...(voices ? { voices } : {}),
    };
    if (Object.keys(choice).length) out[botId] = choice;
  }
  return Object.keys(out).length ? out : undefined;
}

/** The provider fields of a voice preference (see VoiceModeSettings). */
export interface VoiceProviderPreference {
  /** the person's xAI voice (VoiceModeSettings.voice) */
  voice?: string;
  tts?: VoiceTtsChoice;
  stt?: VoiceSttChoice;
  ttsBackup?: VoiceTtsProvider;
  sttBackup?: VoiceSttProvider;
  voices?: ProviderVoices;
  bots?: Record<string, BotVoiceChoice>;
}

/** What a request for this bot asks for: the providers in the person's
 * order and a voice for each provider. */
export interface EffectiveVoiceChoice {
  tts: VoiceTtsChoice;
  stt: VoiceSttChoice;
  /** D-20261215-007: tried right after the primary; never the primary itself */
  ttsBackup?: VoiceTtsProvider;
  sttBackup?: VoiceSttProvider;
  voices: ProviderVoices;
}

/** The person's choice for one bot: the bot's own choice first, then the
 * person's, then "auto". */
export function effectiveVoiceChoice(preference: VoiceProviderPreference, botId?: string): EffectiveVoiceChoice {
  const bot = botId ? preference.bots?.[botId] : undefined;
  const voices: ProviderVoices = { ...(preference.voice ? { xai: preference.voice } : {}), ...preference.voices, ...bot?.voices };
  const tts = bot?.tts ?? preference.tts ?? "auto";
  const stt = bot?.stt ?? preference.stt ?? "auto";
  const ttsBackup = bot?.ttsBackup ?? preference.ttsBackup;
  const sttBackup = bot?.sttBackup ?? preference.sttBackup;
  return {
    tts, stt,
    ...(ttsBackup && ttsBackup !== tts ? { ttsBackup } : {}),
    ...(sttBackup && sttBackup !== stt ? { sttBackup } : {}),
    voices,
  };
}

/** The voice a bot speaks with for this person: its provider ("auto" reads
 * as xAI, the first provider) and that provider's voice ("" is the
 * provider's default voice). What the desktop shows and sends, and what a
 * bot's console page answers (#4087). */
export function spokenVoice(choice: EffectiveVoiceChoice): { provider: VoiceTtsProvider; voice: string } {
  const provider = choice.tts === "auto" ? "xai" : choice.tts;
  return { provider, voice: choice.voices[provider] ?? "" };
}

/** The providers to try, in order: the chosen one first, then the backup
 * the person chose (D-20261215-007: a computer or a server included, right
 * after Auto's first provider under Auto), then every other available one
 * in the default order. `available` lists the providers the person has a
 * key for. */
export function providerOrder<P extends string>(choice: "auto" | P, available: readonly P[], defaults: readonly P[], backup?: P): P[] {
  const ordered = defaults.filter((provider) => available.includes(provider));
  const first = choice !== "auto" && available.includes(choice) ? [choice] : ordered.slice(0, 1);
  const second = backup && available.includes(backup) && !first.includes(backup) ? [backup] : [];
  return [...first, ...second, ...ordered.filter((provider) => !first.includes(provider) && provider !== backup)];
}

/** A single-capability source serves this role when chosen, even with no provider for the other role. */
export function voiceRoleAvailable(offered: readonly VoiceProviderId[] | undefined, picked: VoiceTtsChoice, available: boolean): boolean {
  return offered ? offered.some((provider) => provider === picked || !isCatalogVoiceProvider(provider)) : available;
}

/** `voices` as a URL parameter (a live call's sockets): `xai:eve,openai:marin`. */
export function encodeProviderVoices(voices: ProviderVoices): string {
  const valid = cleanProviderVoices(voices);
  return Object.entries(valid ?? {}).map(([provider, voice]) =>
    `${encodeURIComponent(provider)}:${isVoiceTtsProvider(provider) && isLocalSpeechVoiceProvider(provider) ? encodeURIComponent(voice!) : voice}`).join(",");
}

export function decodeProviderVoices(value: string | null | undefined): ProviderVoices | undefined {
  if (!value) return undefined;
  const record: Record<string, string> = {};
  for (const part of value.split(",")) {
    // Older callers separated a raw server id from a plain voice with its last colon.
    const at = part.startsWith("server:") ? part.lastIndexOf(":") : part.indexOf(":");
    if (at <= 0) continue;
    try {
      const provider = decodeURIComponent(part.slice(0, at));
      const raw = part.slice(at + 1);
      if (isVoiceTtsProvider(provider)) record[provider] = isLocalSpeechVoiceProvider(provider) ? decodeURIComponent(raw) : raw;
    } catch { /* Ignore a malformed entry and keep the other voices. */ }
  }
  return cleanProviderVoices(record);
}
