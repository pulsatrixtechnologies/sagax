// Voice mode (the floating voice bar): what a person picks for the voice
// that reads a bot's answers and the language they speak, shared by the
// renderer (src/lib/voice-mode/) and the server (server/voice/voice-mode.ts).
//
// xAI does the voice: speech to text (POST /v1/stt) and text to speech
// (POST /v1/tts). The bot stays the brain: what the person says is sent to
// the bot as an ordinary message, and the bot's answer is read back.
// Sources: https://docs.x.ai/developers/model-capabilities/audio/speech-to-text
// and https://docs.x.ai/developers/model-capabilities/audio/text-to-speech
// Since 2026-10-29 OpenAI may hear and OpenAI or ElevenLabs may speak too
// (shared/voice-providers.ts); the routes and the settings stay the same.
import type { CallVoiceRoute } from "./voice-call-route.ts";
import {
  cleanBotVoiceChoices,
  cleanProviderVoices,
  cleanSttBackup,
  cleanSttChoice,
  cleanTtsBackup,
  cleanTtsChoice,
  effectiveVoiceChoice,
  isProviderVoiceId,
  isVoiceTtsProvider,
  spokenVoice,
  VOICE_TTS_ANNOUNCED_SPEEDS,
  type BotVoiceChoice,
  type ProviderVoices,
  type VoiceProviderId,
  type VoiceSttChoice,
  type VoiceSttProvider,
  type VoiceTtsChoice,
  type VoiceTtsProvider,
} from "./voice-providers.ts";

/** localStorage key; travels with the person on an organization server
 * (shared/user-preferences.ts). */
export const VOICE_MODE_STORAGE_KEY = "omb.voiceMode.v1";

/** Call speed picker (reference voice UX): 0.75x … 2x. Same steps the TTS
 * providers announce (shared/voice-providers.ts). */
export const VOICE_MODE_SPEEDS = VOICE_TTS_ANNOUNCED_SPEEDS;
export const VOICE_MODE_MIN_SPEED = 0.7;
export const VOICE_MODE_MAX_SPEED = 2;

/** The longest text one speak request takes (the client sends utterances). */
export const VOICE_MODE_MAX_TEXT = 500;
/** The largest recorded turn (16 kHz mono 16-bit WAV: about 60 s). */
export const VOICE_MODE_MAX_AUDIO_BYTES = 2 * 1024 * 1024;

export interface VoiceModeLanguage {
  /** BCP-47 code as xAI takes it, or "auto". */
  code: string;
  label: string;
}

/** The languages the panel offers, in the order of the reference design. */
export const VOICE_MODE_LANGUAGES: readonly VoiceModeLanguage[] = [
  { code: "auto", label: "Auto-detect" },
  { code: "en", label: "English" },
  { code: "ar-EG", label: "Arabic (Egypt)" },
  { code: "ar-SA", label: "Arabic (Saudi Arabia)" },
  { code: "ar-AE", label: "Arabic (UAE)" },
  { code: "bn", label: "Bengali" },
  { code: "ca", label: "Catalan" },
  { code: "zh", label: "Chinese (Simplified)" },
  { code: "cs", label: "Czech" },
  { code: "da", label: "Danish" },
  { code: "nl", label: "Dutch" },
  { code: "fil", label: "Filipino" },
  { code: "fi", label: "Finnish" },
  { code: "fr", label: "French" },
  { code: "de", label: "German" },
  { code: "hi", label: "Hindi" },
  { code: "id", label: "Indonesian" },
  { code: "it", label: "Italian" },
  { code: "ja", label: "Japanese" },
  { code: "ko", label: "Korean" },
  { code: "ms", label: "Malay" },
  { code: "fa", label: "Persian" },
  { code: "pl", label: "Polish" },
  { code: "pt-BR", label: "Portuguese (Brazil)" },
  { code: "pt-PT", label: "Portuguese (Portugal)" },
  { code: "ro", label: "Romanian" },
  { code: "ru", label: "Russian" },
  { code: "es-MX", label: "Spanish (Mexico)" },
  { code: "es-ES", label: "Spanish (Spain)" },
  { code: "sv", label: "Swedish" },
  { code: "th", label: "Thai" },
  { code: "tr", label: "Turkish" },
  { code: "vi", label: "Vietnamese" },
];

const LANGUAGE_CODES: ReadonlySet<string> = new Set(VOICE_MODE_LANGUAGES.map((language) => language.code));

