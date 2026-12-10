// #6173, family "voice conversion to 16-bit PCM": the rules the past fixes
// to src/lib/voice-mode/audio.ts protect, stated as properties over generated
// inputs. toPcm16 mixes any number of float chunks down and resamples them to
// 16-bit PCM at `toRate`; rms() is one frame's loudness. Nothing here touches
// a browser API: both are pure functions on plain arrays.
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { rms, TARGET_RATE, toPcm16 } from "./audio";

// Rates a real device may hand over; 16000 is the target itself.
const rates = fc.constantFrom(8000, 16000, 22050, 44100, 48000);

// Any split of a sample sequence into chunks: a composition of `total` as
// chunk sizes, so the joined samples are the same sequence whatever the split.
// A composition always sums to `total`, so total is never 0 here (the "no
// chunks" cases are generated separately).
const composition = (total: number) =>
  fc.array(fc.integer({ min: 1, max: Math.max(1, total - 1) }), { minLength: 1 }).map((cutPoints) => {
    const sizes = [];
    let previous = 0;
    for (const point of [...new Set(cutPoints)].sort((a, b) => a - b)) {
      sizes.push(point - previous);
      previous = point;
    }
    sizes.push(total - previous);
    return sizes;
  });

describe("toPcm16: one decimal sound becomes 16-bit integers", () => {
  it("emits Math.floor(total / (fromRate / toRate)) samples for any chunk split", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 400 }).chain((total) => fc.tuple(fc.constant(total), composition(total))),
        rates,
        rates,
        ([total, sizes], fromRate, toRate) => {
          const chunks = sizes.map((size) =>
            Float32Array.from({ length: size }, (_, i) => Math.sin((i + 1) * 0.01) * 0.5),
          );
          const out = toPcm16(chunks, fromRate, toRate);
          expect(out.length).toBe(Math.floor(total / (fromRate / toRate)));
        },
      ),
      { seed: 617301, numRuns: 200 },
    );
  });

  it("emits zero samples when there are no chunks or the source rate is not positive", () => {
    // With no chunks the length is 0 whatever the rates; with chunks it is 0
    // exactly when the source rate is not positive (the rule below reads
    // "total > 0 and fromRate > 0, and 0 otherwise").
    fc.assert(
      fc.property(fc.option(rates), (fromRate) => {
        expect(toPcm16([], fromRate ?? TARGET_RATE).length).toBe(0);
      }),
      { seed: 617302, numRuns: 20 },
    );
    fc.assert(
      fc.property(
        fc.tuple(fc.option(rates), fc.constantFrom(0, -1, -16000, -48000), rates),
        ([fromRate, nonPositive, toRate]) => {
          expect(toPcm16([Float32Array.from([0.25, -0.75])], nonPositive, fromRate ?? TARGET_RATE).length).toBe(0);
          expect(toPcm16([Float32Array.from([0.25, -0.75])], nonPositive, toRate).length).toBe(0);
          expect(toPcm16([Float32Array.from([])], nonPositive, fromRate ?? TARGET_RATE).length).toBe(0);
        },
      ),
      { seed: 617312, numRuns: 50 },
    );
    fc.assert(
      fc.property(fc.constantFrom(0, -1, -16000, -48000), rates, (fromRate, toRate) => {
        expect(toPcm16([Float32Array.from([0.25, -0.75])], fromRate, toRate).length).toBe(0);
        expect(toPcm16([Float32Array.from([])], fromRate, toRate).length).toBe(0);
      }),
      { seed: 617303, numRuns: 50 },
    );
  });

  it("splits the same sample sequence into chunks without changing the output", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 300 }).chain((total) =>
          fc.tuple(
            fc.constant(total),
            composition(total),
            fc.array(fc.float({ noNaN: true, min: -2, max: 2, noDefaultInfinity: true }), { minLength: total, maxLength: total }),
          ),
        ),
        rates,
        rates,
        ([total, sizes, values], fromRate, toRate) => {
          const joined = Float32Array.from(values);
          const asOne = toPcm16([joined], fromRate, toRate);
          const chunks: Float32Array[] = [];
          let offset = 0;
          for (const size of sizes) {
            chunks.push(joined.slice(offset, offset + size));
            offset += size;
          }
          expect(offset).toBe(total);
          expect(Array.from(toPcm16(chunks, fromRate, toRate))).toEqual(Array.from(asOne));
        },
      ),
      { seed: 617304, numRuns: 150 },
    );
  });

  it("keeps every output sample inside [-32768, 32767], even for inputs outside [-1, 1]", () => {
    fc.assert(
      fc.property(
        fc.array(fc.float({ noNaN: true, min: -4, max: 4, noDefaultInfinity: true }), { minLength: 1, maxLength: 300 }),
        rates,
        rates,
        (values, fromRate, toRate) => {
          const out = toPcm16([Float32Array.from(values)], fromRate, toRate);
          for (const sample of out) {
            expect(sample).toBeGreaterThanOrEqual(-32768);
            expect(sample).toBeLessThanOrEqual(32767);
          }
        },
      ),
      { seed: 617305, numRuns: 200 },
    );
  });

  it("turns a constant silence of zeros into zeros", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 500 }), rates, rates, (total, fromRate, toRate) => {
        const out = toPcm16([Float32Array.from({ length: total }, () => 0)], fromRate, toRate);
        expect(out.every((sample) => sample === 0)).toBe(true);
      }),
      { seed: 617306, numRuns: 60 },
    );
  });

  it("at 16000 to 16000 maps each sample x to Math.round(x * 32767) for x in [0, 1] and Math.round(x * 32768) for x in [-1, 0)", () => {
    // References, written out here: positive samples scale by 0x7FFF (32767),
    // negative samples by 0x8000 (32768), so -1 reaches -32768 and +1 is not
    // clipped to a different value than it maps to.
    fc.assert(
      fc.property(
        fc.array(fc.float({ min: -1, max: 1, noNaN: true, noDefaultInfinity: true }), { minLength: 1, maxLength: 200 }),
        (values) => {
          const out = toPcm16([Float32Array.from(values)], 16000, 16000);
          expect(out.length).toBe(values.length);
          values.forEach((x, i) => {
            const expected = x < 0 ? Math.round(x * 32768) : Math.round(x * 32767);
            // Signed zero has no sign in an Int16Array, so the reference's
            // -0 is the integer 0; everything else must match exactly.
            const stored = expected === 0 ? 0 : expected;
            expect(out[i]).toBe(stored);
          });
        },
      ),
      { seed: 617307, numRuns: 200 },
    );
  });
});

