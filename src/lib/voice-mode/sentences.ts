// The bot's answer, cut into sentences while it is still being written, so
// the call speaks the first sentence while the rest is generated. Pure.
//
// Feed it the whole text so far (the streaming bubble's text); it returns the
// sentences completed since the last call. `finish` returns what is left
// once the answer is settled. A boundary is ., !, ?, … or : followed by a
// space or a line break (not a decimal "3.5", not an abbreviation "e.g."
// or "M."), a blank line, or the end of a list item. Text inside a code
// fence is skipped (the server's speakable text drops code anyway). The first
// sentence may be cut early at a comma once it has about six words, to start
// speaking sooner; later short sentences are joined to the next one, so a reply of
// many short lines is not many requests. With the streaming voice
// (`streamingClauses`, speech-stream.ts) there is no character wait: the
// first clause goes at a one-word punctuated opener ("Well,", "Sure,") or
// at a space after two words (counted by whitespace, so "C'est" is one),
// since the voice socket is already open. Those early clauses only grow the
// answer's one open utterance (tts-lead.ts): they never end it.

import { speakableSentence } from "./spoken";
import { VOICE_MODE_MAX_TEXT } from "../../../shared/voice-mode";

const ABBREVIATIONS = new Set([
  "e.g", "i.e", "etc", "vs", "mr", "mrs", "ms", "dr", "st", "no", "p", "pp", "fig", "approx", "cf",
  "m", "mme", "mlle", "env", "ex", "art", "av", "bd", "ste",
]);

export interface SentenceStreamOptions {
  /** a later sentence shorter than this waits to be joined to the next */
  minChars?: number;
  /** the first sentence is cut at a comma after this many characters */
  firstClauseChars?: number;
  /** a sentence is never longer than this (cut at a space) */
  maxChars?: number;
  /** the first sentence is cut at a comma only once it has this many words */
  firstClauseWords?: number;
  /** the first sentence is cut at a space after this many words (0 = off) */
  firstSpaceWords?: number;
}

/** The streaming voice's splitting: clause boundaries, no character wait,
 * and no short sentence held back to join the next (the answer is one
 * utterance anyway, and words held back here would let the lead's later
 * words go first). */
export const STREAMING_CLAUSES: SentenceStreamOptions = { minChars: 0, firstClauseChars: 0, firstClauseWords: 1, firstSpaceWords: 2 };

export class SentenceStream {
  private consumed = 0;
  private emitted = 0;
  private carry = "";
  private readonly minChars: number;
  private readonly firstClauseChars: number;
  private readonly maxChars: number;
  private readonly firstClauseWords: number;
  private readonly firstSpaceWords: number;

  constructor(options: SentenceStreamOptions = {}) {
    this.minChars = options.minChars ?? 28;
    // about six words: the first clause is spoken while the rest is written
    // (docs/voice-mode-xai.md, "Latency")
    this.firstClauseChars = options.firstClauseChars ?? 36;
    this.maxChars = options.maxChars ?? 380;
    this.firstClauseWords = options.firstClauseWords ?? 0;
    this.firstSpaceWords = options.firstSpaceWords ?? 0;
  }

  /** Characters of the text already turned into sentences. */
  get position(): number {
    return this.consumed;
  }

  /** New complete sentences in `text` (the whole text so far). */
  feed(text: string): string[] {
    if (text.length < this.consumed) {
      // a new block of text started over: begin again
      this.consumed = 0;
      this.carry = "";
      this.emitted = 0;
    }
    const out: string[] = [];
    for (;;) {
      const rest = text.slice(this.consumed);
      const cut = this.boundary(rest);
      if (cut < 0) break;
      const piece = rest.slice(0, cut);
      this.consumed += cut;
      this.push(piece, out, false);
    }
    return out;
  }

  /** Whatever is left once the text is complete. */
  finish(text: string): string[] {
    const out = this.feed(text);
    const rest = text.length >= this.consumed ? text.slice(this.consumed) : "";
    this.consumed = text.length;
    this.push(rest, out, true);
    return out;
  }

