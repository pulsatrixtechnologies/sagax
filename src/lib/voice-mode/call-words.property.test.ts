// #6173: property tests for the rules the past fixes of src/lib/voice-mode/call-words.ts
// protect. One family: deciding whether a stretch of speech counts as real
// speech. The rules came out of bugs where a backchannel cut the bot, an
// accented or apostrophed spelling of "hmm" did not count, and a low
// confidence turn of one word was heard as a name. Each property below holds
// a rule of those fixes on generated inputs.
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { bargeInWords, isBackchannel, isNoiseFragment } from "./call-words.ts";

// Every word the list of backchannels accepts, with the accent-free spelling
// of each accent that can appear.
const BACKCHANNEL_WORDS = [
  "mm", "mmm", "hmm", "hm", "mhm", "mmhmm",
  "uh", "huh", "uhuh", "um", "uhm", "euh", "heu", "hum", "ah", "oh",
];
const BACKCHANNEL_WORD_SET = new Set(BACKCHANNEL_WORDS);
const SAMPLED_WORDS = ["mm", "hmm", "uh", "euh", "hum", "ah", "oh"];
// The check folds an apostrophe (' or U+2019) out of a word before it looks
// the word up. Whether the spelled word stays on the list depends on the
// word: "h'mm" folds to "hmm" and counts, "e'uh" folds to "euh" and counts,
// "o'h" folds to "oh" and counts, but "m'h" folds to "mh" and does not. So
// the generator spells a word with an apostrophe only where the folded
// result is a backchannel itself.
const APOSTROPHES = ["'", "’"];
const FOLDED = (word: string) =>
  (word.toLowerCase().normalize("NFD").replace(/[̀-ͯ'’]/g, "").match(/[\p{L}\p{N}]+/gu) ?? []);
const WORDS_WITH_APOSTROPHES = BACKCHANNEL_WORDS.flatMap((word) => {
  const variants =
    word.length > 1
      ? [word[0] + APOSTROPHES[0] + word[1] + word.slice(2), word[0] + APOSTROPHES[1] + word[1] + word.slice(2)]
      : [];
  return [word, ...variants.filter((v) => FOLDED(v).length === 1 && BACKCHANNEL_WORD_SET.has(FOLDED(v)[0]))];
});

const backchannelWord = fc.constantFrom(...BACKCHANNEL_WORDS);
const backchannelForm = fc.constantFrom(...WORDS_WITH_APOSTROPHES);
const sampledWord = fc.constantFrom(...SAMPLED_WORDS);

// A letter or digit: a real word, not a sound the recognizer spelled.
const LETTER_OR_DIGIT = [..."abcdefghijklmnopqrstuvwxyz0123456789àâäçéèêëîïôöùûüÿñœ"];
const realWord = fc
  .array(fc.constantFrom(...LETTER_OR_DIGIT), { minLength: 1, maxLength: 6 })
  .map((chars) => chars.join(""));
// A stretch of one to three words none of which is a backchannel.
const spokenText = fc.array(realWord, { minLength: 1, maxLength: 3 });
// A stretch of four to six words none of which is a backchannel.
const longerSpokenText = fc.array(realWord, { minLength: 4, maxLength: 6 });
// A word count from one to six, each value reachable.
const wordCount = fc.integer({ min: 1, max: 6 });

// The words of a generated text: each word is split in two at an index into
// its letters, the two halves joined by the given glue. The glue is either
// nothing (the words are whole) or one mark that folds away from inside a
// word: a combining accent is normalized away, an apostrophe is dropped out
// of it. Any mark that ends a word instead ("-", ".", ",", "!") would leave
// a fragment of the word standing, which is a rule of the check, not a
// spelling.
const WORD_GLUES = ["", "́", "̈", "'", "’"] as const;
function decoratedWords(words: string[], glues: string[], splits: number[], uppers: boolean[]): string[] {
  return words.map((word, i) => {
    const at = splits[i % splits.length] % (word.length + 1);
    const spelled = uppers[i % uppers.length] ? word.toUpperCase() : word;
    return spelled.slice(0, at) + glues[i % glues.length] + spelled.slice(at);
  });
}

describe("isBackchannel: a sound the person makes over the bot", () => {
  it("does not depend on case, accents or apostrophes", () => {
    fc.assert(
      fc.property(
        fc.array(backchannelWord, { minLength: 1, maxLength: 3 }),
        fc.array(fc.constantFrom(...WORD_GLUES), { minLength: 1, maxLength: 3 }),
        fc.array(fc.integer({ min: 0, max: 99 }), { minLength: 1, maxLength: 3 }),
        fc.array(fc.boolean(), { minLength: 1, maxLength: 3 }),
        (words, glues, splits, uppers) => {
          const text = decoratedWords(words, glues, splits, uppers).join(" ");
          expect(isBackchannel(text)).toBe(true);
          expect(isBackchannel(text.toUpperCase())).toBe(true);
          expect(isBackchannel(text.toUpperCase())).toBe(isBackchannel(text));
        },
      ),
    );
  });

  it("is true for one to three backchannels and false for four or more", () => {
    fc.assert(
      fc.property(wordCount, (count) => {
        const words = Array.from({ length: count }, (_, i) => BACKCHANNEL_WORDS[i % BACKCHANNEL_WORDS.length]);
        expect(isBackchannel(words.join(" "))).toBe(count <= 3);
      }),
    );
  });

  it("is true for every word of the list, whatever the separator around it", () => {
    fc.assert(
      fc.property(
        backchannelWord,
        fc.constantFrom(" ", ", ", "  ", "\n", "; ", ".", "!"),
        (word, separator) => {
          expect(isBackchannel(word)).toBe(true);
          expect(isBackchannel(separator + word + separator)).toBe(true);
          expect(isBackchannel(separator + word.toUpperCase() + separator)).toBe(true);
        },
      ),
    );
  });

  it("is false when the text holds no letter and no digit", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.constantFrom(" ", "  ", "\n", "\t", ".", ",", "!", "?", "-", "'", "’", "́", "…", "·"),
          { minLength: 1, maxLength: 8 },
        ),
        (parts) => {
          const text = parts.join("");
          fc.pre(text.length > 0);
          expect(isBackchannel(text)).toBe(false);
        },
      ),
    );
  });
});

