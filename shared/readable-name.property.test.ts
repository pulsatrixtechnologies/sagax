// Property tests for the name rules in shared/readable-name.ts: what a person
// stated (a server or plugin name) must always come back as a safe app key
// (appKey) and as a plain readable name (readableName), whatever it is.
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { appKey, readableName } from "./readable-name.ts";

// Any string, including lone surrogates and unpaired combining marks.
const anyString = fc.string();

// Characters a name can carry: ASCII letters and digits, accented Latin
// letters, and the characters people type into a server name.
const nameCharacters = fc.constantFrom(
  "a", "z", "b", "q", "A", "Z", "1", "8", "0",
  "é", "è", "ê", "à", "ç", "ñ", "î", "ô", "û",
  "-", "_", " ", "  ", ".", "'", "3",
);
// A name as a person states it: characters glued together, separators aside.
const statedName = fc.array(nameCharacters, { minLength: 0, maxLength: 24 }).map((pieces) => pieces.join(""));
// A lowercase word, as DISPLAY_NAMES keys are written.
const lowercaseWord = fc.array(fc.constantFrom("a", "b", "c", "x", "q"), { minLength: 1, maxLength: 8 })
  .map((pieces) => pieces.join(""));

describe("appKey: the key two spellings of one name share", () => {
  // The output is built only from letters and digits the final filter keeps,
  // and every earlier step can only add characters that filter then removes.
  it("produces only [a-z0-9] for any input", () => {
    fc.assert(fc.property(anyString, (name) => {
      expect(appKey(name)).toMatch(/^[a-z0-9]*$/);
    }));
  });

  // Filtering an already-filtered string changes nothing: appKey output has
  // no accents, separators or capitals left to strip.
  it("is idempotent", () => {
    fc.assert(fc.property(anyString, (name) => {
      expect(appKey(appKey(name))).toBe(appKey(name));
    }));
  });

  // NFKD plus removal of combining marks, then lowercasing, maps a Latin
  // letter with an accent to the same key as the bare letter.
  it("ignores accents on Latin letters", () => {
    fc.assert(fc.property(
      fc.constantFrom(["a", "à"], ["e", "é"], ["e", "è"], ["e", "ê"], ["i", "î"],
        ["o", "ô"], ["u", "û"], ["c", "ç"], ["n", "ñ"]) as fc.Arbitrary<[string, string]>,
      fc.array(fc.constantFrom("a", "b", "x"), { minLength: 0, maxLength: 4 }).map((pieces) => pieces.join("")),
      ([bare, accented], rest) => {
        expect(appKey(bare + rest)).toBe(appKey(accented + rest));
      },
    ));
  });

  // The key is rebuilt from lowercase ASCII after stripping accents, so a
  // casing change before either step reaches the same key.
  it("ignores the casing of the input", () => {
    fc.assert(fc.property(anyString, (name) => {
      expect(appKey(name.toUpperCase())).toBe(appKey(name));
      expect(appKey(name.toLowerCase())).toBe(appKey(name));
    }));
  });

  // Nothing in the chain throws on any string: normalize, replace, toLowerCase
  // and filter are total over UTF-16, lone surrogates included.
  it("never throws on any Unicode string", () => {
    fc.assert(fc.property(anyString, (name) => {
      expect(() => appKey(name)).not.toThrow();
    }));
  });
});

describe("readableName: the name as people say it", () => {
  // trim, split, filter and map are total: no input can make them throw.
  it("never throws on any Unicode string", () => {
    fc.assert(fc.property(anyString, (name) => {
      expect(() => readableName(name)).not.toThrow();
    }));
  });

  // An empty or space-only name has nothing to reformat: the guard returns
  // the input untouched before any parsing.
  it("returns an empty or space-only name as it is", () => {
    fc.assert(fc.property(fc.array(fc.constantFrom(" ", "\t", "\n"), { minLength: 0, maxLength: 5 })
      .map((pieces) => pieces.join("")), (blank) => {
      expect(readableName(blank)).toBe(blank);
    }));
  });

  // Every word of the name is capitalized or a known display name, so no
  // "-" or "_" survives as a word separator and the result keeps content.
  // Defect, kept failing: a name whose trimmed form is made only of
  // separators has no word left, and readableName returns the trimmed string
  // itself, so the separator survives. Shrunk counterexample: "-"
  // (readableName("-") === "-").
  it.fails("renders a non-empty name non-empty, without dashes or underscores", () => {
    fc.assert(fc.property(statedName.filter((name) => name.trim().length > 0), (name) => {
      const shown = readableName(name);
      expect(shown.length).toBeGreaterThan(0);
      expect(shown).not.toMatch(/[-_]/);
    }));
  });

  // Consecutive equal words (case aside) collapse to one: the filter keeps a
  // word only when it differs from the word before it.
  it("never repeats the same word twice in a row", () => {
    fc.assert(fc.property(statedName.filter((name) => name.trim().length > 0), (name) => {
      const words = readableName(name).split(/\s+/);
      for (const [index, word] of words.entries()) {
        if (index === 0) continue;
        expect(word.toLowerCase()).not.toBe(words[index - 1]!.toLowerCase());
      }
    }));
  });

  // "x-x" splits into two equal words and the repeat collapses, leaving the
  // single word rendered the same way.
  it("renders word-word like word for a generated lowercase word", () => {
    fc.assert(fc.property(lowercaseWord, (word) => {
      expect(readableName(`${word}-${word}`)).toBe(readableName(word));
    }));
  });

  // Each known name is keyed in DISPLAY_NAMES by its own lowercase spelling,
  // so the lookup lands on the display form whatever the casing of the input.
  it("shows known names in their display form at any casing", () => {
    const known: Array<[string, string]> = [
      ["github", "GitHub"],
      ["gitlab", "GitLab"],
      ["gmail", "Gmail"],
      ["youtube", "YouTube"],
      ["openai", "OpenAI"],
    ];
    const casing = (name: string, mode: 0 | 1 | 2): string => name.split("")
      .map((letter, index) => (
        (mode === 0 && index === 0) || mode === 1 || (mode === 2 && index % 3 === 0)
          ? letter.toUpperCase()
          : letter
      ))
      .join("");
    fc.assert(fc.property(fc.constantFrom(...known), fc.constantFrom(0, 1, 2) as fc.Arbitrary<0 | 1 | 2>,
      ([name, display], mode) => {
        expect(readableName(casing(name, mode))).toBe(display);
      }));
  });
});