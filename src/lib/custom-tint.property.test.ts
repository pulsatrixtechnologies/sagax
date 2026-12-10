// #6173, family "parsing what a person stated": the stored custom tint of
// src/lib/custom-tint.ts. A person states their own colour, duo-tone or mood
// once (custom:#rrggbb, custom-duo:#rrggbb,#rrggbb,<angle>,
// custom-mood:#rrggbb,#rrggbb,#rrggbb) and every app that reads it back reads
// it from this one function, so the form it accepts is the rule the past fixes
// protect: a colour written in another case, a short colour, a missing #, a
// colour where the angle belongs, an angle at 360 or more, a tint of another
// app, all read as no custom tint, and what is read keeps the person's colours
// exactly.
//
// These properties check that against a second reader written here from the
// form's description (split on the kind and on the commas, one to three
// #rrggbb colours, the duo-tone's angle a whole degree from 0 to 359, nothing
// else): what the parser reads is what the description says, for every
// generated string, for every near miss, and for every value that is not a
// string. The reference is the description, not the parser's regular
// expression, so a bug in the regular expression shows as a disagreement.
// Nothing here is repaired: a property that fails on main is kept with
// it.fails(...) and its shrunk counterexample, for a reviewer to decide.
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { CUSTOM_DEFAULTS, customKindOf, parseCustomTint, type CustomKind, type CustomTint } from "./custom-tint";

const HEX = "#[0-9a-f]{6}";
const KINDS = ["custom", "custom-duo", "custom-mood"] as const;

const HEX_RE = /^#[0-9a-f]{6}$/;
const isHex = (field: string) => HEX_RE.test(field);

/** The second reader, from the form's description: the kind, then one to
 *  three colours, the duo-tone's angle a whole degree from 0 to 359, nothing
 *  else read as a custom tint. */
function readStated(value: unknown): CustomTint | null {
  if (typeof value !== "string") return null;
  const colon = value.indexOf(":");
  if (colon < 0) return null;
  const kind = value.slice(0, colon) as CustomKind;
  if (!KINDS.includes(kind)) return null;
  const fields = value.slice(colon + 1).split(",");
  if (kind === "custom") return fields.length === 1 && isHex(fields[0]) ? { kind, color: fields[0] } : null;
  if (kind === "custom-duo") {
    if (fields.length !== 3 || !isHex(fields[0]) || !isHex(fields[1])) return null;
    // One to three digits, all of them digits, below 360: "005" is 5.
    if (!/^[0-9]{1,3}$/.test(fields[2])) return null;
    const angle = Number(fields[2]);
    return angle < 360 ? { kind, from: fields[0], to: fields[1], angle } : null;
  }
  return fields.length === 3 && fields.every(isHex) ? { kind, ground: fields[0], from: fields[1], to: fields[2] } : null;
}

/** The value read, written back in the form's text: the colours as read, the
 *  angle as the number it is. Only called on what parseCustomTint read. */
function writeBack(tint: CustomTint): string {
  if (tint.kind === "custom") return `custom:${tint.color}`;
  if (tint.kind === "custom-duo") return `custom-duo:${tint.from},${tint.to},${tint.angle}`;
  return `custom-mood:${tint.ground},${tint.from},${tint.to}`;
}

/** A tint of the description, with its colours, its angle and the text of the
 *  form that states it: the description and the text are built together, so
 *  the text is the description's own. */
interface Stated {
  text: string;
  read: CustomTint;
}

function statedColor(color: string): Stated {
  return { text: `custom:${color}`, read: { kind: "custom", color } };
}
function statedDuo(from: string, to: string, angle: number): Stated {
  return { text: `custom-duo:${from},${to},${angle}`, read: { kind: "custom-duo", from, to, angle } };
}
function statedMood(ground: string, from: string, to: string): Stated {
  return { text: `custom-mood:${ground},${from},${to}`, read: { kind: "custom-mood", ground, from, to } };
}

const hexArb = fc.stringMatching(new RegExp(`^${HEX}$`));
const angleArb = fc.integer({ min: 0, max: 359 });
const kindArb = fc.constantFrom(...KINDS);

// The form's text, built from the description: one to three #rrggbb colours,
// the duo-tone's angle a whole degree from 0 to 359.
const statedArb: fc.Arbitrary<Stated> = fc.oneof(
  hexArb.map(statedColor),
  fc.tuple(hexArb, hexArb, angleArb).map(([a, b, n]) => statedDuo(a, b, n)),
  fc.tuple(hexArb, hexArb, hexArb).map(([a, b, c]) => statedMood(a, b, c)),
);