describe("rms: one frame's loudness", () => {
  it("is 0 for an empty frame and never negative", () => {
    fc.assert(
      fc.property(fc.option(rates), () => {
        expect(rms(Float32Array.from([]))).toBe(0);
      }),
      { seed: 617308, numRuns: 5 },
    );
    fc.assert(
      fc.property(
        fc.array(fc.float({ noNaN: true, min: -3, max: 3, noDefaultInfinity: true }), { minLength: 1, maxLength: 300 }),
        (values) => {
          const value = rms(Float32Array.from(values));
          expect(value).toBeGreaterThanOrEqual(0);
        },
      ),
      { seed: 617309, numRuns: 200 },
    );
  });

  it("equals |c| for a frame constant at c", () => {
    fc.assert(
      fc.property(
        fc.float({ noNaN: true, min: -3, max: 3, noDefaultInfinity: true }),
        fc.integer({ min: 1, max: 300 }),
        (c, length) => {
          expect(rms(Float32Array.from({ length }, () => c))).toBeCloseTo(Math.abs(c), 6);
        },
      ),
      { seed: 617310, numRuns: 200 },
    );
  });

  it("scales by |k|: rms(k * frame) is |k| * rms(frame)", () => {
    fc.assert(
      fc.property(
        fc.array(fc.float({ noNaN: true, min: -2, max: 2, noDefaultInfinity: true }), { minLength: 1, maxLength: 300 }),
        fc.float({ noNaN: true, min: -10, max: 10, noDefaultInfinity: true }),
        (values, k) => {
          const frame = Float32Array.from(values);
          const scaled = Float32Array.from(values, (x) => x * k);
          expect(rms(scaled)).toBeCloseTo(Math.abs(k) * rms(frame), 5);
        },
      ),
      { seed: 617311, numRuns: 200 },
    );
  });
});