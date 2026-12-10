// Property tests for the rules that past fixes protect, family: reading what
// a person typed. The `/name` command rules in shared/skill-command.ts were
// fixed one bug at a time (a name glued to a word before it, a built-in
// shadowed by a skill, trailing punctuation ending a name). Each fix left a
// regression test for the one input that broke. These properties run the rules
// over generated names and requests so the next neighbour of a bug is caught
// before a person meets it. See #6173.
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { isSkillName } from "./skill-md.ts";
import { BUILT_IN_SLASH_COMMANDS, offersSkillCommand, parseSkillCommand, skillMentions } from "./skill-command.ts";

const BUILT_INS = [...BUILT_IN_SLASH_COMMANDS];

/** One segment of a generated skill name: a lowercase letter or digit. */
const nameSegmentArb = fc.stringMatching(/^[a-z0-9]{1,12}$/);

/** A generated skill name: segments of lowercase letters and digits joined by
 * single hyphens, under the length cap, so isSkillName accepts it. Built from
 * segments rather than random characters so generated names are valid by
 * construction and never collide with a built-in by accident. */
const skillNameArb = fc
  .array(nameSegmentArb, { minLength: 1, maxLength: 4 })
  .map(parts => parts.join("-"))
  .filter(name => isSkillName(name) && !BUILT_INS.includes(name));

/** A request a person typed: any text, with a trailing-space guard only where
 * needed. Trimming is part of the contract, so whitespace-heavy requests are
 * fair game. */
const requestArb = fc.string({ maxLength: 40 });

/** A run of the punctuation that ends a name. parseSkillCommand takes one or
 * more of them (`/name...` ends the name); a single mark would under-test the
 * rule the multi-mark form protects. */
const marksArb = fc.array(fc.constantFrom(".,;:!?"), { minLength: 1, maxLength: 3 }).map(parts => parts.join(""));

describe("parseSkillCommand on generated names and requests", () => {
  it("reads a leading /name and returns the trimmed request", () => {
    fc.assert(fc.property(skillNameArb, requestArb, (name, request) => {
      const parsed = parseSkillCommand("/" + name + " " + request, [name]);
      expect(parsed).toEqual({ name, request: request.trim() });
    }), { seed: 6153, numRuns: 60 });
  });

  it("reads the same command with leading spaces", () => {
    fc.assert(fc.property(skillNameArb, requestArb, fc.array(fc.constantFrom(" ", "\t"), { minLength: 1, maxLength: 3 }), (name, request, pad) => {
      const parsed = parseSkillCommand(pad.join("") + "/" + name + " " + request, [name]);
      expect(parsed).toEqual({ name, request: request.trim() });
    }), { seed: 6153, numRuns: 60 });
  });

  it("returns null when the name is not in the list of enabled skills", () => {
    fc.assert(fc.property(skillNameArb, skillNameArb, requestArb, (name, other, request) => {
      fc.pre(other !== name);
      expect(parseSkillCommand("/" + name + " " + request, [other])).toBeNull();
    }), { seed: 6153, numRuns: 60 });
  });

  it("never lets a built-in name run as a skill, even when it is in the list", () => {
    fc.assert(fc.property(fc.constantFrom(...BUILT_INS), requestArb, (name, request) => {
      expect(parseSkillCommand("/" + name + " " + request, [name])).toBeNull();
      expect(offersSkillCommand(name)).toBe(false);
    }), { seed: 6153, numRuns: 60 });
  });

  it("treats text that does not start with / as ordinary text", () => {
    fc.assert(fc.property(skillNameArb, requestArb, fc.array(nameSegmentArb, { minLength: 0, maxLength: 2 }).map(parts => parts.join(" ")), (name, request, prefix) => {
      fc.pre(prefix.length > 0 && !prefix.startsWith("/"));
      expect(parseSkillCommand(prefix + name + " " + request, [name])).toBeNull();
    }), { seed: 6153, numRuns: 60 });
  });
});

describe("offersSkillCommand on generated names", () => {
  it("is true exactly when isSkillName accepts the name and it is not a built-in", () => {
    fc.assert(fc.property(
      fc.oneof(
        skillNameArb,
        fc.constantFrom(...BUILT_INS),
        fc.string({ maxLength: 12 }).filter(text => !isSkillName(text)),
      ),
      (name) => {
        expect(offersSkillCommand(name)).toBe(isSkillName(name) && !BUILT_INS.includes(name));
      },
    ), { seed: 6153, numRuns: 60 });
  });
});

describe("skillMentions on generated messages", () => {
  it("never repeats a name and offers every name it finds", () => {
    fc.assert(fc.property(
      fc.array(skillNameArb, { minLength: 1, maxLength: 5 }),
      fc.constantFrom(" ", "  ", "\t", " then ", " and "),
      (names, glue) => {
        const text = names.map(name => "/" + name).join(glue);
        const found = skillMentions(text);
        expect(found.length).toBe(new Set(found).size);
        for (const name of found) expect(offersSkillCommand(name)).toBe(true);
      },
    ), { seed: 6153, numRuns: 60 });
  });

  it("finds a name followed by final punctuation", () => {
    fc.assert(fc.property(skillNameArb, marksArb, fc.option(fc.constantFrom(")", " x", " x y")), (name, marks, tail) => {
      const text = "/" + name + marks + (tail ?? "");
      const found = skillMentions(text);
      expect(found).toContain(name);
    }), { seed: 6153, numRuns: 60 });
  });

  it("does not find a name glued to a word before it", () => {
    fc.assert(fc.property(skillNameArb, fc.stringMatching(/^[a-z0-9]{1,8}$/), (name, word) => {
      fc.pre(word.length > 0);
      const found = skillMentions("a" + word + "/" + name);
      expect(found).not.toContain(name);
    }), { seed: 6153, numRuns: 60 });
  });
});