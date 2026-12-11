// The sentences a provider of the person's own catalog (their computer, a
// compatible model server) gives when speech or transcription fails there
// (#6101). The adapters write these English words (openai-voice.ts,
// openai-stt.ts) and the failure sorting reads them (grok.ts
// grokVoiceFailure); a person reads them in their language from the app's
// catalogs (src/locales) through the server's one way of saying a line
// (server/people/person-words.ts), never a second table.
import { COMPUTER_REFUSED_KEY } from "../../shared/desktop-local-models.ts";
import { personWord, type PersonLanguage } from "../people/person-words.ts";

const WORDS = {
  credits: ["The selected provider needs credits to generate speech.", "voiceProviders.error.credits"],
  key: ["The selected provider rejected the key or its permissions. Check its connection in Settings > Account > Connected accounts.", "voiceProviders.error.key"],
  busy: ["The selected provider is rate-limiting speech. Wait a moment and try again.", "voiceProviders.error.busy"],
  voice: ["The selected provider could not find that voice. Pick another voice in Settings > Bot > Voice.", "voiceProviders.error.voice"],
  defaulted: ["The selected voice is no longer available. The speech server used its default voice.", "voiceProviders.defaulted"],
  down: ["The selected provider is not reachable (HTTP {status}). Try again later.", "voiceProviders.error.down"],
  failed: ["The selected provider failed (HTTP {status}). Try again later.", "voiceProviders.error.failed"],
  timedOut: ["The selected provider timed out. Try again.", "voiceProviders.error.timedOut"],
  unreachable: ["The selected provider is not reachable. Check its connection.", "voiceProviders.error.unreachable"],
  invalidTranscript: ["The selected provider returned an invalid transcript.", "voiceProviders.error.invalidTranscript"],
  emptyAudio: ["The selected provider returned empty audio.", "voiceProviders.error.emptyAudio"],
  unsupportedPcm: ["The selected provider returned unsupported PCM audio.", "voiceProviders.error.unsupportedPcm"],
  incompletePcm: ["The selected provider returned an incomplete PCM sample.", "voiceProviders.error.incompletePcm"],
  notPcm: ["The selected provider did not return PCM or WAV audio.", "voiceProviders.error.notPcm"],
  unexpectedAudio: ["The selected provider returned an unexpected audio format.", "voiceProviders.error.unexpectedAudio"],
  declined: ["The use of this computer was refused. Nothing ran.", COMPUTER_REFUSED_KEY],
  computerUnavailable: ["The selected computer is unavailable for transcription. Check it in Settings > Account > Connected accounts.", "voiceProviders.error.computerUnavailable"],
  serverUnavailable: ["The selected server is unavailable for transcription. Check it in Settings > Account > Connected accounts.", "voiceProviders.error.serverUnavailable"],
} as const satisfies Record<string, readonly [string, string]>;

export type CatalogVoiceWord = keyof typeof WORDS;

const fill = (text: string, vars?: Readonly<Record<string, string | number>>) =>
  vars ? text.replace(/\{(\w+)\}/g, (match, name: string) => (name in vars ? String(vars[name]) : match)) : text;

/** The English line an adapter throws (the catalogs' English source). */
export function catalogVoiceWord(word: CatalogVoiceWord, vars?: Readonly<Record<string, string | number>>): string {
  return fill(WORDS[word][0], vars);
}

const PATTERNS = (Object.keys(WORDS) as CatalogVoiceWord[]).map((word) => {
  const names: string[] = [];
  const source = WORDS[word][0].split(/(\{\w+\})/).map((part) => {
    const name = /^\{(\w+)\}$/.exec(part)?.[1];
    if (name) { names.push(name); return "(\\d{3})"; }
    return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }).join("");
  return { word, names, pattern: new RegExp(`^${source}$`) };
});

/** One line in the reader's language. */
export function catalogVoiceIn(word: CatalogVoiceWord, language: PersonLanguage): string {
  return personWord(language, WORDS[word][1]);
}

/** One of these lines in the reader's language, or null for any other words. */
export function catalogVoiceSentence(text: string, language: PersonLanguage): string | null {
  const words = text.trim();
  for (const { word, names, pattern } of PATTERNS) {
    const match = pattern.exec(words);
    if (!match) continue;
    const vars = Object.fromEntries(names.map((name, index) => [name, match[index + 1]!]));
    return personWord(language, WORDS[word][1], vars);
  }
  return null;
}