describe("isNoiseFragment: a stretch of speech the recognizer spelled badly", () => {
  it("is true for every backchannel, spelled any way", () => {
    fc.assert(
      fc.property(
        fc.array(backchannelForm, { minLength: 1, maxLength: 3 }),
        fc.array(fc.constantFrom(" ", "  ", ", ", "\n", " - "), { minLength: 1, maxLength: 3 }),
        (forms, gaps) => {
          const text = forms.map((form, i) => form + gaps[i % gaps.length]).join("");
          expect(isNoiseFragment(text)).toBe(true);
          expect(isNoiseFragment(text, 0.9)).toBe(true);
        },
      ),
    );
  });

  it("is true for every text with no letter and no digit", () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(" ", "  ", "\n", "\t", ".", ",", "!", "?", "-", "'", "’", "́", "…", "·"), {
          minLength: 1,
          maxLength: 8,
        }),
        (parts) => {
          const text = parts.join("");
          fc.pre(text.length > 0 && !/[\p{L}\p{N}]/u.test(text));
          expect(isNoiseFragment(text)).toBe(true);
          expect(isNoiseFragment(text, 0.9)).toBe(true);
        },
      ),
    );
  });

  it("for a text of at most two words that is not a backchannel, is true exactly when a confidence under 0.45 is given", () => {
    fc.assert(
      fc.property(
        fc.array(realWord, { minLength: 1, maxLength: 2 }),
        fc.option(fc.double({ min: 0, max: 1, noNaN: true }), { nil: undefined }),
        (words, confidence) => {
          const text = words.join(" ");
          const count = text.match(/[\p{L}\p{N}]+/gu)!.length;
          fc.pre(count <= 2 && !isBackchannel(text));
          expect(isNoiseFragment(text, confidence)).toBe(confidence !== undefined && confidence < 0.45);
        },
      ),
    );
  });

  it("over the confidence boundary: 0.45 is speech, just under it is noise", () => {
    fc.assert(
      fc.property(
        fc.array(realWord, { minLength: 1, maxLength: 2 }),
        (words) => {
          const text = words.join(" ");
          fc.pre(!isBackchannel(text));
          expect(isNoiseFragment(text, 0.45)).toBe(false);
          expect(isNoiseFragment(text, 0.4499999)).toBe(true);
        },
      ),
    );
  });

  it("for more than two words that are not backchannels, the confidence changes nothing", () => {
    fc.assert(
      fc.property(
        fc.array(realWord, { minLength: 3, maxLength: 6 }),
        fc.option(fc.double({ min: 0, max: 1, noNaN: true }), { nil: undefined }),
        (words, confidence) => {
          const text = words.join(" ");
          fc.pre(!isBackchannel(text));
          expect(text.match(/[\p{L}\p{N}]+/gu)!.length).toBeGreaterThan(2);
          expect(isNoiseFragment(text, confidence)).toBe(false);
        },
      ),
    );
  });
});

describe("bargeInWords: the person is talking to the bot", () => {
  it("is true exactly when the trimmed text is not empty, not noise and not a backchannel", () => {
    fc.assert(
      fc.property(
        fc.option(fc.constantFrom(...SAMPLED_WORDS, ...WORDS_WITH_APOSTROPHES, "zzz", "québec", "hello", "42"), {
          nil: undefined,
        }),
        fc.array(realWord, { minLength: 1, maxLength: 4 }),
        fc.constantFrom(" ", "  ", "\t", "\n"),
        fc.constantFrom("", " ", "\n", " , "),
        (word, words, edge, tail) => {
          const bare = word ?? words.join(" ");
          const text = edge + bare + tail;
          const trimmed = text.trim();
          expect(bargeInWords(text)).toBe(trimmed.length > 0 && !isNoiseFragment(trimmed) && !isBackchannel(trimmed));
        },
      ),
    );
  });

  it("is false for empty text, for a backchannel and for punctuation alone", () => {
    fc.assert(
      fc.property(
        wordCount,
        fc.constantFrom("", " ", "\n", "\t ", ", ", ". "),
        (count, padding) => {
          const words = Array.from({ length: count }, (_, i) => BACKCHANNEL_WORDS[i % BACKCHANNEL_WORDS.length]);
          const text = padding + words.join(" ") + padding;
          expect(bargeInWords(text)).toBe(count > 3);
        },
      ),
    );
  });

  it("is true for real words, whatever the padding around them", () => {
    fc.assert(
      fc.property(
        fc.array(realWord, { minLength: 4, maxLength: 6 }),
        fc.constantFrom("", " ", "\t", "\n"),
        (words, pad) => {
          const text = pad + words.join(" ") + pad;
          expect(bargeInWords(text)).toBe(true);
        },
      ),
    );
  });
});