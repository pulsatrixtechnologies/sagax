import type { SpeechAlignment } from "../../../shared/speech-alignment";

export type ReadWord = { text: string; offset: number; weight: number };
export type ReadPosition = { words: string[]; index: number };

const wordSegmenter = new Intl.Segmenter(undefined, { granularity: "word" });

export function readWords(text: string): ReadWord[] {
  return Array.from(wordSegmenter.segment(text))
    .filter((part) => part.isWordLike)
    .map(({ segment, index }) => {
      const tail = text.slice(index + segment.length);
      const pause = /^[.!?…]/u.test(tail) ? 7 : /^[,;:]/u.test(tail) ? 3 : 0;
      return { text: segment, offset: index, weight: 4 + Array.from(segment).length + pause };
    });
}

export function wordStarts(words: ReadWord[], duration: number, alignment?: SpeechAlignment): number[] {
  if (alignment?.length && words.every(({ offset }) => offset < alignment.length && alignment[offset]! <= duration)) {
    return words.map(({ offset }) => alignment[offset]!);
  }
  const total = words.reduce((sum, word) => sum + word.weight, 0);
  let elapsed = 0;
  return words.map(({ weight }) => {
    const start = elapsed / total * duration;
    elapsed += weight;
    return start;
  });
}

export function indexAt(starts: number[], position: number): number {
  let first = 0;
  let last = starts.length;
  while (first < last) {
    const middle = (first + last) >>> 1;
    if (starts[middle]! <= position) first = middle + 1;
    else last = middle;
  }
  return first - 1;
}

const keyOf = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}\p{M}]/gu, "");

/** Match in order while allowing a spoken substitution or a visible-only word. */
export function matchReadWords(spoken: ReadWord[], visible: string[]): number[] {
  const source = spoken.map(({ text }) => keyOf(text));
  const target = visible.map(keyOf);
  const matches = source.map(() => -1);
  let i = 0;
  let j = 0;
  while (i < source.length && j < target.length) {
    if (source[i] === target[j]) {
      matches[i++] = j++;
      continue;
    }
    const nextVisible = target.indexOf(source[i]!, j + 1);
    const nextSpoken = source.indexOf(target[j]!, i + 1);
    if (nextVisible < 0 && nextSpoken < 0) {
      i++;
      j++;
    } else if (nextSpoken < 0 || (nextVisible >= 0 && nextVisible - j < nextSpoken - i)) j++;
    else i++;
  }
  return matches;
}

export function startingWord(words: ReadWord[], from: ReadPosition | undefined): number {
  if (!from) return 0;
  const matches = matchReadWords(words, from.words);
  const next = matches.findIndex((position) => position >= from.index);
  if (next >= 0) return next;
  return Math.max(0, matches.findLastIndex((position) => position >= 0));
}

/** The length estimate is replaced clip by clip with the media's real duration. */
export function estimatedSpeechSeconds(words: ReadWord[]): number {
  return words.reduce((sum, word) => sum + word.weight, 0) / 20;
}