  private push(piece: string, out: string[], last: boolean): void {
    const clean = this.speakable(piece);
    const joined = this.carry ? (clean ? `${this.carry} ${clean}` : this.carry) : clean;
    if (!joined) return;
    if (!last && this.emitted > 0 && joined.length < this.minChars) {
      this.carry = joined;
      return;
    }
    this.carry = "";
    this.emitted += 1;
    out.push(joined);
  }

  /** Code fences, markdown, emoji and URLs out, whitespace folded (spoken.ts). */
  private speakable(piece: string): string {
    return speakableSentence(piece);
  }

  /** Index just after the first sentence boundary in `rest`, or -1. */
  private boundary(rest: string): number {
    // a code fence: the text before it is a piece; the block itself is
    // skipped once it is closed
    const fence = rest.indexOf("```");
    let limit = rest.length;
    if (fence >= 0) {
      if (!/\S/.test(rest.slice(0, fence))) {
        const close = rest.indexOf("```", fence + 3);
        return close < 0 ? -1 : close + 3;
      }
      limit = fence;
    }
    const scan = rest.slice(0, limit);
    const first = this.emitted === 0;
    for (let i = 0; i < scan.length; i++) {
      const ch = scan[i]!;
      const next = scan[i + 1];
      if (ch === "\n" && next === "\n") return i + 2;
      if (ch === "\n" && next !== undefined && /^\s*(?:[-*•]|\d+[.)])\s/.test(scan.slice(i + 1, i + 6)) && /\S/.test(scan.slice(0, i))) return i + 1;
      if (".!?…:;".includes(ch)) {
        if (next === undefined) continue; // the next character decides
        if (!/\s/.test(next) && !(ch !== "." && /["'»)\]]/.test(next))) continue;
        if (ch === "." && this.abbreviation(scan, i)) continue;
        if (ch === ":" || ch === ";") {
          if (i < 40) continue;
        }
        return i + 1;
      }
      if (first && ch === "," && i >= this.firstClauseChars && next !== undefined && /\s/.test(next) && this.words(scan.slice(0, i)) >= this.firstClauseWords) return i + 1;
      if (first && this.firstSpaceWords > 0 && /\s/.test(ch) && next !== undefined && /\S/.test(next) && this.words(scan.slice(0, i)) >= this.firstSpaceWords) return i + 1;
      if (i >= this.maxChars && /\s/.test(ch)) return i + 1;
    }
    return fence >= 0 ? fence : -1;
  }

  /** Words by whitespace: "C'est" and "aujourd'hui" are one word each, a
   * lone dash or emoji none. */
  private words(text: string): number {
    let count = 0;
    for (const token of text.split(/\s+/)) if (/[\p{L}\p{N}]/u.test(token)) count += 1;
    return count;
  }

  private abbreviation(text: string, dot: number): boolean {
    return isAbbreviationDot(text, dot);
  }
}

/** The "." at `dot` belongs to an abbreviation ("e.g.", "M."), an initial
 * ("J. Smith") or a decimal ("3.5"): it ends no sentence. */
export function isAbbreviationDot(text: string, dot: number): boolean {
  const word = /([\p{L}.]+)$/u.exec(text.slice(Math.max(0, dot - 8), dot))?.[1]?.toLowerCase() ?? "";
  if (!word) return /\d$/.test(text.slice(0, dot)) && /\d/.test(text[dot + 1] ?? "");
  if (ABBREVIATIONS.has(word)) return true;
  // a single capital letter: an initial ("J. Smith")
  return /^\p{Lu}$/u.test(text.slice(dot - 1, dot)) && word.length === 1;
}

/** Sentences said together on the streaming voice: as few utterances as
 * fit the server's length cap, each with its sentences as captions. */
export function utteranceGroups(sentences: string[], max = VOICE_MODE_MAX_TEXT - 20): Array<{ text: string; captions: Array<{ text: string; at: number }> }> {
  const groups: Array<{ text: string; captions: Array<{ text: string; at: number }> }> = [];
  for (const sentence of sentences) {
    const last = groups.at(-1);
    if (last && last.text.length + 1 + sentence.length <= max) {
      last.captions.push({ text: sentence, at: last.text.length + 1 });
      last.text += ` ${sentence}`;
    } else {
      groups.push({ text: sentence, captions: [{ text: sentence, at: 0 }] });
    }
  }
  return groups;
}
