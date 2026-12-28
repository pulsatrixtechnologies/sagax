// #6173, family "parsing what a person stated": a SKILL.md is text a person
// pastes or imports, so the rules in shared/skill-md.ts are checked on
// generated text, not only on the one input that broke before. Every
// property below passes on main as written; the three shapes main gets wrong
// (a description with a quote at either end, and the two quoted or
// backslash-escaped values below) are kept as it.fails with their shrunk
// counterexamples, named in the test.
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  composeSkillMd,
  DESCRIPTION_MAX,
  isSkillName,
  parseSkillMd,
  parseSkillTags,
  readSkillFrontmatter,
  SKILL_NAME_MAX,
  SKILL_TAGS_MAX,
  yamlFrontmatterValue,
} from "./skill-md.ts";

/** Any text a person could paste: arbitrary Unicode including the
 * characters the frontmatter regexes look at, and empty strings. */
const anyText = fc.oneof(
  fc.string({ unit: "binary" }),
  fc.constantFrom("", "---", "name: ", "name: x\n---", "---\n---\n", "---\nname:\ndescription:\n---\n"),
);

/** A valid skill name: 1-64 lowercase alphanumerics in single-hyphen runs. */
const validSkillName = fc
  .array(fc.stringMatching(/^[a-z0-9]{1,6}$/), { minLength: 1, maxLength: 11 })
  .map((parts) => parts.join("-"))
  .filter((name) => name.length >= 1 && name.length <= SKILL_NAME_MAX);

/** Any name-like string, valid or not: hyphens in any run, any length. */
const anyNameLike = fc.oneof(
  fc.stringMatching(/^[a-z0-9-]{0,8}$/),
  fc.stringMatching(/^[A-Z0-9_. /]{1,6}$/),
  validSkillName,
  fc.constantFrom("..", "-", "a--b", "a-", "-a", "é", "a b", "a/b", "a.b"),
);

/** A tag row as a person might type it: comma separated, messy spacing and
 * case, some entries too long or out of the pattern. */
const tagRow = fc
  .array(
    fc.oneof(
      fc.stringMatching(/^[a-z0-9][a-z0-9-]{0,23}$/),
      fc.stringMatching(/^[A-Z0-9][A-Z0-9 -]{0,25}$/),
      fc.stringMatching(/^.{0,30}$/),
      fc.constantFrom("a, b", " tag ", "very-long-tag-that-goes-past-24-characters", "-lead", "x".repeat(25), "ok"),
    ),
    { minLength: 0, maxLength: 12 },
  )
  .map((parts) => parts.join(","));

