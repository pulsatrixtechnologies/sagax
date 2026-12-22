/**
 * Fits a one-line search preview around its matched term.
 *
 * 1. The term is always shown whole, with what is glued to it (punctuation,
 *    the rest of the word); wider than the line, it wraps.
 * 2. The room left is shared: a side that fits in half is shown whole and the
 *    other takes what it left; nothing is cut when everything fits.
 * 3. A cut falls between words, with an ellipsis on the cut side only, never
 *    beside stray punctuation.
 */
export interface FittedPreview {
  before: string;
  match: string;
  after: string;
  wrap: boolean;
}

const ELLIPSIS = "…";
// Longer than this, a run of characters is an address or identifier: it may be
// cut inside, and it is not held against the term.
const LONG_WORD = 20;
const CJK = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}";
const TOKENS = new RegExp(`\\s+|[${CJK}]|[^\\s${CJK}]+`, "gu");
const GLUED_BEFORE = new RegExp(`[^\\s${CJK}]*$`, "u");
const GLUED_AFTER = new RegExp(`^[^\\s${CJK}]*`, "u");
const EDGE_BEFORE = /^[\s.,;:!?…)\]}»\-–—·|/]+/u;
const EDGE_AFTER = /[\s.,;:!?…([{«\-–—·|/$&+=]+$/u;
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

const letters = (text: string) => Array.from(graphemes.segment(text), part => part.segment);
const glued = (text: string, pattern: RegExp) => {
  const run = pattern.exec(text)?.[0] ?? "";
  return letters(run).length > LONG_WORD ? "" : run;
};

/** `side` if it fits in `room`, else as many whole words as do, taken from the
 * end nearest the term, with the ellipsis on the far end. */
function cut(side: string, room: number, fromStart: boolean, measure: (text: string) => number): string {
  if (measure(side) <= room) return side;
  const tokens = side.match(TOKENS) ?? [];
  // the space between this side and the term stays on both sides of a cut
  const gap = (fromStart ? /\s*$/u : /^\s*/u).exec(side)![0];
  const keep = (parts: string[]) => {
    if (fromStart) {
      const kept = parts.join("").replace(EDGE_BEFORE, "");
      return ELLIPSIS + (kept || gap);
    }
    const kept = parts.join("").replace(EDGE_AFTER, "");
    return kept + ELLIPSIS;
  };
  const none = keep([]);
  for (let count = tokens.length - 1; count > 0; count--) {
    const candidate = keep(fromStart ? tokens.slice(-count) : tokens.slice(0, count));
    if (candidate !== none && measure(candidate) <= room) return candidate;
  }
  // No whole word fits. A very long one is shown in part rather than not at all.
  const nearest = letters((fromStart ? tokens.findLast(token => token.trim()) : tokens.find(token => token.trim())) ?? "");
  if (nearest.length > LONG_WORD) {
    for (let count = nearest.length - 1; count > 0; count--) {
      const candidate = fromStart
        ? ELLIPSIS + nearest.slice(-count).join("") + gap
        : gap + nearest.slice(0, count).join("") + ELLIPSIS;
      if (measure(candidate) <= room) return candidate;
    }
  }
  return none;
}

export function fitPreview(prefix: string, match: string, suffix: string, width: number, measure: (text: string) => number): FittedPreview {
  const head = glued(prefix, GLUED_BEFORE);
  const tail = glued(suffix, GLUED_AFTER);
  let left = prefix.slice(0, prefix.length - head.length);
  let right = suffix.slice(tail.length);
  const core = measure(head + match + tail);
  const room = Math.max(0, width - core);
  const before = (budget: number) => cut(left, budget, true, measure);
  const after = (budget: number) => cut(right, budget, false, measure);
  const leftWidth = measure(left);
  const rightWidth = measure(right);
  if (leftWidth + rightWidth > room) {
    if (leftWidth <= room / 2) {
      right = after(room - leftWidth);
    } else if (rightWidth <= room / 2) {
      left = before(room - rightWidth);
    } else {
      const firstLeft = before(room / 2);
      right = after(room - measure(firstLeft));
      // what the right side could not use between two words goes back left
      left = before(room - measure(right));
    }
  }
  const wrap = core + measure(left) + measure(right) > width;
  // on a wrapped preview a space would strand a lone ellipsis on its own line
  if (wrap && left.trim() === ELLIPSIS) left = ELLIPSIS;
  return { before: left + head, match, after: tail + right, wrap };
}
