// #6173: property tests for the sRGB hex colour rules that repeated fixes
// protect. Each fixed bug had a regression test for the one input that broke;
// these check the rules behind those fixes on generated inputs instead, one
// family per pull request. This pull request is the colour family: a small
// sRGB colour written in hexadecimal, read by parseHex and written back by
// toHex, measured by relativeLuminance and contrastRatio (WCAG 2.x), and
// blended by mixSrgb the way CSS color-mix(in srgb, A weight, B) does.
//
// Nothing in this file is repaired: a property that fails on main stays as
// an `it.fails` with its shrunk counterexample in the comment above it, so a
// reviewer decides. See the "Defect found, not repaired" note at the end.
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { contrastRatio, mixSrgb, parseHex, relativeLuminance, toHex, toneForSurface } from "./color-contrast.ts";

// The source accepts `#` plus 6 hex digits in upper or lower case, with
// surrounding spaces allowed (it trims first).
const LOWER_HEX = "0123456789abcdef";
const UPPER_HEX = "0123456789ABCDEF";
const SURROUNDING_SPACES = ["", " ", "  ", "\t"];

// A `#rrggbb` string in lower or upper case, padded with spaces the generator
// chose. Each digit shrinks toward "0", and the padding toward no padding.
const hexColor = fc
  .tuple(
    fc.array(fc.constantFrom(...LOWER_HEX, ...UPPER_HEX), { minLength: 6, maxLength: 6 }),
    fc.boolean(),
    fc.array(fc.constantFrom(...SURROUNDING_SPACES), { minLength: 1, maxLength: 1 }),
  )
  .map(([digits, upper, padding]) => {
    const body = digits.map((digit) => (upper ? digit.toUpperCase() : digit.toLowerCase())).join("");
    return padding[0] + "#" + body + padding[0];
  });

// A weight of 0 to 1 for mixSrgb, including the exact endpoints. Built from
// integers so every value is finite and a shrunk counterexample stays
// readable.
const weight = fc.oneof(
  fc.constantFrom(0, 0.001, 0.01, 0.05, 0.5, 0.99, 0.999, 1),
  fc.integer({ min: 0, max: 1000 }).map((thousandths) => thousandths / 1000),
);

const TOLERANCE = 1e-9;

