// Property tests for meanNormalize (the speaker model's `global-mean` step):
// subtract each bin's mean over time from the log mel features fbank produces.
// One family: removing the mean of every column. Generated rows are Float32Array
// of length BINS (80), values in -100..100. Every property holds on main; no
// source change.
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { meanNormalize } from "./fbank";

// src/lib/voice-mode/fbank.ts line 11: const BINS = 80 (not exported; the rows
// fbank emits are Float32Array(80), so the tests pin that shape).
const BINS = 80;
// Float32 accumulation margin: a column of up to 40 values around +-100 sums to
// about +-4000, and float32 steps there are about 0.0005 wide, so 1e-3 covers
// the sum and the divide.
const EPS = 1e-3;

const row = fc.array(fc.float({ noNaN: true, noDefaultInfinity: true, min: -100, max: 100 }), {
  minLength: BINS,
  maxLength: BINS,
}).map((values) => Float32Array.from(values));

// Rows of length BINS only, or an empty list; 0..40 rows. The rows go through
// a second Float32Array copy so every property below can shift a copy while the
// generator's own arrays stay untouched.
const makeRows = (rows: Float32Array[]) => rows.map((line) => Float32Array.from(line));
const frameList = fc.array(row, { minLength: 0, maxLength: 40 }).map(makeRows);

describe("meanNormalize on generated filter bank frames", () => {
  it("an empty list gives an empty list", () => {
    fc.assert(fc.property(fc.constant([] as Float32Array[]), (rows) => {
      expect(meanNormalize(rows)).toHaveLength(0);
    }));
  });

  it("keeps one row per input row, each of length BINS", () => {
    fc.assert(fc.property(frameList, (rows) => {
      const out = meanNormalize(rows);
      expect(out).toHaveLength(rows.length);
      for (const line of out) expect(line).toHaveLength(BINS);
    }));
  });

  it("makes every output column mean zero", () => {
    fc.assert(fc.property(frameList, (rows) => {
      if (rows.length === 0) return;
      const out = meanNormalize(rows);
      for (let b = 0; b < BINS; b++) {
        let sum = 0;
        for (const line of out) sum += line[b]!;
        expect(Math.abs(sum / out.length)).toBeLessThanOrEqual(EPS);
      }
    }));
  });

  it("one row becomes one row of zeros", () => {
    fc.assert(fc.property(row, (only) => {
      const out = meanNormalize([Float32Array.from(only)]);
      expect(out).toHaveLength(1);
      // vitest 5 toBe uses Object.is, which tells -0 from +0. A row whose
      // single -0 bin sits against a 0 mean gives -0 back ((-0) - 0 is -0);
      // every bin is zero in value either way, so the sign is not asserted.
      for (let b = 0; b < BINS; b++) {
        expect(out[0]![b]! === 0).toBe(true);
        expect(Math.abs(out[0]![b]!)).toBe(0);
      }
    }));
  });

  it("does not modify its input", () => {
    fc.assert(fc.property(frameList, (rows) => {
      const before = rows.map((line) => Float32Array.from(line));
      const out = meanNormalize(rows);
      for (let i = 0; i < rows.length; i++) {
        expect(rows[i]).toEqual(before[i]);
        // the returned rows are fresh, not the input rows themselves
        if (rows.length > 0) expect(out[i]).not.toBe(rows[i]);
      }
    }));
  });

  it("adding the same constant k to a column does not change the output", () => {
    fc.assert(fc.property(
      fc.array(row, { minLength: 1, maxLength: 40 }),
      fc.integer({ min: -50, max: 50 }).map((k) => k / 2), // k in -50..50, half steps
      fc.nat({ max: BINS - 1 }),
      (rows, k, bin) => {
        const shifted = rows.map((line) => {
          const copy = Float32Array.from(line);
          copy[bin] = copy[bin]! + k;
          return copy;
        });
        const plain = meanNormalize(rows);
        const moved = meanNormalize(shifted);
        for (let i = 0; i < rows.length; i++) {
          for (let b = 0; b < BINS; b++) {
            expect(Math.abs(moved[i]![b]! - plain[i]![b]!)).toBeLessThanOrEqual(EPS);
          }
        }
      },
    ));
  });

  it("the difference between two output rows equals the difference between the same input rows", () => {
    fc.assert(fc.property(
      fc.array(row, { minLength: 1, maxLength: 40 }),
      fc.nat({ max: 39 }),
      fc.nat({ max: 39 }),
      (rows, iRaw, jRaw) => {
        const i = iRaw % rows.length;
        const j = jRaw % rows.length;
        const out = meanNormalize(rows);
        for (let b = 0; b < BINS; b++) {
          const inDiff = rows[i]![b]! - rows[j]![b]!;
          const outDiff = out[i]![b]! - out[j]![b]!;
          expect(Math.abs(outDiff - inDiff)).toBeLessThanOrEqual(EPS);
        }
      },
    ));
  });
});