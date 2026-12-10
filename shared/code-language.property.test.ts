// #6173: property tests for the rules behind shared/code-language.ts, which
// reads a file's language from the path a person stated (the grammar for the
// syntax colours of a code block, and the label a code-change card shows).
// The source file itself is not changed here: a property that fails on main
// is kept as it.fails, with its shrunk counterexample in the comment above it.
//
// The generators use only fc.string, fc.array, fc.oneof, fc.constantFrom and
// fc.constant: the installed build of fast-check here has no fc.char,
// fc.stringOf or fc.fullUnicodeString, so an earlier draft of this file did
// not compile. Unicode and long paths are built from arrays of characters
// instead.
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { codeLanguageLabel, languageOf } from "./code-language.ts";

// The reference table, written out here so a property holds to a list a
// person can read rather than to the implementation's own map.
const ALIASES: Readonly<Record<string, string>> = {
  mjs: "javascript", cjs: "javascript", mts: "typescript", cts: "typescript",
  h: "c", hpp: "cpp", hh: "cpp", jsonl: "json", yml: "yaml", zsh: "bash", env: "bash",
};

// Characters a person may type into a path: letters, digits, dots, shell
// characters, quotes and accents.
const PATH_CHARS = fc.constantFrom(
  "a", "Z", "0", "9", ".", "-", "_", "/", " ", "'", '"', "\\", "(", ")", "#", "@", "+",
  "é", "ü", "Ω", "漢", "́",
);

// A path piece with no "/" in it: a name as a person states one.
const NAME = fc.array(PATH_CHARS, { minLength: 0, maxLength: 14 })
  .map((chars) => chars.join("").replaceAll("/", "x"));

// A folder path, empty or not, as it sits in front of a name.
const FOLDER = fc.array(fc.array(fc.constantFrom("a", "b", "Deploy", "src", "x y", "α", "漢"), { minLength: 1, maxLength: 3 })
  .map((parts) => parts.join(""))
  .map((part) => part.replaceAll("/", "x")), { minLength: 0, maxLength: 3 })
  .map((parts) => (parts.length === 0 ? "" : parts.join("/") + "/"));

const NAME_WITHOUT_DOT = NAME.filter((name) => !name.includes("."));
const NAME_WITH_DOT = NAME.filter((name) => name.includes("."));

describe("languageOf", () => {
  // Splitting any string on "/" always leaves at least one piece, so a
  // language is always answered, however odd the path is.
  it("never throws for any path and answers with a lower-case string", () => {
    const path = fc.oneof(
      NAME,
      fc.constant(""),
      fc.constant("/"),
      fc.constant("a/b/"),
      fc.array(PATH_CHARS, { minLength: 500, maxLength: 900 }).map((chars) => chars.join("")),
      fc.constant("é".repeat(400)),
      fc.constant("漢".repeat(400)),
      fc.tuple(FOLDER, NAME).map(([folder, name]) => folder + name),
    );
    fc.assert(fc.property(path, (p) => {
      const grammar = languageOf(p);
      expect(typeof grammar).toBe("string");
      expect(grammar).toBe(grammar.toLowerCase());
    }));
  });

  // Only the piece after the last "/" is read, so the folders in front of a
  // name cannot change what that name alone answers.
  it("depends only on the last segment after the slashes", () => {
    fc.assert(fc.property(NAME_WITHOUT_DOT, FOLDER, (name, folder) => {
      expect(languageOf(folder + name)).toBe(languageOf(name));
    }));
  });

  // The name is read lower cased, so no part of the path's casing can change
  // the answer.
  it("does not depend on the casing of the path", () => {
    fc.assert(fc.property(fc.oneof(NAME, FOLDER, fc.constant("Dockerfile"), fc.constant("Makefile"), NAME_WITH_DOT), (p) => {
      expect(languageOf(p.toLowerCase())).toBe(languageOf(p));
      expect(languageOf(p.toUpperCase())).toBe(languageOf(p));
    }));
  });

  // The two whole-name languages are matched after lower casing, so the
  // folder in front never hides them.
  it("answers dockerfile and makefile for those names in any folder", () => {
    fc.assert(fc.property(
      fc.constantFrom("dockerfile", "DOCKERFILE", "Dockerfile", "DockerFile", "makefile", "Makefile", "MAKEFILE", "MaKeFiLe"),
      fc.constantFrom("", "src/", "a/b/c/", "Deploy/", "x y/", "α/"),
      (name, folder) => {
        expect(languageOf(folder + name)).toBe(name.toLowerCase());
      },
    ));
  });

  // Each listed extension is an alias with one fixed answer, read after
  // lower casing, behind any folder and any base name.
  it("answers the listed extensions with the answer written in the table", () => {
    fc.assert(fc.property(
      fc.constantFrom(...Object.keys(ALIASES)),
      FOLDER,
      NAME.filter((name) => name.length > 0 && !name.includes(".")),
      (ext, folder, base) => {
        const expected = ALIASES[ext]!;
        expect(languageOf(folder + base + "." + ext)).toBe(expected);
        expect(languageOf(folder + base + "." + ext.toUpperCase())).toBe(expected);
      },
    ));
  });

  // An extension the table does not hold is answered as the person typed it,
  // lower cased: they see the language they named.
  it("answers an extension outside the table as it is, lower cased", () => {
    fc.assert(fc.property(
      fc.constantFrom("txt", "TOML", "lua", "tsx", "jsx", "cs", "py", "rs", "md", "v", "f90", "XML"),
      fc.constantFrom("", "src/", "Deploy/", "x y/"),
      (ext, folder) => {
        expect(languageOf(folder + "notes." + ext)).toBe(ext.toLowerCase());
      },
    ));
  });

  // A name with no "." has no extension to read, so the language is empty
  // and the caller falls back to its own label.
  it("answers the empty string for a name without a dot", () => {
    fc.assert(fc.property(fc.oneof(NAME_WITHOUT_DOT, FOLDER.map((folder) => folder + "notes"), NAME_WITHOUT_DOT), (name) => {
      expect(languageOf(name)).toBe("");
    }));
  });
});

describe("codeLanguageLabel", () => {
  // With no language read from the path, the label is exactly the caller's
  // plain-text word: nothing is invented.
  it("answers the caller's plain text exactly when the path holds no language", () => {
    fc.assert(fc.property(
      fc.oneof(NAME_WITHOUT_DOT, FOLDER.map((folder) => folder + "notes")),
      fc.oneof(fc.constant(""), fc.constant("Plain text"), fc.constant("Texte brut"), fc.array(PATH_CHARS, { minLength: 1, maxLength: 20 }).map((chars) => chars.join(""))),
      (pathArb, text) => {
        expect(codeLanguageLabel(pathArb, text)).toBe(text);
      },
    ));
  });

  // The label never throws, for any path and any plain-text word: it answers
  // either the plain text or a capitalised language.
  it("never throws for any path and any plain text", () => {
    fc.assert(fc.property(
      fc.oneof(NAME, fc.constant(""), fc.constant("/"), fc.array(PATH_CHARS, { minLength: 300, maxLength: 600 }).map((chars) => chars.join("")), fc.constant("é".repeat(300))),
      fc.oneof(fc.constant(""), fc.constant("Plain text"), fc.constant("Texte brut"), fc.array(PATH_CHARS, { minLength: 0, maxLength: 20 }).map((chars) => chars.join(""))),
      (path, text) => {
        expect(typeof codeLanguageLabel(path, text)).toBe("string");
      },
    ));
  });
});