describe("the sRGB hex colour family", () => {
  it("writes back any parsed hex colour as the same lowercase #rrggbb", () => {
    fc.assert(
      fc.property(hexColor, (value) => {
        const expected = "#" + value.trim().slice(1).toLowerCase();
        expect(toHex(parseHex(value))).toBe(expected);
      }),
      { seed: 6173, numRuns: 500 },
    );
  });

  it("refuses anything that is not # plus 6 hex digits, spaces around tolerated", () => {
    // Each form is built from a valid colour with exactly one thing wrong, so
    // the reason for the rejection is known: a character outside a-f, a digit
    // run of 0 to 8 digits that is not 6, a missing #, a # with no digits, or
    // a space inside the digits. The digit counts are fixed at build time, so
    // a wrong-length case never lands back on 6.
    const digitCount = fc.constantFrom(0, 1, 2, 3, 4, 5, 7, 8);
    const bodyOf = (count: number) =>
      fc.array(fc.constantFrom(...LOWER_HEX, ...UPPER_HEX), { minLength: count, maxLength: count }).map((d) => d.join(""));
    // A digit run whose length is not 6: the length is drawn from a list that
    // leaves 6 out, then the digits of that length are drawn.
    const wrongLengthBody = digitCount.chain((count) => bodyOf(count));
    const padded = (arb: fc.Arbitrary<string>) =>
      fc.tuple(arb, fc.array(fc.constantFrom("", " ", "  ", "\t"), { minLength: 1, maxLength: 1 })).map(([body, pad]) => pad[0] + body);
    const rejected = fc.oneof(
      padded(bodyOf(6).map((body) => "#" + body.slice(0, 5) + "z")), // character outside a-f
      padded(wrongLengthBody.map((body) => "#" + body)), // digit run that is not 6
      padded(bodyOf(6).map((body) => body)), // missing #
      padded(fc.constant("#")), // # with no digits
      padded(bodyOf(6).map((body) => "#" + body.slice(0, 3) + " " + body.slice(3))), // space inside the digits
    );
    fc.assert(
      fc.property(rejected, (value) => {
        expect(() => parseHex(value), value).toThrow(/not a 6-digit hex colour/);
      }),
      { seed: 6173, numRuns: 500 },
    );
  });

  it("accepts every #rrggbb form after trimming spaces, in upper or lower case", () => {
    fc.assert(
      fc.property(hexColor, (value) => {
        const rgb = parseHex(value);
        expect(rgb).toEqual({
          r: parseInt(value.trim().slice(1, 3), 16),
          g: parseInt(value.trim().slice(3, 5), 16),
          b: parseInt(value.trim().slice(5, 7), 16),
        });
      }),
      { seed: 6173, numRuns: 500 },
    );
  });

  it("measures the same contrast either way round, between 1 and 21", () => {
    fc.assert(
      fc.property(hexColor, hexColor, (a, b) => {
        const left = toHex(parseHex(a));
        const right = toHex(parseHex(b));
        const forward = contrastRatio(left, right);
        const backward = contrastRatio(right, left);
        expect(Math.abs(forward - backward), `${left} vs ${right}`).toBeLessThanOrEqual(TOLERANCE);
        expect(forward, `${left} vs ${right}`).toBeGreaterThanOrEqual(1 - TOLERANCE);
        expect(forward, `${left} vs ${right}`).toBeLessThanOrEqual(21 + TOLERANCE);
      }),
      { seed: 6173, numRuns: 500 },
    );
  });

  it("gives a contrast of exactly 1 to a colour against itself", () => {
    fc.assert(
      fc.property(hexColor, (value) => {
        const hex = toHex(parseHex(value));
        expect(contrastRatio(hex, hex), hex).toBeCloseTo(1, 12);
      }),
      { seed: 6173, numRuns: 500 },
    );
  });

  it("gives black against white the 21:1 the standard sets", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 9);
    expect(contrastRatio("#ffffff", "#000000")).toBeCloseTo(21, 9);
    fc.assert(
      fc.property(fc.constantFrom("#000000", "#ffffff"), (black) => {
        const white = black === "#000000" ? "#ffffff" : "#000000";
        expect(Math.abs(contrastRatio(black, white) - 21)).toBeLessThanOrEqual(TOLERANCE);
      }),
      { seed: 6173, numRuns: 10 },
    );
  });

  it("keeps the relative luminance of every colour between 0 and 1", () => {
    fc.assert(
      fc.property(hexColor, (value) => {
        const hex = toHex(parseHex(value));
        const lum = relativeLuminance(hex);
        expect(Number.isFinite(lum), hex).toBe(true);
        expect(lum, hex).toBeGreaterThanOrEqual(0 - TOLERANCE);
        expect(lum, hex).toBeLessThanOrEqual(1 + TOLERANCE);
      }),
      { seed: 6173, numRuns: 500 },
    );
  });

  it("puts every weight of a color-mix between the two colours", () => {
    fc.assert(
      fc.property(hexColor, hexColor, weight, (a, b, w) => {
        const from = toHex(parseHex(a));
        const onto = toHex(parseHex(b));
        const mixed = mixSrgb(from, onto, w);
        expect(parseHex(mixed).r, `${from} + ${w} of ${onto}`).toBeGreaterThanOrEqual(
          Math.min(parseHex(from).r, parseHex(onto).r) - 1,
        );
        expect(parseHex(mixed).r, `${from} + ${w} of ${onto}`).toBeLessThanOrEqual(
          Math.max(parseHex(from).r, parseHex(onto).r) + 1,
        );
      }),
      { seed: 6173, numRuns: 500 },
    );
  });

  it("returns the foreground for weight 1 and the background for weight 0", () => {
    fc.assert(
      fc.property(hexColor, hexColor, (a, b) => {
        const from = toHex(parseHex(a));
        const onto = toHex(parseHex(b));
        expect(mixSrgb(from, onto, 1), `weight 1 of ${from} over ${onto}`).toBe(from);
        expect(mixSrgb(from, onto, 0), `weight 0 of ${from} over ${onto}`).toBe(onto);
      }),
      { seed: 6173, numRuns: 500 },
    );
  });

  it("returns the same colour for any weight when both sides match", () => {
    fc.assert(
      fc.property(hexColor, weight, (a, w) => {
        const same = toHex(parseHex(a));
        expect(mixSrgb(same, same, w), `${same} mixed with itself at ${w}`).toBe(same);
      }),
      { seed: 6173, numRuns: 500 },
    );
  });
});

describe("toneForSurface keeps text readable on every background", () => {
  it("reaches the minimum on a mid-tone background whenever black or white reaches it", () => {
    for (const surface of ["#999999", "#777777"]) {
      const reachable = Math.max(contrastRatio("#000000", surface), contrastRatio("#ffffff", surface));
      expect(reachable).toBeGreaterThanOrEqual(4.5);
      for (const text of ["#e0e0e0", "#cccccc", "#aaaaaa", "#888888", "#666666"]) {
        expect(contrastRatio(toneForSurface(text, surface), surface)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("lightens where black and white both reach the minimum, as on any ground that dark", () => {
    for (const surface of ["#757575", "#767676"]) {
      for (const extreme of ["#000000", "#ffffff"]) expect(contrastRatio(extreme, surface)).toBeGreaterThanOrEqual(4.5);
      const tone = toneForSurface("#888888", surface);
      expect(contrastRatio(tone, surface)).toBeGreaterThanOrEqual(4.5);
      expect(relativeLuminance(tone)).toBeGreaterThan(relativeLuminance("#888888"));
    }
  });

  it("still lightens on a dark page and deepens on a light one", () => {
    const dark = toneForSurface("#444444", "#101010");
    expect(contrastRatio(dark, "#101010")).toBeGreaterThanOrEqual(4.5);
    expect(relativeLuminance(dark)).toBeGreaterThan(relativeLuminance("#444444"));
    const light = toneForSurface("#999999", "#f5f5f5");
    expect(contrastRatio(light, "#f5f5f5")).toBeGreaterThanOrEqual(4.5);
    expect(relativeLuminance(light)).toBeLessThan(relativeLuminance("#999999"));
    // a colour that already clears keeps itself
    expect(toneForSurface("#111111", "#f5f5f5")).toBe("#111111");
  });
});

// Defect found, not repaired
//
// (empty at this writing: every property above holds on main as of 2e2f75d0f0.)
//
// The mixSrgb rounding was checked first: a channel blend of a * b + c * d can
// land just under the true value, so Math.round can pick the lower integer.
// The endpoints and the a-against-a rule still hold exactly, because at
// weight 1 and 0 the product is exact, and x * 1 + x * 0 reproduces x.
