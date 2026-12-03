// Dream (planDream) only promotes and archives existing notebook lines; it
// never invents facts from chats. Keep-what-the-person-said (with a quote)
// and tomorrow-type date anchoring land in capture instead.
import { statedInConversation, type Candidate, type CaptureTurn } from "./memory-capture.ts";
import { redactSecretsInText } from "../redact.ts";
import { memoryDate } from "../workspace/workspace.ts";

// A path starts with "/", "~/" or a drive letter, and a segment may start
// with a digit ("/notes/2024/today.md"): the whole path is read as one
// location, so a relative word inside it is never rewritten.
const LOCATION = /https?:\/\/[^\s<>[\]()]+|(?:~\/|(?<![\p{L}\p{N}])\/[\p{L}\p{N}_.]|[A-Za-z]:\\)[^\s<>[\](),;]*/gu;
// A sign belongs to the number: a fact that drops it or flips it ("10" for a
// quoted "-10") is not what was said. The lookbehind keeps a hyphen inside a
// word ("page-10") or a date ("2026-09-25") out of it.
const NUMBER = /(?<![\p{L}\p{N}])[-+]?\p{N}+(?:[.,:/-]\p{N}+)*%?/gu;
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

/** The day a relative word points at: the day of the turn it was said on. A
 * capture that runs late (a quiet spell, a restart days later) must not move
 * "tomorrow" along with its own clock. The newest time the turns carry wins;
 * `today`, noon, only when none of them carries one. */
function anchorAt(turns: readonly CaptureTurn[], today: string): number {
  const said = turns.map((turn) => turn.at).filter((at): at is number => typeof at === "number" && Number.isFinite(at));
  return said.length ? Math.max(...said) : Date.parse(`${today}T12:00:00`);
}

/** Keep a captured preference/fact only when the person's words quote it,
 * secrets stay out, every number, sign and path appears in the quote, and any
 * relative day is anchored to the day of the turn it was said on (`today`
 * when the turns carry no time). Decisions and outcomes pass through. */
export function checkCapturedFact(candidate: Candidate, turns: readonly CaptureTurn[], today: string): Candidate | null {
  if (!statedInConversation(candidate, turns, false)) return null;
  if (redactSecretsInText(candidate.text) !== candidate.text) return null;
  const at = anchorAt(turns, today);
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
