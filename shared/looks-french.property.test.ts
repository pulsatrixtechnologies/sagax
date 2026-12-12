// #6173, family "parsing what a person stated": property tests for the
// message-language rule of shared/looks-french.ts. Each fixed bug there has a
// regression test for the one input that broke; these turn the rules behind
// those fixes into properties on generated inputs (empty strings, Unicode,
// apostrophes, code blocks and URLs, upper case, stopword lists).
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { looksFrench, textLanguage } from "./looks-french.ts";

// Words taken from the two lists of shared/looks-french.ts, kept here so a
// test never edits the lists. The English ones are checked below to share no
// word with the French list, so an English-only text scores en only.
const FRENCH_SAMPLE = ["le", "la", "est", "pas", "que", "vous", "nous", "avec", "merci", "bonjour", "plus", "comme"];
const ENGLISH_SAMPLE = ["the", "and", "is", "you", "this", "that", "with", "from", "what", "where", "how", "please"];

// Guard on the sample above: none of its words may also be a French
// stopword, or an English-only text would score both lists at once.
const FRENCH_STOPWORDS = new Set([
  "le", "la", "les", "un", "une", "des", "du", "de", "et", "est", "pas", "que", "qui", "pour", "dans", "sur", "avec", "vous", "nous", "je", "tu", "il", "elle",
  "ce", "cette", "ces", "mais", "ou", "donc", "car", "sont", "être", "avoir", "fait", "faire", "peux", "peut", "merci", "bonjour", "oui", "non", "aussi", "très",
  "plus", "moins", "comme", "quand", "où", "leur", "leurs", "mon", "ma", "mes", "ton", "ta", "tes", "son", "sa", "ses", "au", "aux", "en", "y", "ça", "voici",
]);

// A string with no word the rule can read: punctuation, digits, accents,
// emoji, CJK. Four of them joined stay under four readable words whatever
// the separator, so the length property can join them with anything.
const NO_WORD_PIECES = ["...", "!!!", "42", "café", "über", "日本語", "🎉", "()", "-", "é", "œ", "'", " "];

describe("textLanguage answers cleanly for any generated text (#6173)", () => {
  it("never throws and always answers fr, en or null", () => {
    fc.assert(fc.property(fc.string(), (text) => {
      const answer = textLanguage(text);
      expect(["fr", "en", null]).toContain(answer);
    }), { seed: 6153, numRuns: 200 });
  });

  it("never throws on text of any length, up to very long", () => {
    fc.assert(fc.property(
      fc.array(fc.constantFrom(...NO_WORD_PIECES), { minLength: 0, maxLength: 200 }).map(parts => parts.join(" ")),
      (text) => {
        expect(["fr", "en", null]).toContain(textLanguage(text));
        expect(typeof looksFrench(text)).toBe("boolean");
      },
    ), { seed: 6153, numRuns: 60 });
  });

  it("keeps looksFrench exactly textLanguage(text) !== 'en'", () => {
    fc.assert(fc.property(fc.oneof(
      fc.string(),
      fc.array(fc.constantFrom(...FRENCH_SAMPLE, ...ENGLISH_SAMPLE), { minLength: 0, maxLength: 12 })
        .map(words => words.join(" ")),
    ), (text) => {
      expect(looksFrench(text)).toBe(textLanguage(text) !== "en");
    }), { seed: 6153, numRuns: 200 });
  });
});

describe("the length and stopword rules of shared/looks-french.ts (#6173)", () => {
  it("answers null for any text under four readable words, whatever the separator", () => {
    fc.assert(fc.property(
      fc.array(fc.constantFrom(...NO_WORD_PIECES), { minLength: 0, maxLength: 3 }),
      fc.constantFrom(" ", ",", ";", "\n", "\t", "-", " - ", ". "),
      (pieces, separator) => {
        expect(textLanguage(pieces.join(separator))).toBeNull();
      },
    ), { seed: 6153, numRuns: 60 });
  });

  it("answers null when no word is a stopword, however many there are", () => {
    fc.assert(fc.property(
      fc.array(fc.constantFrom("zzx", "qqp", "mnb", "kld", "wvr"), { minLength: 4, maxLength: 12 }),
      (words) => {
        expect(textLanguage(words.join(" "))).toBeNull();
      },
    ), { seed: 6153, numRuns: 60 });
  });

  it("shares no word between the English sample and the French stopword list", () => {
    for (const word of ENGLISH_SAMPLE) expect(FRENCH_STOPWORDS.has(word)).toBe(false);
  });

  it("reads fr from at least four French-list words and en from at least four English-list words", () => {
    fc.assert(fc.property(
      fc.array(fc.constantFrom(...FRENCH_SAMPLE), { minLength: 4, maxLength: 12 }),
      fc.array(fc.constantFrom(...ENGLISH_SAMPLE), { minLength: 4, maxLength: 12 }),
      (frenchWords, englishWords) => {
        expect(textLanguage(frenchWords.join(" "))).toBe("fr");
        expect(textLanguage(englishWords.join(" "))).toBe("en");
      },
    ), { seed: 6153, numRuns: 60 });
  });
});

describe("what a message carries around its words does not change the answer (#6173)", () => {
  const filler = fc.array(fc.constantFrom(...NO_WORD_PIECES), { minLength: 1, maxLength: 6 })
    .map(parts => parts.join(" "));

  it("ignores a fenced code block whatever its content", () => {
    fc.assert(fc.property(filler, (body) => {
      const plain = "le pas que vous " + body;
      expect(textLanguage("```" + body + "``` " + plain)).toBe(textLanguage(plain));
    }), { seed: 6153, numRuns: 60 });
  });

  it("ignores inline code whatever its content", () => {
    fc.assert(fc.property(filler, (body) => {
      const plain = "le pas que vous " + body;
      expect(textLanguage("`" + body + "` " + plain)).toBe(textLanguage(plain));
    }), { seed: 6153, numRuns: 60 });
  });

  it("ignores an https link whatever its path", () => {
    fc.assert(fc.property(filler, (body) => {
      const plain = "the and is this " + body;
      expect(textLanguage("https://example.org/" + body.replaceAll(" ", "-") + " " + plain)).toBe(textLanguage(plain));
    }), { seed: 6153, numRuns: 60 });
  });

  it("ignores the case of the words", () => {
    fc.assert(fc.property(
      fc.oneof(
        fc.array(fc.constantFrom(...FRENCH_SAMPLE), { minLength: 4, maxLength: 10 }),
        fc.array(fc.constantFrom(...ENGLISH_SAMPLE), { minLength: 4, maxLength: 10 }),
      ),
      (words) => {
        const text = words.join(" ");
        expect(textLanguage(text.toUpperCase())).toBe(textLanguage(text));
        expect(textLanguage(text.toLowerCase())).toBe(textLanguage(text));
      },
    ), { seed: 6153, numRuns: 60 });
  });
});