/** Languages xAI text to speech takes as `language` (else "auto"). */
const TTS_LANGUAGES: ReadonlySet<string> = new Set([
  "en", "ar-EG", "ar-SA", "ar-AE", "bn", "zh", "fr", "de", "hi", "id", "it", "ja", "ko",
  "pt-BR", "pt-PT", "ru", "es-MX", "es-ES", "tr", "vi",
]);

/** Languages xAI speech to text takes as `language` (else detected). */
const STT_LANGUAGES: ReadonlySet<string> = new Set([
  "ar", "cs", "da", "nl", "en", "fil", "fr", "de", "hi", "id", "it", "ja", "ko", "mk", "ms",
  "fa", "pl", "pt", "ro", "ru", "es", "sv", "th", "tr", "vi",
]);

export function isVoiceModeLanguage(code: unknown): code is string {
  return typeof code === "string" && LANGUAGE_CODES.has(code);
}

/** The TTS `language` for a picked language: itself when xAI speaks it.
 * A French region (`fr-CA`) speaks as `fr`. Anything else is "auto". */
export function ttsLanguage(code: string): string {
  if (TTS_LANGUAGES.has(code)) return code;
  const base = code.split("-")[0]!.toLowerCase();
  if (base === "fr") return "fr";
  return "auto";
}

/** The STT `language` hint for a picked language, or undefined (detect). */
export function sttLanguage(code: string): string | undefined {
  if (code === "auto") return undefined;
  const base = code.split("-")[0]!.toLowerCase();
  return STT_LANGUAGES.has(base) ? base : undefined;
}

/** Languages xAI formats (`format`, inverse text normalization: "deux
 * cents" as 200). It needs a language. */
const FORMAT_LANGUAGES: ReadonlySet<string> = new Set(["en", "fr"]);

/** A BCP-47 tag as a browser reports it (`navigator.language`), or undefined.
 * The page sends it beside the language so the server can read "auto" on a
 * French computer as French; the server keeps only a well formed one. */
export function cleanVoiceLocale(input: unknown): string | undefined {
  if (typeof input !== "string" || input.length > 35) return undefined;
  return /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8}){0,3}$/.test(input) ? input : undefined;
}

/** What the server asks xAI speech to text for: a language and
 * formatting. "auto" on a French locale (fr-CA, fr-FR...) is French with
 * formatting, so a Québec speaker gets the French turn waits and "deux
 * cents" written 200; an explicit language gets formatting where xAI
 * offers it; anything else stays pure detection. */
export function sttRequest(code: string, locale?: string): { language?: string; format: boolean } {
  const language = sttLanguage(code);
  if (language) return { language, format: FORMAT_LANGUAGES.has(language) };
  if (code === "auto" && cleanVoiceLocale(locale)?.split("-")[0]!.toLowerCase() === "fr") return { language: "fr", format: true };
  return { format: false };
}

/** Hesitation sounds xAI writes when asked to keep them (`filler_words`).
 * For uploads (#11385), `any` holds sounds that are a word in no language the
 * app ships or hears; the others are a sound in their own language and a word
 * in another ("um" and "er" in German, "um" in Portuguese, "hum" in English,
 * "heu" in Catalan), so they go only when that language is known. */
const FILLER_WORDS = {
  any: new Set(["euh", "euhm", "uh", "uhm", "erm", "hmm", "mmm"]),
  en: new Set(["um", "umm", "er"]),
  fr: new Set(["heu", "hum"]),
} as const;
/** Also units (millimetre, hectometre): a sound only as "Mm," or "Hm..." at
 * the start of a sentence, which no unit is ever written like. */
const UNIT_FILLERS: ReadonlySet<string> = new Set(["mm", "hm"]);
const WORD_BREAK = "\\s,;:.!?\u2026";
const WORD = new RegExp(`(?<=^|[${WORD_BREAK}])\\p{L}+(?=$|[${WORD_BREAK}])`, "gu");
/** How much text before a sound the rules read: enough for a title, and a
 * long dictation does not get slower with every word. */
const NEAR = 64;
/** What makes a sound after it a name: a title, or an initial ("J. Um"). In
 * English "I." ends a sentence ("So do I. Um, we wait."). */