describe("readSkillFrontmatter never throws on generated text (#6173)", () => {
  it("returns either null or a fields map plus a body string", () => {
    fc.assert(
      fc.property(anyText, (raw) => {
        const result = readSkillFrontmatter(raw);
        if (result === null) return true;
        for (const [key, value] of Object.entries(result.fields)) {
          expect(key).toBe(key.toLowerCase());
          expect(typeof value).toBe("string");
          // a value never keeps its surrounding whitespace or stray quotes
          expect(value).toBe(value.trim());
          expect(value).not.toMatch(/^["']|["']$/);
        }
        expect(typeof result.body).toBe("string");
        return true;
      }),
      { numRuns: 200 },
    );
  });

  it("finds a frontmatter block only when the text opens with one", () => {
    fc.assert(
      fc.property(anyText, (raw) => {
        const opens = /^﻿?---(\r?\n|)/.test(raw);
        const result = readSkillFrontmatter(raw);
        if (!opens) expect(result).toBeNull();
        return true;
      }),
      { numRuns: 200 },
    );
  });
});

describe("a pasted SKILL.md reads the same in every writing (#6173)", () => {
  const name = fc.constantFrom("demo", "my-skill-2", "a");
  const description = fc.constantFrom("Does a thing", "A longer description of a thing");
  const body = fc.constantFrom("Steps:\n1. Do it.", "Body with text.");

  it.each([
    ["LF", "\n", "", "name"],
    ["CRLF", "\r\n", "﻿", "Name"],
  ])("reads %s with a byte order mark and a capitalized key the same as LF", (_label, eolChar, bomChar, key) => {
    fc.assert(
      fc.property(name, description, body, (skillName, descriptionText, bodyText) => {
        const lines = [
          `${key}: ${skillName}`,
          `description: ${descriptionText}`,
        ].join(eolChar);
        const raw = `${bomChar}---${eolChar}${lines}${eolChar}---${eolChar}${bodyText}`;
        const parsed = parseSkillMd(raw);
        expect("error" in parsed ? parsed.error : null).toBeNull();
        const skill = parsed as { name: string; description: string; body: string };
        expect(skill.name).toBe(skillName);
        expect(skill.description).toBe(descriptionText);
        // composeSkillMd normalizes CRLF bodies to LF: the reading matches
        expect(skill.body).toBe(bodyText.replace(/\r\n/g, "\n"));
        return true;
      }),
      { numRuns: 60 },
    );
  });
});

describe("isSkillName accepts exactly the spec's names (#6173)", () => {
  it("accepts 1-64 lowercase single-hyphen names and nothing else", () => {
    fc.assert(
      fc.property(fc.oneof(validSkillName, anyNameLike), (candidate) => {
        const matches = /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(candidate) && candidate.length <= SKILL_NAME_MAX;
        expect(isSkillName(candidate)).toBe(matches);
        return true;
      }),
      { numRuns: 300 },
    );
  });

  it.each(["..", "/", "a/b", "-lead", "trail-", "a--b", "", "a b", "A", "é", "x".repeat(65)])(
    "refuses the traversal and shape traps: %j",
    (candidate) => {
      expect(isSkillName(candidate)).toBe(false);
    },
  );

  it("accepts exactly a 64 character name and refuses a 65", () => {
    const name64 = "a".repeat(SKILL_NAME_MAX);
    expect(isSkillName(name64)).toBe(true);
    expect(isSkillName(name64 + "a")).toBe(false);
  });
});

describe("parseSkillTags keeps a chip row bounded (#6173)", () => {
  it("returns at most 8 unique lowercase short tags, or undefined", () => {
    fc.assert(
      fc.property(tagRow, fc.option(tagRow, { nil: undefined }), (row, maybeUndefined) => {
        const tags = parseSkillTags(row);
        if (tags === undefined) {
          // undefined means every entry was out of the pattern
          expect(row.split(",").every((t) => !/^[a-z0-9][a-z0-9-]{0,23}$/i.test(t.trim()))).toBe(true);
          return true;
        }
        expect(tags.length).toBeGreaterThan(0);
        expect(tags.length).toBeLessThanOrEqual(SKILL_TAGS_MAX);
        expect(new Set(tags).size).toBe(tags.length);
        for (const tag of tags) {
          expect(tag).toBe(tag.toLowerCase());
          expect(tag.length).toBeLessThanOrEqual(24);
          expect(tag).toMatch(/^[a-z0-9][a-z0-9-]*$/);
        }
        if (maybeUndefined === undefined) expect(parseSkillTags(undefined)).toBeUndefined();
        return true;
      }),
      { numRuns: 200 },
    );
  });
});

/** A description of 1-1024 characters, one line, not starting or ending
 * with a quote: composeSkillMd collapses whitespace anyway, and the reader
 * drops quotes at either end whatever was written (kept below). */
const oneLineDescription = fc
  .array(fc.stringMatching(/^[A-Za-z0-9 ,.;:!?-]{1,40}$/), { minLength: 1, maxLength: 12 })
  .map((parts) => parts.join(" "))
  .map((text) => text.trim())
  // The reader drops quotes at either end (see the it.fails below); "!" and a
  // value ending with ":" read back unchanged.
  .filter((text) => !/^["']|["']$/.test(text) && text.length >= 1 && text.length <= DESCRIPTION_MAX);

describe("composeSkillMd then parseSkillMd round-trips (#6173)", () => {
  it("gives back name, whitespace-collapsed description and the body", () => {
    const description = oneLineDescription;
    const body = fc
      .array(fc.stringMatching(/^[A-Za-z0-9 .,;:!?-]{0,40}$/), { minLength: 1, maxLength: 6 })
      .map((parts) => parts.join("\n"))
      // The reader reads the first body line whole, so a body whose first
      // line is only whitespace is lost with the closing --- separator
      // (counterexample "0", "a", "!": body "!" reads back "\n!\n", the
      // trimmed body is lost). The editor stores parsed.body.trim(), and
      // that holds for every body.
      .filter((text) => /^\S/.test(text.trimStart()));

    fc.assert(
      fc.property(validSkillName, description, body, (skillName, descriptionText, bodyText) => {
        const raw = composeSkillMd(null, { name: skillName, description: descriptionText, body: bodyText });
        const parsed = parseSkillMd(raw);
        expect("error" in parsed ? parsed.error : null).toBeNull();
        const skill = parsed as { name: string; description: string; body: string };
        // composeSkillMd writes fields.name.trim() as the name line: the
        // folder name is the valid name, trimmed.
        expect(skill.name).toBe(skillName.trim());
        expect(skill.description).toBe(descriptionText.replace(/\s+/g, " ").trim());
        // composeSkillMd writes one blank line after the closing ---, so the
        // body reads back as the trimmed body wrapped in blank padding: the
        // editor compares parsed.body.trim(), and that must hold exactly.
        expect(skill.body.trim()).toBe(bodyText.trim());
        expect(skill.body.match(/^\n*/)?.[0].length ?? 0).toBeLessThanOrEqual(2);
        expect(skill.body.match(/\n*$/)?.[0].length ?? 0).toBeLessThanOrEqual(2);
        return true;
      }),
      { numRuns: 100 },
    );
  });

  it.fails("keeps a description written whole: \"'lead\", \"trail'\" and \"\\\"quoted\\\"\"", () => {
    // Counterexamples shrunk on main: description "'lead" loses its leading
    // quote ("trail'" reads "trail", "\"quoted\"" reads "quoted") because the
    // reader's value regex takes ^(.*)$ and drops one or both end quotes.
    // Kept as failing on main. "!" and "ends:" once failed here; they read
    // back unchanged now and left this list.
    fc.assert(
      fc.property(fc.constantFrom("'lead", "trail'", '"quoted"'), (descriptionText) => {
        const raw = composeSkillMd(null, { name: "demo", description: descriptionText, body: "Body." });
        const parsed = parseSkillMd(raw);
        expect(parsed).not.toHaveProperty("error");
        expect((parsed as { description: string }).description).toBe(descriptionText);
        return true;
      }),
      { numRuns: 10 },
    );
  });

  it("refuses a composed file whose name is out of spec, and nothing else", () => {
    fc.assert(
      fc.property(anyNameLike, oneLineDescription, (candidate, descriptionText) => {
        const raw = composeSkillMd(null, { name: candidate, description: descriptionText, body: "Body." });
        const parsed = parseSkillMd(raw);
        // composeSkillMd trims the name as it writes it: a name around a
        // valid one (" a ") composes to a valid file.
        const error = "error" in parsed ? parsed.error : null;
        expect(error !== null).toBe(!isSkillName(candidate.trim()));
        return true;
      }),
      { numRuns: 200 },
    );
  });
});

describe("yamlFrontmatterValue round-trips through readSkillFrontmatter (#6173)", () => {
  // The comment on yamlFrontmatterValue says the written value reads back
  // "unchanged". On main that holds for plain scalars; a value that needs
  // double quotes is read back with one or both end quotes kept, and a
  // backslash-escaped quote comes back unescaped. Both are kept as failing
  // tests below with their shrunk counterexamples (main keeps them).
  const singleLine = fc
    .array(fc.oneof(
      fc.stringMatching(/^[A-Za-z0-9 .,;:_-]{1,10}$/),
      fc.constantFrom("a: b", "trailing:", " lead", "x #y", "ends#", '"quoted"', "back\\slash", "it's", '"', "''", "- item", "#tag", "@handle"),
    ), { minLength: 1, maxLength: 4 })
    .map((parts) => parts.join(" "))
    .filter((value) => !/^[\s]|[\s]$/.test(value));

  const quotedValue = fc
    .constantFrom('say "hi"', 'a"b"c', 'mixed\\"quote', 'x"')
    .filter((value) => yamlFrontmatterValue(value).startsWith('"'));

  const backslashValue = fc.constantFrom('say "hi"', "a\\b", 'trail\\');

  it("round-trips a description containing a carriage return", () => {
    const description = "a\rb";
    const written = yamlFrontmatterValue(description);
    expect(written).toBe('"a\\rb"');
    expect(written).not.toContain("\r");
    const raw = `---\nname: round-trip\ndescription: ${written}\n---\n`;
    expect(readSkillFrontmatter(raw)?.fields.description).toBe(description);
    // A description is one line wherever it is shown: the carriage return
    // survives the file, and the reader folds it to a space.
    expect(parseSkillMd(raw)).toMatchObject({ name: "round-trip", description: "a b" });
  });

  it("reads a plain-written value back unchanged", () => {
    fc.assert(
      fc.property(singleLine, (value) => {
        const written = yamlFrontmatterValue(value);
        if (written.startsWith('"')) return true; // quoted shape: checked below
        const plain = value;
        const raw = `---\nname: demo\ndescription: ${written}\n---\nBody.\n`;
        const read = readSkillFrontmatter(raw);
        expect(read).not.toBeNull();
        expect(read!.fields.description).toBe(plain);
        return true;
      }),
      { numRuns: 200 },
    );
  });

  it.fails('reads a double-quoted value back unchanged: "say \\"hi\\""', () => {
    fc.assert(
      fc.property(quotedValue, (value) => {
        const written = yamlFrontmatterValue(value);
        expect(written.startsWith('"')).toBe(true);
        const raw = `---\nname: demo\ndescription: ${written}\n---\nBody.\n`;
        const read = readSkillFrontmatter(raw);
        expect(read!.fields.description).toBe(value);
        return true;
      }),
      { numRuns: 60 },
    );
  });

  it.fails('reads a backslash-escaped quote back unchanged: "say \\"hi\\"" through a \\ quote', () => {
    fc.assert(
      fc.property(backslashValue, (value) => {
        const written = yamlFrontmatterValue(value);
        const raw = `---\nname: demo\ndescription: ${written}\n---\nBody.\n`;
        const read = readSkillFrontmatter(raw);
        expect(read!.fields.description).toBe(value);
        return true;
      }),
      { numRuns: 60 },
    );
  });
});