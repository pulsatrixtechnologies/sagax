// What the person's words are, for the live call (call.ts): a backchannel,
// a sound the recognizer spelled, words that cut the bot, or what the bot reads.
import { heardLanguage, heardWords, type VoiceModeSettings } from "../../../shared/voice-mode";
import { voiceLocale } from "./api";

/** What the bot reads of a turn (#10569), in the call's language. */
export function saidWords(settings: VoiceModeSettings, text: string): string {
  return heardWords(settings, text, heardLanguage({ picked: settings.language, locale: voiceLocale() }));
}

/** xAI confidence under which a turn of a word or two is noise. */
const NOISE_CONFIDENCE = 0.45;
/** Sounds that say "I am listening" over the bot, never "stop talking":
 * "mm-hmm", "uh-huh", "hum", "euh". */
const BACKCHANNEL = new Set(["mm", "mmm", "hmm", "hm", "mhm", "mmhmm", "uh", "huh", "uhuh", "um", "uhm", "euh", "heu", "hum", "ah", "oh"]);

/** The words are only a backchannel or a hesitation sound (at most three). */
export function isBackchannel(text: string): boolean {
  const words = text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f'’]/g, "").match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.length > 0 && words.length <= 3 && words.every((word) => BACKCHANNEL.has(word));
}

/** Speech over the bot is the person talking to it: words that are not a
 * sound the recognizer spelled, nor a backchannel. */
export function bargeInWords(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length > 0 && !isNoiseFragment(trimmed) && !isBackchannel(trimmed);
}

export function isNoiseFragment(text: string, confidence?: number): boolean {
  // A name, weekday, command or single letter is a valid answer. Length
  // and an allowlist of familiar words cannot tell speech from noise.
  const words = text.match(/[\p{L}\p{N}]+/gu) ?? [];
  if (!words.length || isBackchannel(text)) return true;
  if (words.length <= 2 && confidence !== undefined && confidence < NOISE_CONFIDENCE) return true;
  return false;
}
