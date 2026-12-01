// Dream (planDream) only promotes and archives existing notebook lines; it
// never invents facts from chats. Keep-what-the-person-said (with a quote)
// and tomorrow-type date anchoring land in capture instead.
import { statedInConversation, type Candidate, type CaptureTurn } from "./memory-capture.ts";
import { redactSecretsInText } from "../redact.ts";
import { memoryDate } from "../workspace/workspace.ts";

const LOCATION = /https?:\/\/[^\s<>[\]()]+|(?:~\/|(?<![\p{L}\p{N}])\/[\p{L}_.]|[A-Za-z]:\\)[^\s<>[\](),;]*/gu;
const NUMBER = /\p{N}+(?:[.,:/-]\p{N}+)*%?/gu;
const RELATIVE = /(?<!\p{L})(today|yesterday|tomorrow|dziś|dzisiaj|wczoraj|jutro)(?!\p{L})/giu;
const RELATIVE_OUTSIDE_LOCATIONS = new RegExp(`${LOCATION.source}|${RELATIVE.source}`, "giu");

const matches = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((m) => m[0].toLowerCase().replace(/[.,:;!?'"]+$/u, ""));
const relativeWords = (text: string) => matches(text.replace(LOCATION, " "), RELATIVE);

/** Rewrite today/yesterday/tomorrow (and a few locale synonyms) to YYYY-MM-DD
 * from the message day. Leaves the same words alone inside paths and URLs.
 * Null when the text has a relative word but no usable anchor. */
export function anchorRelativeDates(text: string, at?: number): string | null {
  if (!relativeWords(text).length) return text;
  if (at === undefined || !Number.isFinite(at)) return null;
  return text.replace(RELATIVE_OUTSIDE_LOCATIONS, (match, word?: string) => {
    if (!word) return match;
    const date = new Date(at);
    const lower = word.toLowerCase();
    const shift = ["yesterday", "wczoraj"].includes(lower) ? -1 : ["tomorrow", "jutro"].includes(lower) ? 1 : 0;
    date.setDate(date.getDate() + shift);
    return memoryDate(date);
  });
}

/** Keep a captured preference/fact only when the person's words quote it,
 * secrets stay out, every number and path appears in the quote, and any
 * relative day is anchored to `today`. Decisions and outcomes pass through. */
export function checkCapturedFact(candidate: Candidate, turns: readonly CaptureTurn[], today: string): Candidate | null {
  if (!statedInConversation(candidate, turns, false)) return null;
  if (redactSecretsInText(candidate.text) !== candidate.text) return null;
  const at = Date.parse(`${today}T12:00:00`);
  const anchored = anchorRelativeDates(candidate.text, at);
  if (anchored === null) return null;
  if (candidate.evidence) {
    const source = anchorRelativeDates(candidate.evidence, at);
    if (source === null) return null;
    for (const pattern of [NUMBER, LOCATION]) {
      if (!matches(anchored, pattern).every((value) => matches(source, pattern).includes(value))) return null;
    }
  }
  return anchored === candidate.text ? candidate : { ...candidate, text: anchored };
}
