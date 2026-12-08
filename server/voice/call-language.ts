// The first identifiable sentence chooses the call's reply language.
import { VOICE_MODE_LANGUAGES } from "../../shared/voice-mode.ts";
import { textLanguage } from "../../shared/looks-french.ts";

function foldCallText(text: string): string {
  return text.toLowerCase().normalize("NFD").replace(/\p{Mark}/gu, "").replace(/[‘’]/gu, "'").replace(/\s+/gu, " ").trim();
}

function voiceLanguageCode(base: string, hint?: string): string | undefined {
  return VOICE_MODE_LANGUAGES.find(({ code }) => code === hint && code.split("-")[0] === base)?.code
    ?? VOICE_MODE_LANGUAGES.find(({ code }) => code.split("-")[0] === base)?.code;
}


const languageNames = new Map<string, string>();
const voiceLanguages = VOICE_MODE_LANGUAGES.filter(({ code }) => code !== "auto");
for (const { code, label } of voiceLanguages) {
  const base = code.split("-")[0]!;
  for (const locale of ["en", "fr", code]) {
    const names = new Intl.DisplayNames(locale, { type: "language" });
    languageNames.set(foldCallText(names.of(base) ?? base), base);
    if (code !== base) {
      const regional = foldCallText(names.of(code) ?? label);
      if (regional !== foldCallText(names.of(base) ?? base)) languageNames.set(regional, code);
    }
  }
  languageNames.set(foldCallText(label), code);
}

const ENGLISH_ASK = /^(?:please,? )?(?:(?:(?:could|can|would|will) (?:you|we)(?: please)? |(?:i (?:want|need|would like) you to) |let's )?(?:switch (?:the (?:call|language) )?to |(?:speak|talk|answer|reply|respond)(?: (?:to )?(?:me|us))? (?:in )?)|would you mind (?:speaking|answering|replying)(?: in)? |in )?/;
const FRENCH_ASK = /^(?:s'il (?:te|vous) plait,? |stp,? )?(?:(?:(?:peux|pourrais|pouvez|pourriez)[ -](?:tu|vous) |(?:est-ce que (?:tu peux|vous pouvez) )|(?:je (?:veux|voudrais) que tu) )?(?:(?:me )?(?:parle[rz]?|repond(?:s|re|ez|es)?)(?:[ -](?:moi|nous))? (?:en )?|(?:passe[rz]?|change[rz]?|bascul(?:e|er|ez)) (?:en |a ))|en )?/;
const SPANISH_ASK = /^(?:por favor,? )?(?:(?:(?:puedes|podrias) )?(?:(?:habla[rs]?|responde[r]?) (?:en )?|cambia[r]? (?:a |al ))|en )?/;
const GERMAN_ASK = /^(?:bitte,? )?(?:(?:kannst du(?: bitte)? )?(?:auf |(?:sprich|spreche[n]?|antworte|antworten) (?:auf )?)|wechsel(?:e|n)? (?:zu |auf ))?/;

for (const [name, code] of [["ingles", "en"], ["frances", "fr"], ["aleman", "de"], ["englisch", "en"], ["franzosisch", "fr"], ["spanisch", "es"]] as const) {
  languageNames.set(name, code);
}

/** Whole utterances only, so quoted commands, titles and negations cannot switch the call. */
export function explicitCallLanguage(text: string, hint?: string): string | null {
  const request = foldCallText(text).replace(/^[¿¡]+|[.!?。！？]+$/gu, "").trim()
    .replace(/,? (?:now|please|from now on|maintenant|s'il (?:te|vous) plait|stp|por favor|bitte)$/u, "")
    .replace(/ (?:sprechen|antworten|reden)$/u, "");
  for (const prefix of [ENGLISH_ASK, FRENCH_ASK, SPANISH_ASK, GERMAN_ASK]) {
    const named = languageNames.get(request.replace(prefix, "").replace(/^(?:l'|le |la |the )/u, ""));
    if (named) return named.includes("-") ? named : voiceLanguageCode(named, hint) ?? null;
  }
  return null;
}

export interface CallLanguageSettle {
  language: string | undefined;
  fromSpeech: boolean;
}

export function settleCallLanguage(locked: string | undefined, fromSpeech: boolean, text: string): CallLanguageSettle {
  const asked = explicitCallLanguage(text, locked);
  if (asked) return { language: asked, fromSpeech: true };
  if (fromSpeech) return { language: locked, fromSpeech };
  const said = textLanguage(text);
  return said ? { language: said, fromSpeech: true } : { language: locked === "auto" ? undefined : locked, fromSpeech };
}

const NOT_CHOSEN =
  "The call's language is not chosen yet. A line too short to classify does not set it. Do not switch language because of this line, a name, a title, the language you usually write in, or anything recalled.";

/** The firm language line of a call turn. `label` is the language's name
 * ("French"), absent until the call has one. */
export function callLanguageClause(label: string | null | undefined): string {
  const name = label?.trim();
  if (!name) return NOT_CHOSEN;
  return `Reply in ${name} for the rest of this call (their call is set to ${name}). A short line, a name or a title in another language, the language you usually write in, and anything recalled from earlier do not change it. The call updates this instruction when the person asks to switch languages. Follow the language named here for this reply.`;
}
