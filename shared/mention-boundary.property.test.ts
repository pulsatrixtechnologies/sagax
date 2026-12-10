// Property tests for the boundary rule a mention opens on, family "parsing
// what a person stated" of #6173. The tests beside the composer and the
// server routing hold one input each; these hold the rule across generated
// inputs, so the next neighbour of a bug is caught before a person meets it.
//
// The rule, in the words of the source header: an at-sign is a mention when
// it is at the start of the text or right after whitespace or an opening mark
// (a bracket, a fullwidth bracket, a quote, a bold marker); `/@bot` stays a
// path. Each property below checks the function against that rule written
// out in the test, not against the function again.
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { isMentionBoundary, isMentionNameContinuation } from "./mention-boundary.ts";

const SEED = 6173;

// The opening marks the source class holds, named here so the list this file
// checks and the list the source holds can drift apart visibly.
const LISTED_OPENINGS = ["(", "*", "_", "~", "[", "{", "<", '"', "'", "“", "〈", "《", "「", "『", "【", "（"] as const;

// The two guillemet-style openings a person types in front of a tag that the
// source class does not hold: ‹ and «. See "Defect found, not repaired".
const UNLISTED_OPENINGS = ["‹", "«"];

// The characters a person may type in front of an at-sign that open a mention
// according to the rule: whitespace and the listed opening marks.
const BOUNDARY_BEFORE = [" ", "\t", "\n", "\r", "\f", "\v", " ", " ", "　", " ", " ", ...LISTED_OPENINGS];

// The characters a person may type in front of an at-sign that do NOT open a
// mention: a letter, a digit or a slash (the path rule), punctuation that is
// not an opening mark, and the two unlisted guillemet-style openings.
const NON_BOUNDARY_BEFORE = [
  "a", "Z", "q", "0", "7", "/", ")", "]", "}", ">", "-", "+", "=", ":", ";", ",", ".", "!", "?", "\\", "|", "`", "%",
];

// The five spaces the brief names; the other whitespace above is checked too.
const THE_FIVE_SPACES = [" ", "\t", "\n", " ", "　"];

/** The rule as one sentence, written from the source header and not from the
 * function: at the start, or after a Unicode whitespace or an opening mark. */
function expectedBoundaryBefore(before: string | undefined): boolean {
  if (before === undefined) return true;
  return /\s/u.test(before) || (LISTED_OPENINGS as readonly string[]).includes(before);
}

describe("isMentionBoundary opens a mention where the rule says it opens", () => {
  // At the start of any text there is nothing in front, and the rule opens
  // there: offset 0 is a boundary whatever the text.
  it("is true at offset 0 of any text", () => {
    fc.assert(
      fc.property(fc.string({ unit: "grapheme", maxLength: 12 }), (text) => {
        expect(isMentionBoundary(text, 0), JSON.stringify(text)).toBe(true);
      }),
      { seed: SEED, numRuns: 300 },
    );
  });

  // The rule reads only the one character in front of the at-sign, so any
  // text of any length placed behind the boundary answers the same as the
  // rule says for that character.
  it("agrees with the rule for every single character in front", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...BOUNDARY_BEFORE, ...NON_BOUNDARY_BEFORE),
        fc.string({ unit: "grapheme", maxLength: 8 }),
        fc.string({ unit: "grapheme", maxLength: 8 }),
        (before, head, tail) => {
          const at = head.length + 1;
          const text = head + before + "@" + tail;
          expect(isMentionBoundary(text, at), JSON.stringify(text)).toBe(expectedBoundaryBefore(before));
        },
      ),
      { seed: SEED, numRuns: 400 },
    );
  });

  // After each of the five spaces a person may type (including the no-break
  // and the ideographic space) the at-sign opens a mention.
  it("is true after each of the five spaces", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...THE_FIVE_SPACES),
        fc.constantFrom("Ada", "Nimbus", "bot-1"),
        fc.constantFrom("merci", "ok", "ping", ""),
        (space, name, word) => {
          const text = `${word}${space}@${name} later`;
          const at = text.indexOf("@");
          expect(isMentionBoundary(text, at), JSON.stringify(text)).toBe(true);
        },
      ),
      { seed: SEED, numRuns: 200 },
    );
  });

  // A letter, a digit or a slash in front keeps the at-sign inside a word or
  // a path (`/@bot` stays a path), so no mention opens there.
  it("is false after a letter, a digit or a slash", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("a", "b", "Z", "q", "0", "1", "7", "/"),
        fc.string({ unit: "grapheme", maxLength: 8 }),
        fc.string({ unit: "grapheme", maxLength: 8 }),
        (before, head, tail) => {
          const at = head.length + 1;
          const text = head + before + "@" + tail;
          expect(isMentionBoundary(text, at), JSON.stringify(text)).toBe(false);
        },
      ),
      { seed: SEED, numRuns: 200 },
    );
  });

  // Each listed opening mark, alone or after a generated word, opens the
  // mention: `(@bot)`, `【@bot】` and `**@bot**` are tags.
  it("is true after each listed opening mark", () => {
    fc.assert(
      fc.property(fc.constantFrom(...LISTED_OPENINGS), fc.string({ unit: "grapheme", maxLength: 4 }), (mark, word) => {
        const text = `${word}${mark}@bot`;
        const at = text.indexOf("@");
        expect(isMentionBoundary(text, at), JSON.stringify(text)).toBe(true);
      }),
      { seed: SEED, numRuns: 200 },
    );
  });

  // The function reads text[at - 1], which is undefined past either end, so
  // it never throws and always answers a boolean. An offset at 0 is a
  // boundary whatever the text.
  it("never throws for an offset outside the text and answers a boolean", () => {
    fc.assert(
      fc.property(
        fc.string({ unit: "grapheme", maxLength: 8 }),
        fc.integer({ min: -6, max: 20 }),
        (text, at) => {
          const out: unknown[] = [];
          expect(() => out.push(isMentionBoundary(text, at))).not.toThrow();
          expect(typeof out[0]).toBe("boolean");
          if (at === 0) expect(out[0], JSON.stringify(text)).toBe(true);
        },
      ),
      { seed: SEED, numRuns: 400 },
    );
  });

  // A property that fails on main, kept with it.fails per #6173. The rule
  // reads the character at `at - 1` and treats "no character" as a
  // boundary, so an offset past the end of the text (where the "@" would
  // sit after the last character) is a boundary. The function instead tests
  // the undefined it reads there, and undefined is neither whitespace nor an
  // opening mark, so every offset past the end answers false.
  // Counterexample (shrunk): ["", 1] -> isMentionBoundary("", 1), expected true.
  it.fails("is a boundary at an offset past the end of the text", () => {
    fc.assert(
      fc.property(
        fc.string({ unit: "grapheme", maxLength: 6 }),
        fc.integer({ min: 1, max: 6 }),
        (text, extra) => {
          const at = text.length + extra;
          expect(isMentionBoundary(text, at), `${JSON.stringify(text)} at ${at}`).toBe(true);
        },
      ),
      { seed: SEED, numRuns: 50 },
    );
  });

  // A property that fails on main, kept with it.fails per #6173. The source
  // header says the class holds the opening marks a person types in front of
  // a tag, and lists the CJK brackets 「『【（ but not the guillemet-style
  // openings ‹ and «: a person who writes «@Ada» or ‹@Ada gets no tag. The
  // fix is two characters added to the class; the source file is owned by
  // another task, so this stays an expected failure.
  // Counterexample (shrunk): ["«", "", ""] -> text "«@bot", expected true.
  it.fails("opens a mention after the guillemet-style openings « and ‹", () => {
    fc.assert(
      fc.property(fc.constantFrom(...UNLISTED_OPENINGS), fc.string({ unit: "grapheme", maxLength: 4 }), (mark, word) => {
        const text = `${word}${mark}@bot`;
        expect(isMentionBoundary(text, text.indexOf("@")), JSON.stringify(text)).toBe(true);
      }),
      { seed: SEED, numRuns: 20 },
    );
  });
});