// Text around a valid tint: the shapes a person or another app may leave
// behind. Each is a valid tint with one part wrong, so the parser must read
// none of them as a custom tint.
const nearMissArb = fc.oneof(
  // A colour in upper case, at least one letter different from the lower case
  // the form reads: a colour the form's text never carries.
  hexArb.filter((c) => c !== c.toUpperCase()).map((c) => `custom:${c.toUpperCase()}`),
  hexArb.map((c) => `custom:${c.slice(1)}`),
  hexArb.map((c) => `custom:${c.slice(1, 4)}`),
  hexArb.chain((c) => fc.constantFrom(`custom:${c}${c.slice(1)}`, `custom:${c.slice(1)}${c}`, `custom:${c.slice(0, 5)}`, `custom:${c}0`)),
  hexArb.chain((c) => fc.constantFrom(`Custom:${c}`, `CUSTOM:${c}`, `customs:${c}`, `customs-${c}`, `custom-${c}`, ` custom:${c}`, `custom: ${c}`, `custom\t${c}`, `custom:${c} `, `custom:${c}\n`)),
  fc.tuple(hexArb, hexArb, angleArb).map(([a, b, n]) => `custom-duo:${a},${b},${n >= 360 ? n : n + 360}`),
  fc.tuple(hexArb, hexArb, angleArb).map(([a, b, n]) => `custom-mood:${a},${b},${n}`),
  fc.tuple(hexArb, hexArb).map(([a, b]) => `custom-duo:${a},${b}`),
  fc.tuple(hexArb, hexArb).map(([a, b]) => `custom-mood:${a},${b}`),
  fc.tuple(hexArb, hexArb, angleArb).map(([a, b, n]) => `custom:${a},${b},${n}`),
  fc.tuple(hexArb, hexArb, hexArb).map(([a, b, c]) => `custom-mood:${a},${b},${c},${a}`),
  fc.tuple(hexArb, hexArb, hexArb).map(([a, b, c]) => `custom:${a},${b},${c}`),
  fc.tuple(hexArb, hexArb).map(([a, b]) => `custom:${a},${b}`),
  fc.tuple(hexArb, hexArb, angleArb).map(([a, b, n]) => `custom-duo:${a},${b},${String(n).padStart(4, "0")}`),
  fc.tuple(hexArb, hexArb, angleArb).map(([a, b, n]) => `custom-duo:${a},${b},${n > 0 ? `+${n}` : `-${n}`}`),
  fc.tuple(hexArb, hexArb, angleArb).map(([a, b, n]) => `custom-duo:${a},${b},${n > 360 ? n : 360}`),
  kindArb.map((k) => `${k}:`),
  fc.constantFrom("", ":", "::", "custom", "custom-duo", "custom-mood", "red", "#7c5cff", "custom:#", "custom:#;", "custom::#7c5cff", "custom:#7c5cff:", "custom:#7c5cff;"),
  // Random text that can never state a tint: no ":" at all, or a ":" followed
  // by something the form's text never is.
  fc.stringMatching(/^[^:]{0,24}$/),
  fc.tuple(fc.stringMatching(/^[a-z-]{0,12}$/), fc.stringMatching(/^[a-z#,; ]{0,24}$/)).map(([kind, rest]) => `${kind}:${rest}`),
);

describe("parseCustomTint on what a person stated", () => {
  // A stated tint is exactly a kind, its commas and its #rrggbb colours, the
  // duo-tone's angle a whole degree from 0 to 359: the parser reads it as the
  // description says, and what it reads carries those colours and that angle.
  it("reads a stated tint exactly as the form's description says", () => {
    fc.assert(fc.property(statedArb, ({ text, read }) => {
      expect(parseCustomTint(text), JSON.stringify(text)).toEqual(read);
      expect(readStated(text), JSON.stringify(text)).toEqual(read);
    }), { numRuns: 500 });
  });

  // A near miss breaks the form in one place, so the description reads null:
  // whatever the parser reads must be what the description reads.
  it("reads no near miss as a custom tint", () => {
    fc.assert(fc.property(nearMissArb, (tint) => {
      const read = parseCustomTint(tint);
      expect({ read, stated: readStated(tint) }, JSON.stringify(tint)).toEqual({ read: null, stated: null });
    }), { numRuns: 1000 });
  });

  // What is read is the person's own text: writing the value read back in the
  // form's text gives the string that was stored, so the colours never change
  // on the way back.
  it("writes a read tint back as the string it came from", () => {
    fc.assert(fc.property(statedArb, ({ text }) => {
      const read = parseCustomTint(text);
      expect(read && writeBack(read), JSON.stringify(text)).toBe(text);
    }), { numRuns: 1000 });
  });

  // The function takes unknown: a stored value may be anything, and anything
  // that is not a string is no custom tint, never an error.
  it("reads null for any value that is not a string and never throws", () => {
    fc.assert(fc.property(fc.anything(), (value) => {
      if (typeof value === "string") return;
      expect(parseCustomTint(value), typeof value).toBeNull();
      expect(customKindOf(value), typeof value).toBeNull();
    }), { numRuns: 500 });
  });

  // customKindOf is parseCustomTint reduced to its kind: it answers the kind
  // of what the parser read, null when the parser read nothing.
  it("answers the kind the parser read, and nothing else", () => {
    fc.assert(fc.property(fc.oneof(fc.string(), fc.anything()), (value) => {
      const read = parseCustomTint(value);
      expect(customKindOf(value), JSON.stringify(value)).toBe(read ? read.kind : null);
    }), { numRuns: 500 });
  });

  // Each kind opens on the tint written for it, so the default of a kind is a
  // stated tint of that kind: the first thing a custom swatch shows is read
  // back as its own kind.
  it("reads each default as a stated tint of its kind", () => {
    for (const [kind, value] of Object.entries(CUSTOM_DEFAULTS) as [CustomKind, string][]) {
      const read = parseCustomTint(value);
      expect(read, `${kind}: ${value}`).toEqual(readStated(value));
      expect(read?.kind, `${kind}: ${value}`).toBe(kind);
      expect(customKindOf(value), value).toBe(kind);
      expect(read && writeBack(read), value).toBe(value);
    }
  });
});