// Masks held values in a text, for the two lists of them
// (server/secret-vault.ts, server/vault/filled-secret-guard.ts).
//
// Every occurrence of a value or of one of its encodings is masked, glued to
// other text or not, except one: a short value made only of letters, or only
// of digits, inside a longer run of the same kind. `test` in `testing` and
// `2026` in `20261224` are other words, and masking them tore words apart. A
// value that mixes letters, digits or signs is never part of an ordinary
// word, a long one never by chance, and an encoding may be read in the middle
// of a longer blob: those are masked anywhere.

export interface HeldValue {
  value: string;
  /** The value and its encodings (credential-fill.ts variants). */
  forms: readonly string[];
}

/** Shorter than this, a value of one kind may be part of another word. */
const LETTERS_SHORT = 16;
const DIGITS_SHORT = 8;
const LETTER = /\p{L}/u;
const DIGIT = /\d/;

/** The end of an escape whose last character is a letter or a digit though
 * what follows starts a new word: `\n`, `\x20`, ` `, `%20` (`%2520`),
 * quoted-printable `=20`, and a terminal colour, as sent or as written. */
// eslint-disable-next-line no-control-regex -- a terminal colour starts with ESC
const ESCAPE_END = /(?:\\(?:[abefnrtv]|x[\da-f]{2}|u[\da-f]{4}|[0-7]{1,3})|%(?:25)*[\da-f]{2}|=[\da-f]{2}|(?:\x1b|\\(?:x1b|e|u001b|0?33))\[[\d;?]*[a-z])$/i;
const ESCAPE_MAX = 32;

interface Span { start: number; end: number; /** What a neighbour is when this value is inside a longer word; null when it is masked anywhere. */ kind: RegExp | null }

function kindOf(value: string): RegExp | null {
  if (value.length < LETTERS_SHORT && /^\p{L}+$/u.test(value)) return LETTER;
  if (value.length < DIGITS_SHORT && /^\d+$/.test(value)) return DIGIT;
  return null;
}

const charBefore = (text: string, at: number) => /.$/su.exec(text.slice(Math.max(0, at - 2), at))?.[0] ?? "";
const charAfter = (text: string, at: number) => /^./su.exec(text.slice(at, at + 2))?.[0] ?? "";

/** Whether the run of values from `first` to `last` is part of a longer word. */
function insideWord(text: string, first: Span, last: Span): boolean {
  if (last.kind?.test(charAfter(text, last.end))) return true;
  return Boolean(first.kind?.test(charBefore(text, first.start))) && !ESCAPE_END.test(text.slice(Math.max(0, first.start - ESCAPE_MAX), first.start));
}

/** `text` with `marker` in place of every held value. Every form is found in
 * the original text, then matches that overlap are masked as one: masking
 * value by value searched text an earlier mask had rewritten, so a short value
 * ate the start of a longer one and left the rest of it readable. */
export function maskHeldValues(text: string, held: Iterable<HeldValue>, marker: string): string {
  const spans: Span[] = [];
  for (const { value, forms } of held) {
    for (const form of forms) {
      if (!form) continue;
      const kind = form === value ? kindOf(form) : null;
      for (let at = text.indexOf(form); at !== -1; at = text.indexOf(form, at + 1)) spans.push({ start: at, end: at + form.length, kind });
    }
  }
  if (!spans.length) return text;
  spans.sort((a, b) => a.start - b.start);
  let out = "";
  let copied = 0;
  for (let first = 0; first < spans.length;) {
    // values that overlap or touch are one run, judged by its two ends: a
    // value next to another held one is not inside a word
    let last = first;
    let furthest = spans[first]!;
    while (last + 1 < spans.length && spans[last + 1]!.start <= furthest.end) {
      last++;
      if (spans[last]!.end >= furthest.end) furthest = spans[last]!;
    }
    const run = spans.slice(first, last + 1);
    first = last + 1;
    if (run.every((span) => span.kind) && insideWord(text, run[0]!, furthest)) continue;
    let { start, end } = run[0]!;
    for (const span of run) {
      if (span.start < end) { end = Math.max(end, span.end); continue; }
      out += text.slice(copied, start) + marker;
      copied = end;
      ({ start, end } = span);
    }
    out += text.slice(copied, start) + marker;
    copied = end;
  }
  return out + text.slice(copied);
}