// The first characters that do NOT continue a name: a space or an ASCII
// punctuation mark other than the underscore.
const NON_CONTINUATION_FIRSTS = [
  " ", "\t", "\n", " ", "-", "(", ")", "[", "]", "{", "}", "<", ">", "*", "~", ":", ";", ",", ".", "!", "?", "\\", "|", "`", "@", "#", "$", "%", "^", "&", "=", "+", "/", '"', "'",
];

/** The rule for the first character of a name: a letter, a digit, a combining
 * mark or an underscore continues it, everything else (including nothing) does
 * not. A combining mark in first position (for example U+0301) continues the name, as in the source. */
function expectedContinuation(first: string): boolean {
  return first !== "" && /^[\p{L}\p{N}\p{M}_]$/u.test(first);
}

describe("isMentionNameContinuation reads only the first character", () => {
  // Nothing follows an empty or missing name, and a space or a punctuation
  // mark ends a name: no continuation.
  it("is false for undefined, the empty string, a leading space and other punctuation", () => {
    fc.assert(
      fc.property(fc.constantFrom(...NON_CONTINUATION_FIRSTS, ""), (value) => {
        expect(isMentionNameContinuation(value), JSON.stringify(value)).toBe(false);
      }),
      { seed: SEED, numRuns: 100 },
    );
    expect(isMentionNameContinuation(undefined)).toBe(false);
  });

  // A letter, a digit or an underscore starts or carries a name, so the
  // name goes on: a continuation.
  it("is true when the first character is a letter, a digit or an underscore", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789".split(""), "_", "\u0301"),
        (first) => {
          expect(isMentionNameContinuation(first), first).toBe(true);
        },
      ),
      { seed: SEED, numRuns: 100 },
    );
  });

  // A combining mark alone in first position continues the name, like the
  // \p{M} class in the source.
  it("is true for a combining mark in first position", () => {
    for (const mark of ["\u0301", "\u0300", "\u0483"]) {
      expect(isMentionNameContinuation(mark), JSON.stringify(mark)).toBe(true);
      expect(expectedContinuation(mark), JSON.stringify(mark)).toBe(true);
    }
  });

  // Only the first character is read, so anything typed behind a first
  // character does not change the answer: the answer is the rule for that
  // first character alone.
  it("depends only on the first character", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(..."abqABQz0149".split(""), "_", ...NON_CONTINUATION_FIRSTS),
        fc.string({ unit: "grapheme", maxLength: 10 }),
        (first, rest) => {
          const value = first + rest;
          expect(isMentionNameContinuation(value), JSON.stringify(value)).toBe(expectedContinuation(first));
        },
      ),
      { seed: SEED, numRuns: 300 },
    );
  });

  // A continuation character carries the name into any following text, so a
  // generated name of letters, digits, underscores and spaces is always a
  // continuation at its first character.
  it("is true for the first character of any generated name", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(..."abcdefghijABQ019".split(""), "_"),
        fc.array(fc.constantFrom("a", "B", "7", "_", " ", "-", "é", "ñ", "«"), { minLength: 0, maxLength: 8 }),
        (first, rest) => {
          const value = first + rest.join("");
          expect(isMentionNameContinuation(value), JSON.stringify(value)).toBe(expectedContinuation(first));
        },
      ),
      { seed: SEED, numRuns: 200 },
    );
  });
});