const NAME_BEFORE = {
  en: /(?:^|\s)(?:(?!I\.)\p{Lu}\.|(?:Mrs?|Ms|Dr|Prof|Rev)\.?|Miss|[Mm]ister|[Dd]octor|[Pp]rofessor)\s+$/u,
  fr: /(?:^|\s)(?:\p{Lu}\.|(?:Mme|Mlle|Me|Dre?|Pre?|Prof)\.?|[Mm]onsieur|[Mm]adame|[Mm]ademoiselle|[Mm]aître|[Dd]octeure?|[Pp]rofesseure?)\s+$/u,
} as const;
/** Certain sounds between a title and the name: "Mr. uh Um". */
const SOUNDS_BEFORE = new RegExp(`(?<=\\s)(?:(?:${[...FILLER_WORDS.any].map((word) => `[${word[0]!.toUpperCase()}${word[0]}]${word.slice(1)}`).join("|")})\\s+)+$`, "u");
const PRONOUN_I = /^I(?:['’](?:m|d|ll|ve))?(?=$|[\s,;:.!?…])/;

const isAcronym = (word: string) => /^\p{Lu}+$/u.test(word);

/** One word in its segment: does it open the segment or a sentence, does it
 * have a capital (its own, or one handed on by the sound removed just before),
 * the word as it was heard, and the raw text around it: `heard` and `rest` of
 * its segment, `spoken` before it across the segments. */
interface SegmentView { opens: boolean; capital: boolean; spoken: string; heard: string; raw: string; rest: string }

function isFiller(word: string, language: string | undefined, segment: SegmentView): boolean {
  // an acronym ("the ER")
  if (isAcronym(word)) return false;
  const lower = word.toLowerCase();
  if (FILLER_WORDS.any.has(lower)) return true;
  // a number and its unit ("5 mm", "5 um") are heard together
  const measured = /\p{N}\s*$/u.test(segment.heard);
  if (UNIT_FILLERS.has(lower)) return segment.capital && !measured && segment.opens && /^(?:$|[,.\u2026])/.test(segment.rest);
  if (language !== "en" && language !== "fr") return false;
  if (!(FILLER_WORDS[language] as ReadonlySet<string>).has(lower)) return false;
  // a capital handed on by a removed sound says nothing of this one
  if (segment.raw === lower) return !measured;
  // The recognizer capitalizes the start of a segment and of a sentence. A
  // capital anywhere else is a name. At a start, only the words around tell.
  return segment.opens && !NAME_BEFORE[language].test(segment.spoken.replace(SOUNDS_BEFORE, "")) && !startsName(segment.rest, language);
}

/** The next word of the same segment can be the rest of a name: a capital, no
 * punctuation between, and neither English "I" nor one more hesitation. */
function startsName(after: string, language: "en" | "fr"): boolean {
  const next = /^\s+(?=\p{Lu})/u.exec(after);
  if (!next) return false;
  const rest = after.slice(next[0].length);
  if (PRONOUN_I.test(rest)) return false;
  const word = /^\p{L}+(?=$|[\s,;:.!?\u2026])/u.exec(rest)?.[0];
  if (!word || isAcronym(word)) return true;
  const lower = word.toLowerCase();
  return !(FILLER_WORDS.any.has(lower) || UNIT_FILLERS.has(lower) || (FILLER_WORDS[language] as ReadonlySet<string>).has(lower));
}

function opensSentence(before: string): boolean {
  return /(?:^|[.!?\u2026]|\n)\s*$/.test(before);
}

const ALL_FILLERS = [...FILLER_WORDS.any, ...FILLER_WORDS.en, ...FILLER_WORDS.fr, ...UNIT_FILLERS];
/** What comes next, over any more hesitations: a number, or nothing yet. */
const MORE_SOUNDS = `^(?:[\\s,;:\u2026]*(?:${ALL_FILLERS.join("|")})(?=$|[${WORD_BREAK}]))*[\\s,;:\u2026]*`;
const NUMBER_NEXT = new RegExp(`${MORE_SOUNDS}\\p{N}`, "iu");
const NOTHING_NEXT = new RegExp(`${MORE_SOUNDS}$`, "iu");

/** The text around one removed sound, joined with clean punctuation. `open`:
 * more words may come, so a comma already shown is not taken back for them. */
function closeGap(before: string, after: string, capital: boolean, pauseAtBoundary: boolean, open: boolean): { before: string; after: string } {
  const opens = opensSentence(before);
  if (opens) {
    // its own punctuation goes with it, and it hands its capital on
    const rest = after.replace(/^\s*[,;:.!?\u2026]+/, "").trimStart();
    return { before, after: capital ? rest.replace(/^\p{Ll}(?!\p{Ll}*\p{Lu})/u, (letter) => letter.toUpperCase()) : rest };
  }
  // its own comma, or the pause it trails into while the sentence goes on
  // (a lone chunk "Um." has a period of its own)
  const pause = pauseAtBoundary || /^\s*(?:\.+|…)(?=\s*\p{Ll})/u.test(after);
  const rest = after.replace(pause ? /^\s*(?:\.+|…)/ : /^\s*[,;:]+/, "");
  const left = before.trimEnd();
  const ownComma = /^\s*,/.test(after);
  // One comma stays between two numbers, whichever side of the sound it was.
  const numbers = NUMBER_NEXT.test(rest)
    ? /\p{N},$/u.test(left) || (ownComma && /\p{N}$/u.test(left))
    : open && /\p{N},$/u.test(left) && NOTHING_NEXT.test(rest);
  if (numbers) return { before: `${left.replace(/,$/, "")}, `, after: rest.trimStart() };
  // Elsewhere a comma or trailing pause pairs with the preceding comma.
  const paired = left.endsWith(",") && (pause || ownComma);
  const kept = paired ? left.slice(0, -1).trimEnd() : left;
  // a sentence that ends here leaves no comma behind: "Tu viens, euh?"
  if ((!open && !rest.trim()) || /^\s*[.!?\u2026]/.test(rest)) return { before: kept.replace(/[\s,;:]+$/, ""), after: rest };
  const gap = /\s+$/.exec(before)?.[0] ?? /^\s+/.exec(rest)?.[0] ?? (paired ? " " : "");
  return { before: kept + gap, after: rest.trimStart() };
}

/** Remove hesitation sounds from dictated or uploaded text.
 * `language` is the one spoken (`heardLanguage`), undefined when not known for
 * certain: only sounds that are a word nowhere are removed then. */
export function stripUploadFillers(text: string, language?: string): string {
  return stripDictationFillers([{ text, language }]);
}

export interface DictationSegment { text: string; language?: string }

/** Rebuild only this utterance. The remaining suffix locates each word
 * in the raw segments even after removing punctuation to its left.
 * `open`: a partial, more words may follow the last segment. */
export function stripDictationFillers(parts: readonly DictationSegment[], open = false): string {
  const words = parts.map((part) => part.text.trim());
  const raw = words.join(" ");
  let before = "";
  let after = raw;
  // A single period before a lowercase continuation can still end the
  // sentence if every word after it turns out to be a hesitation.
  let pendingPeriod: number | undefined;
  let index = 0;
  let start = 0;
  // where the kept words of the current segment begin in `whole`
  let keptFrom = 0;
  // what the sound just removed from the current segment hands on
  let gone: { opens: boolean; capital: boolean } | undefined;
  for (;;) {
    const whole = before + after;
    WORD.lastIndex = before.length;
    let found: RegExpExecArray | null;
    let starts = false;
    let segment: SegmentView = { opens: false, capital: false, spoken: "", heard: "", raw: "", rest: "" };
    while ((found = WORD.exec(whole))) {
      const offset = raw.length - whole.length + found.index;
      while (index < parts.length - 1 && offset >= start + words[index]!.length) {
        start += words[index++]!.length + 1;
        keptFrom = whole.length - raw.length + start;
        gone = undefined;
      }
      if (!ALL_FILLERS.includes(found[0].toLowerCase())) continue;
      // right after it, whatever punctuation it left ("Uh? hm")
      const next = gone && !/[\p{L}\p{N}]/u.test(whole.slice(before.length, found.index)) ? gone : undefined;
      const word = raw.slice(offset, offset + found[0].length);
      starts = found.index <= keptFrom;
      segment = {
        opens: starts || next?.opens === true || opensSentence(whole.slice(Math.max(0, found.index - NEAR), found.index)),
        capital: word !== word.toLowerCase() || next?.capital === true,
        spoken: raw.slice(Math.max(0, offset - NEAR), offset),
        heard: raw.slice(Math.max(start, offset - NEAR), offset),
        raw: word,
        rest: raw.slice(offset + found[0].length, start + words[index]!.length),
      };
      if (isFiller(found[0], parts[index]?.language, segment)) break;
    }
    if (!found) {
      const result = whole.trim();
      if (pendingPeriod === undefined) return result;
      const end = result.replace(/[\s,;:]+$/, "");
      return end.length === pendingPeriod ? end + "." : result;
    }
    const tail = whole.slice(WORD.lastIndex);
    // A capital on the next chunk need not mean a new sentence.
    const pauseAtBoundary = /^(?:\.{2,}|…)$/.test(segment.rest) && /^\s+\p{Lu}/u.test(tail.slice(segment.rest.length));
    const cut = Math.max(0, found.index - NEAR);
    const capital = found[0] !== found[0].toLowerCase();
    // its period can go with it, and what follows still opens a sentence
    const ends = /^\s*[.!?\u2026]/.test(segment.rest) && !(!segment.capital && /^\s*(?:\.{2,}|\u2026)\s*\p{Ll}/u.test(segment.rest));
    gone = { opens: segment.opens || ends, capital: segment.capital && segment.opens };
    const joined = closeGap(whole.slice(cut, found.index), tail, capital, pauseAtBoundary, open);
    before = whole.slice(0, cut) + joined.before;
    if (/^\.\s*\p{Ll}/u.test(tail) && !opensSentence(whole.slice(cut, found.index))) pendingPeriod = before.replace(/[\s,;:]+$/, "").length;
    after = joined.after;
    keptFrom = starts ? before.length : Math.min(keptFrom, before.length);
  }
}

/** Upload providers can return a locale tag or an English language name. */
export function transcriptLanguage(value: unknown): string | undefined {
  const tag = cleanVoiceLocale(value);
  if (tag || typeof value !== "string") return tag;
  const name = value.trim().toLowerCase();
  return VOICE_MODE_LANGUAGES.find(({ code, label }) =>
    code !== "auto" && label.split(" (")[0]!.toLowerCase() === name)?.code.split("-")[0];
}

/** The language of heard words when it is certain, else undefined: the one the
 * person picked, the one speech to text was asked for ("auto" on a French
 * computer, `sttRequest`), or the one the provider announced. A provider that
 * announces another language than the one picked leaves it unknown. */
export function heardLanguage(source: { picked?: string; locale?: string; announced?: string }): string | undefined {
  const base = (tag: string | undefined) => cleanVoiceLocale(tag)?.split("-")[0]!.toLowerCase();
  const picked = source.picked ?? "auto";
  const asked = picked === "auto" ? sttRequest(picked, source.locale).language : base(picked);
  const announced = base(transcriptLanguage(source.announced));
  return asked && announced && asked !== announced ? undefined : asked ?? announced;
}

// Calls and meetings keep their existing language-independent filter.
const FILLER = new RegExp(`(^|[\\s,;.!?\u2026])(?:${ALL_FILLERS.join("|")})(?:[.\u2026]+|,)?(?=$|[\\s,;.!?\u2026])`, "giu");

/** The words without hesitation sounds: what a bot reads of a turn. The
 * turn detector still sees them (a trailing "euh" is a person thinking). */
export function stripFillers(text: string): string {
  const trimmed = text.trim();
  let out = trimmed;
  // twice: "euh euh" overlaps the separator the first match took
  for (let i = 0; i < 2; i++) out = out.replace(FILLER, "$1");
  out = out.replace(/\s+([,;.!?\u2026])/g, "$1").replace(/(^|\s)[,;]+(?=\s|$)/g, "$1").replace(/\s{2,}/g, " ").replace(/^[\s,;.\u2026]+/, "").trim();
  // a line that started with a capital keeps one
  if (out && /^\p{Lu}/u.test(trimmed) && !/^\p{Lu}/u.test(out)) out = out[0]!.toUpperCase() + out.slice(1);
  return out;
}

export interface VoiceModeSettings {
  /** Dictation and voice notes omit hesitations unless explicitly disabled. */
  removeFillers?: boolean;
  /** An xAI voice id; "" is Not set (falls back to ara on the wire). */
  voice: string;
  speed: number;
  language: string;
  /** Who speaks and who hears (shared/voice-providers.ts, 2026-10-29).
   * Absent is "auto". */
  tts?: VoiceTtsChoice;
  stt?: VoiceSttChoice;
  /** D-20261215-007: the provider tried right after the primary (this
   * computer, a server or a vendor). Absent is no backup. */
  ttsBackup?: VoiceTtsProvider;
  sttBackup?: VoiceSttProvider;
  /** The voice picked for OpenAI and ElevenLabs (xAI's is `voice`). */
  voices?: ProviderVoices;
  /** A bot's own providers and voices, for this person (Edit bot > Voice). */
  bots?: Record<string, BotVoiceChoice>;
}

/** Default voice is ara when the xAI catalogue applies (reference voice UX). */
export const DEFAULT_VOICE_MODE_SETTINGS: VoiceModeSettings = { voice: "ara", speed: 1, language: "auto" };

/** One-time seed for an installation's older voice choice. A saved personal
 * preference always wins. Keys stay in the provider store. */
export function installedVoiceSettings(tts: { provider?: string; voice?: string } | undefined, bots: ReadonlyArray<{ id: string; voice?: string }> = []): VoiceModeSettings {
  const provider = isVoiceTtsProvider(tts?.provider) ? tts.provider : "elevenlabs";
  const voices = tts?.voice && isProviderVoiceId(provider, tts.voice) ? { [provider]: tts.voice } : {};
  return cleanVoiceModeSettings({
    ...DEFAULT_VOICE_MODE_SETTINGS, tts: provider,
    ...(provider === "xai" ? { voice: voices.xai ?? "" } : { voices }),
    bots: Object.fromEntries(bots.filter((bot) => bot.voice && isProviderVoiceId(provider, bot.voice)).map((bot) => [bot.id, { tts: provider, voices: { [provider]: bot.voice } }])),
  });
}

/** The voice set on a bot's record (Bot > Voice), with the provider whose
 * catalogue it belongs to: the installation's (changing it clears them). */
export interface BotOwnVoice {
  provider: VoiceTtsProvider;
  voice: string;
}

/** The preference a bot speaks by for someone who hears it (#9673): the
 * listener's, with the bot's voice in place of the listener's default. In
 * order: what the listener picked for this bot, what its owner picked for
 * it, the voice on the bot, the owner's default. Which provider speaks
 * stays the listener's: their keys pay for it. Both preferences are raw or
 * parsed, and the answer is what `effectiveVoiceChoice` reads. */
export function inheritedVoicePreference(listener: unknown, owner: unknown, botId: string, botVoice?: BotOwnVoice): VoiceModeSettings {
  const mine = cleanVoiceModeSettings(parsedPreference(listener));
  const theirs = cleanVoiceModeSettings(parsedPreference(owner));
  const voices: ProviderVoices = {
    ...effectiveVoiceChoice(theirs).voices,
    ...(botVoice && isProviderVoiceId(botVoice.provider, botVoice.voice) ? { [botVoice.provider]: botVoice.voice } : {}),
    ...theirs.bots?.[botId]?.voices,
    ...mine.bots?.[botId]?.voices,
  };
  const { voices: _default, bots, ...rest } = mine;
  const { [botId]: own, ...others } = bots ?? {};
  // this bot first: a full list of per-bot choices drops its last entries
  return { ...rest, voice: "", bots: { [botId]: { ...own, voices }, ...others } };
}

function parsedPreference(preference: unknown): unknown {
  if (typeof preference !== "string") return preference;
  try { return JSON.parse(preference) as unknown; } catch { return null; }
}

/** A voice id as xAI lists them (GET /v1/tts/voices): short and plain. */
export const VOICE_ID = /^[\w.-]{1,64}$/;

/** Keep what is valid, default the rest. Never throws. */
export function cleanVoiceModeSettings(input: unknown): VoiceModeSettings {
  const record = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  const voice = typeof record.voice === "string" && (record.voice === "" || VOICE_ID.test(record.voice)) ? record.voice : DEFAULT_VOICE_MODE_SETTINGS.voice;
  const speed = typeof record.speed === "number" && Number.isFinite(record.speed) && record.speed >= VOICE_MODE_MIN_SPEED && record.speed <= VOICE_MODE_MAX_SPEED
    ? record.speed
    : DEFAULT_VOICE_MODE_SETTINGS.speed;
  const language = isVoiceModeLanguage(record.language) ? record.language : DEFAULT_VOICE_MODE_SETTINGS.language;
  const tts = cleanTtsChoice(record.tts);
  const stt = cleanSttChoice(record.stt);
  const voices = cleanProviderVoices(record.voices);
  const bots = cleanBotVoiceChoices(record.bots);
  const ttsBackup = cleanTtsBackup(record.ttsBackup);
  const sttBackup = cleanSttBackup(record.sttBackup);
  // "auto" is the default: kept out, so an untouched preference stays as it was
  return {
    voice, speed, language,
    ...(record.removeFillers === false ? { removeFillers: false } : {}),
    ...(tts && tts !== "auto" ? { tts } : {}),
    ...(stt && stt !== "auto" ? { stt } : {}),
    ...(ttsBackup ? { ttsBackup } : {}),
    ...(sttBackup ? { sttBackup } : {}),
    ...(voices ? { voices } : {}),
    ...(bots ? { bots } : {}),
  };
}

/** A bot's effective voice for its owner (#4087): what a bot's console page
 * answers as `bot.speech`, so a phone line speaks with the voice set on the
 * bot. Every field is left out when empty: no xAI voice chosen (xAI's
 * default), the provider's default voice, or a language set to `auto`. */
export interface BotSpeech {
  /** the xAI realtime voice of the bot's effective choice (`voices.xai`) */
  xaiVoice?: string;
  /** the provider the bot speaks with: under "auto", the one the server
   * resolves for the owner (#4231), xAI when none is known */
  provider?: VoiceTtsProvider;
  /** that provider's voice id */
  voice?: string;
  /** the bot's voice language, else its owner's: a short code */
  language?: string;
  /** #4236: the bot's voice speed, else the person's (left out at 1) */
  speed?: number;
  /** #4236: the bot's persona and instructions text, line breaks kept, at
   * most BOT_SPEECH_PERSONA_MAX characters (left out when empty) */
  persona?: string;
}

/** The phone side cuts a persona text at 4000 characters too. */
export const BOT_SPEECH_PERSONA_MAX = 4_000;

const validSpeed = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= VOICE_MODE_MIN_SPEED && value <= VOICE_MODE_MAX_SPEED;

/** A persona text, line breaks kept, cut at `max` characters, never inside a character pair. */
function cappedPersona(text: unknown, max: number): string {
  if (typeof text !== "string") return "";
  const trimmed = text.replace(/\r\n?/g, "\n").trim();
  if (trimmed.length <= max) return trimmed;
  const last = trimmed.charCodeAt(max - 1);
  return trimmed.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max).trimEnd();
}

/** `preference` is the owner's saved preference (VOICE_MODE_STORAGE_KEY, raw
 * or parsed), `botLanguage` the bot's own voice language (bot-profile.ts
 * `voiceLanguage`), which wins over the person's. The same rules as the
 * desktop (effectiveVoiceChoice, spokenVoice). #4236: with `bot`, its own
 * voice speed (`voiceSpeed`, which wins over the person's `speed`) and its
 * persona and instructions text (`soul`). #4231: `autoProvider` is the
 * provider the server resolves for the owner under "auto" (what the voice
 * providers route answers as `tts`), the one the app speaks with. */
export function botSpeech(
  preference: unknown,
  botId: string,
  botLanguage?: string,
  bot?: { voiceSpeed?: unknown; persona?: unknown },
  autoProvider?: VoiceTtsProvider,
): BotSpeech {
  let parsed = preference;
  if (typeof preference === "string") {
    try { parsed = JSON.parse(preference); } catch { parsed = null; }
  }
  const settings = cleanVoiceModeSettings(parsed);
  const choice = effectiveVoiceChoice(settings, botId);
  // under "auto" the app speaks with the provider the server resolves for
  // its person (useVoicePicker), and saves the bot's voice under it
  const auto = choice.tts === "auto" && isVoiceTtsProvider(autoProvider) ? autoProvider : undefined;
  const { provider, voice } = auto ? { provider: auto, voice: choice.voices[auto] ?? "" } : spokenVoice(choice);
  const xaiVoice = choice.voices.xai;
  const language = botLanguage !== undefined && isVoiceModeLanguage(botLanguage) ? botLanguage : settings.language;
  const speed = bot ? (validSpeed(bot.voiceSpeed) ? bot.voiceSpeed : settings.speed) : 1;
  const persona = bot ? cappedPersona(bot.persona, BOT_SPEECH_PERSONA_MAX) : "";
  return {
    ...(xaiVoice ? { xaiVoice } : {}),
    provider,
    ...(voice ? { voice } : {}),
    ...(language && language !== "auto" ? { language } : {}),
    ...(speed !== 1 ? { speed } : {}),
    ...(persona ? { persona } : {}),
  };
}

/** Why voice mode cannot run for this person: no xAI key serves them, or
 * their own access is turned off. */
export type VoiceModeRefusalCause = "no_credentials" | "payer_disabled" | "perspicax_unreachable" | "server_engine_not_allowed" | "act_as_personal_refused" | "confirm_paid_key" | "personal_keys_disabled";

/** The id a person sheet's `sagax_server_engines` uses for voice mode on the
 * organization's xAI key (2026-10-16). */
export const VOICE_SERVER_ENGINE = "xaiVoice";
export const ELEVENLABS_VOICE_SERVER_ENGINE = "elevenlabsVoice";
export const FISH_VOICE_SERVER_ENGINE = "fishVoice";

/** Who pays for the voice: the person's own xAI key (in Perspicax), the
 * organization (its Grok account or its key, Settings > Connections), or,
 * on a solo server, the server's key. */
export type VoiceModeVia = "speaker-key" | "org-key" | "server";

/** Where a credential comes from (server/voice/voice-keys.ts, 2026-10-28): the person's
 * connected Grok account, their own voice key saved in Sagax (My voice keys),
 * their own xAI key in Perspicax, the organization's Grok account (#5200:
 * the sign-in the organization named in Perspicax), the organization's
 * key, or a solo server's key. `computer` (#6100, D-20261130-013): this
 * person's own machine, or one it is shared with, which pays nothing and is no
 * one's key - the chain reads it as a credential, the voice pages never name it
 * as a key. */
export type VoiceKeySource = "grok-account" | "voice-key" | "perspicax-key" | "org-account" | "org-key" | "server" | "computer";

/** Why xAI failed a voice request, as the server sorted it
 * (server/tts/grok.ts grokVoiceFailure): the key was rejected (`key`), no
 * credits (`quota`), rate limited (`busy`), unreachable or failing
 * (`down`), an unknown voice (`voice`), anything else (`other`). */
export type VoiceProviderFailure = "key" | "quota" | "busy" | "down" | "voice" | "other";

/** A key as the page may know it: its source and its last four characters
 * (as My voice keys shows them), never more. */
export interface VoiceKeyInfo {
  source: VoiceKeySource;
  last4: string | null;
  /** whose key: xAI when absent (an older server) */
  provider?: VoiceProviderId;
  /** The catalog label of a named server. */
  providerLabel?: string;
}

/** One key of the person's, with what xAI refused it for lately, if anything. */
export interface VoiceKeyState extends VoiceKeyInfo {
  refused?: VoiceProviderFailure;
}

export interface VoiceModeStatus {
  /** An eligible speech provider can synthesize reply clips independently of calls. */
  readAloud?: true;
  provider: "xai";
  available: boolean;
  /** Available statuses explicitly say whether the person can start an xAI
   * realtime call. An older server may omit the field. */
  realtime?: boolean;
  /** The server runs the full-duplex call path (it admits a turn sent on
   * the words heard so far and replaces it when they change). Absent when
   * it does not, and on an older server: the page then never sends one. */
  duplex?: boolean;
  /** An organization server: voice mode is the only call there (no
   * dictation helper, no "This computer"), so the client never falls back
   * on the legacy call gate. */
  organization?: boolean;
  via?: VoiceModeVia;
  /** the key the next request starts with */
  key?: VoiceKeyInfo;
  /** every key that may serve this person, in order, with the refusals
   * xAI gave lately (a refused key is tried last) */
  keys?: VoiceKeyState[];
  /** For the speaker only (the access card's audience); `admin` adds the
   * organization's key hint, as on every access card. */
  refusal?: { cause: VoiceModeRefusalCause; admin?: true; keysUrl?: string; error?: string; confirm?: { from: string; to: string; form: string; via: string; aspect: string } };
  /** The providers this person has a usable key for, in the default order
   * (2026-10-29). Only these are offered in the settings. */
  providers?: { tts: VoiceTtsProvider[]; stt: VoiceSttProvider[]; labels?: Partial<Record<VoiceProviderId, string>> };
  /** The provider the next request starts with, for this bot and person. */
  tts?: VoiceTtsProvider;
  stt?: VoiceSttProvider;
  /** What the person picked for this bot, as this answer read it. Absent on
   * an older server, which answers no `call` either. */
  chosen?: { tts: VoiceTtsChoice; stt: VoiceSttChoice };
  /** How a call runs with that choice (shared/voice-call-route.ts), for the
   * clients that follow the server's verdict. Absent: no call can run. */
  call?: CallVoiceRoute;
}
