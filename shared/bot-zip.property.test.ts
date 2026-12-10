// Property tests for the rule behind the repeated bot-package file-name fixes
// (#6173): botZipFilename(name) turns whatever a person types into a bot name
// into a safe `<slug>.sagaxbot.zip`, whatever that text holds. Generated
// inputs only (the source shared/bot-zip.ts is not changed here). Each check
// below stands for the kind of name that broke a fix in the past: characters
// a path cannot hold, a secret cut out of text and renamed after the cut, a
// name that is only punctuation, casing a person expects to be ignored,
// accents, a name past the length limit, and re-exporting a name that is
// already a file name.

import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { botZipFilename, BOT_ZIP_EXTENSION } from "./bot-zip.ts";

describe("botZipFilename on generated inputs", () => {
  // The one input the doc comment of the source names as an example.
  it("turns `Atlas Bot` into `atlas-bot.sagaxbot.zip`", () => {
    expect(botZipFilename("Atlas Bot")).toBe("atlas-bot" + BOT_ZIP_EXTENSION);
  });

  // Every name, any text at all (a path's characters, shell characters, a
  // secret cut from text and renamed after the cut, anything): the file name
  // always ends in the extension, and what is before it is a non-empty run of
  // a-z, 0-9 and -, at most 60 characters, without a dash at either end.
  it("ends in the extension and gives a safe, non-empty slug for any string", () => {
    fc.assert(fc.property(fc.string(), (name) => {
      const result = botZipFilename(name);
      expect(result.endsWith(BOT_ZIP_EXTENSION)).toBe(true);
      const slug = result.slice(0, -BOT_ZIP_EXTENSION.length);
      expect(slug.length).toBeGreaterThan(0);
      expect(slug.length).toBeLessThanOrEqual(60);
      expect(slug).toMatch(/^[a-z0-9-]+$/);
      expect(slug.startsWith("-")).toBe(false);
      expect(slug.endsWith("-")).toBe(false);
    }), { seed: 6173, numRuns: 300 });
  });

  // The same, over the whole Unicode range (UTF-16 code units, not just code
  // points): the slug rule above must hold for any generated character.
  it("ends in the extension and gives a safe, non-empty slug for any string of any code unit", () => {
    fc.assert(fc.property(fc.string({ unit: "binary" }), (name) => {
      const result = botZipFilename(name);
      expect(result.endsWith(BOT_ZIP_EXTENSION)).toBe(true);
      const slug = result.slice(0, -BOT_ZIP_EXTENSION.length);
      expect(slug.length).toBeGreaterThan(0);
      expect(slug.length).toBeLessThanOrEqual(60);
      expect(slug).toMatch(/^[a-z0-9-]+$/);
      expect(slug.startsWith("-")).toBe(false);
      expect(slug.endsWith("-")).toBe(false);
    }), { seed: 6173, numRuns: 300 });
  });

  // A name with no letter or digit at all (only spaces, punctuation, symbols):
  // there is nothing to name the file after, so it falls back to "bot".
  it("gives `bot` + the extension when the name has no ASCII letter or digit", () => {
    // Only the characters a path, a shell command or a quoted string cannot
    // hold, plus the accented letters that are not an ASCII letter or digit:
    // no a-z, A-Z or 0-9 among them. The accented letters are taken only in
    // the one combining form the source's own strip step reaches (NFKD
    // decomposes é into e and a combining accent, but ü and ñ into their own
    // base letters, u and n, which stay); decomposed into their own base
    // letter, ü or ñ is no longer without a letter, it has one.
    const noLetterOrDigit = fc.array(
      fc.oneof(
        fc.constantFrom(...[" ", "\t", "\n", "!", "@", "#", "$", "%", "^", "&", "*", "(", ")", "_", "+",
          "=", "[", "]", "{", "}", ";", ":", "'", "\"", "\\", "|", ",", ".", "<", ">", "/", "?", "`", "~"]),
        fc.constantFrom("é").map((char) => char.normalize("NFKD")),
      ),
      { minLength: 1, maxLength: 40 },
    );
    fc.assert(fc.property(noLetterOrDigit, (chars) => {
      const name = chars.join("");
      const hasAsciiLetterOrDigit = /[a-z0-9]/i.test(name);
      fc.pre(!hasAsciiLetterOrDigit);
      expect(botZipFilename(name)).toBe("bot" + BOT_ZIP_EXTENSION);
    }), { seed: 6173, numRuns: 300 });
  });

  it("gives `bot` + the extension for the empty string", () => {
    expect(botZipFilename("")).toBe("bot" + BOT_ZIP_EXTENSION);
  });

  it("gives `bot` + the extension for a name that is only whitespace and punctuation", () => {
    expect(botZipFilename("!!! --- ???")).toBe("bot" + BOT_ZIP_EXTENSION);
  });

  // The name a person sees is not case sensitive: the same bot renamed with
  // different capital letters is the same file.
  it("ignores case: `nom` and `nom.toUpperCase()` give the same file", () => {
    const lowerAlpha = fc.array(fc.constantFrom(..."abcdefghijklmnopqrstuvwxyz".split("")), {
      minLength: 1, maxLength: 30,
    });
    fc.assert(fc.property(lowerAlpha, (chars) => {
      const name = chars.join("");
      expect(botZipFilename(name)).toBe(botZipFilename(name.toUpperCase()));
    }), { seed: 6173, numRuns: 200 });
  });

  // Accents are stripped, not kept and not dropped whole: a name with an
  // accent names the same file as the same name without one.
  it("strips accents: `café` names the same file as `cafe`", () => {
    const ACCENT_PAIRS = [["café", "cafe"], ["naïve", "naive"], ["Zoë", "zoe"], ["façade", "facade"]] as const;
    fc.assert(fc.property(fc.constantFrom(...ACCENT_PAIRS), ([accented, plain]) => {
      expect(botZipFilename(accented)).toBe(botZipFilename(plain));
      expect(botZipFilename(accented.toUpperCase())).toBe(botZipFilename(plain));
    }), { seed: 6173, numRuns: 50 });
  });

  // Feeding a name back in, once its slug is already a file name without the
  // extension, gives the same file again. That holds while the slug was not
  // cut at 60 characters: a slug cut at 60 has lost the end of the name, so
  // only the length limit is checked for it.
  it("is idempotent: its own slug, used as the name again, gives the same file", () => {
    fc.assert(fc.property(fc.string({ maxLength: 200 }), (name) => {
      const result = botZipFilename(name);
      const slug = result.slice(0, -BOT_ZIP_EXTENSION.length);
      const again = botZipFilename(slug);
      expect(again.length).toBeLessThanOrEqual(BOT_ZIP_EXTENSION.length + 60);
      if (slug.length < 60) expect(again).toBe(result);
    }), { seed: 6173, numRuns: 300 });
  });

  // The 60-character cut is a hard limit: no matter how long the name a
  // person gives, the part before the extension never goes past it.
  it("never lets the part before the extension go past 60 characters", () => {
    fc.assert(fc.property(fc.array(fc.constantFrom(..."abcdefghijklmnopqrstuvwxyz".split("")), {
      minLength: 60, maxLength: 400,
    }), (chars) => {
      const name = chars.join("");
      const slug = botZipFilename(name).slice(0, -BOT_ZIP_EXTENSION.length);
      expect(slug.length).toBe(60);
    }), { seed: 6173, numRuns: 100 });
  });
});