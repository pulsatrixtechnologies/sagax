// The language of one voice call (D-20261208-002).
//
// Measured before the fix: a call turn told the model to speak the language
// of the last message, and to keep its persona. A short line such as
// "OK, 3:30" has no language (textLanguage returns null). A later line that
// only adds a title, "Open the ticket titled Bilan de la reunion", classifies
// as French on the stopwords "de" and "la". The call brain still sent the
// French persona and the French lines recalled from the conversation, and
// the per-turn mark carried no language at all. The model then answered in
// French. "switch to English" is also too short for that classifier.
//
// The call keeps one language: the first line long enough to classify, or an
// explicit ask. A later short line, a title, the persona and recalled context
// do not change it. The next call is a new session and starts over.
import { textLanguage } from "../../shared/looks-french.ts";

export type SpokenLanguage = "fr" | "en";

const SWITCH_VERB = "parle(?:-moi|-nous)?|parler|parlez(?:-moi)?|reponds(?:-moi)?|repondre|passe|passer|change|changer|switch|speak|talk|answer|reply";
const FILLER = "me|moi|nous|us|the|your|language|langue|now|please|pour|to";
const PREP = "en|in|to|au|aux|a";
const LANGUAGE_WORD = "francais|french|anglais|english";
const EXPLICIT_ASK = new RegExp(
  `\\b(?:${SWITCH_VERB})\\b(?:\\s+(?:${FILLER}))*\\s+(?:${PREP})\\s+(?:l'|le\\s+|la\\s+|the\\s+)?(${LANGUAGE_WORD})\\b`,
  "i",
);
const BARE_ASK = /^(?:please\s+|s'il te plait\s+|stp\s+)?(?:en\s+|in\s+)?(francais|french|anglais|english)(?:\s+please|\s+s'il te plait|\s+stp|\s+maintenant|\s+now)?$/i;

function fold(text: string): string {
  return text.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[‘’]/g, "'");
}

function codeOf(word: string): SpokenLanguage {
  return word === "francais" || word === "french" ? "fr" : "en";
}

/** An explicit ask to speak another language. A title or a name in the
 * other language is not one: it has no switch verb. */
export function explicitCallLanguage(text: string): SpokenLanguage | null {
  const folded = fold(text).replace(/\s+/g, " ").trim();
  if (!folded) return null;
  const bare = folded.match(BARE_ASK);
  if (bare?.[1]) return codeOf(bare[1]);
  const asked = folded.match(EXPLICIT_ASK);
  return asked?.[1] ? codeOf(asked[1]) : null;
}

export interface CallLanguageSettle {
  /** The language the call answers in after this line, when one is known. */
  language: string | undefined;
  /** True once the person's own words have chosen it. */
  fromSpeech: boolean;
}

/** The call's language after this line. An explicit ask wins. Until the
 * person's words have chosen, the first line long enough to classify
 * chooses. A line too short to classify changes nothing. After that, only
 * an explicit ask changes it. */
export function settleCallLanguage(locked: string | undefined, fromSpeech: boolean, text: string): CallLanguageSettle {
  const asked = explicitCallLanguage(text);
  if (asked) return { language: asked, fromSpeech: true };
  if (fromSpeech && locked && locked !== "auto") return { language: locked, fromSpeech: true };
  const said = textLanguage(text);
  if (said) return { language: said, fromSpeech: true };
  const kept = locked && locked !== "auto" ? locked : undefined;
  return { language: kept, fromSpeech };
}

const NOT_CHOSEN =
  "The call's language is not chosen yet. A line too short to classify does not set it. Do not switch language because of this line, a name, a title, the language you usually write in, or anything recalled.";

/** The firm language line of a call turn. `label` is the language's name
 * ("French"), absent until the call has one. */
export function callLanguageClause(label: string | null | undefined): string {
  const name = label?.trim();
  if (!name) return NOT_CHOSEN;
  return `Reply in ${name} for the rest of this call (their call is set to ${name}). A short line, a name or a title in another language, the language you usually write in, and anything recalled from earlier do not change it. Change only when they explicitly ask to speak another language, then stay with that one. This replaces following the language of their latest message.`;
}
