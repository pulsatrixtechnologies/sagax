// [Part of #6173] Property tests for the streaming resampler the call's
// microphone audio goes through (resample.ts): the rules behind its fixes are
// checked on generated signals, not on the one input that broke. The
// one-input regression cases stay in call.test.ts, describe("resampler").
//
// Reading of resample.ts these properties rest on:
//  - the frames are cut from one `pending` list that lives in the closure
//    (resample.ts lines 21-28), so where the input is cut between calls
//    changes nothing, only what the samples are;
//  - the filter is normalized to unit gain at DC (line 54), so a constant
//    signal comes out at its own level once the pre-roll silence is past;
//  - at 16 kHz the ratio is 1 and the samples go through untouched
//    (lines 29-35);
//  - every output sample advances the position by `ratio` input samples
//    (line 75), so N input samples yield at most floor(N / ratio) outputs.
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { resampler } from "./resample";
import { VAD_FRAME } from "./vad";

const RATES = [16_000, 22_050, 24_000, 32_000, 44_100, 48_000] as const;
/** The rates the filter runs on (16 kHz passes through). */
const FILTERED_RATES = RATES.filter((rate): rate is (typeof RATES)[number] => rate !== 16_000);

/** A microphone signal: finite samples in -1..1, 0 to 6000 of them. */
const signal: fc.Arbitrary<Float32Array> = fc
  .float32Array({ noNaN: true, minLength: 0, maxLength: 6_000 })
  .map((values) => Float32Array.from(values, (v) => Math.max(-1, Math.min(1, v))));

/** Chunk sizes for feeding a signal piece by piece; 0-length cuts included. */
const chunkSizes = fc.array(fc.integer({ min: 0, max: 700 }));

/** The samples of a stream of frames, one after another. */
const flatten = (frames: Float32Array[]): number[] => frames.flatMap((frame) => Array.from(frame));

describe("resampler (properties)", () => {
  // Frames are cut from the resampler's own pending list, never from a chunk
  // boundary: a frame is VAD_FRAME samples whatever the calls handed it.
  it("every frame is exactly one VAD_FRAME of samples", () => {
    fc.assert(
      fc.property(fc.constantFrom(...RATES), signal, (rate, values) => {
        for (const frame of resampler(rate)(values)) expect(frame).toHaveLength(VAD_FRAME);
      }),
      { numRuns: 100 },
    );
  });

  // The pending list and the filter history live in the closure, not in the
  // call: cutting the same samples at any boundaries and feeding the pieces to
  // a fresh resampler produces the same output samples, exactly, in order.
  it("the way the input is cut into calls changes nothing", () => {
    fc.assert(
      fc.property(fc.constantFrom(...RATES), signal, chunkSizes, (rate, values, sizes) => {
        const whole = flatten(resampler(rate)(values));

        const run = resampler(rate);
        const piecewise: number[] = [];
        let at = 0;
        for (const size of sizes) {
          piecewise.push(...flatten(run(values.subarray(at, at + size))));
          at += size;
        }

        expect(piecewise).toHaveLength(whole.length);
        piecewise.forEach((value, i) => {
          expect(value, `sample ${i} of ${rate} Hz, cuts ${sizes.slice(0, 24)}`).toBe(whole[i]);
        });
      }),
      { numRuns: 200 },
    );
  });

  // At 16 kHz the ratio is 1: each sample is pushed to pending as it is read,
  // so the frames are the input itself, only cut at frame bounds.
  it("16 kHz passes through: the frames are the first whole frames of the input", () => {
    fc.assert(
      fc.property(signal, (values) => {
        const frames = flatten(resampler(16_000)(values));
        expect(frames).toHaveLength(VAD_FRAME * Math.floor(values.length / VAD_FRAME));
        expect(frames).toEqual(Array.from(values.subarray(0, frames.length)));
      }),
      { numRuns: 200 },
    );
  });

  // Each output sample moves the position by ratio input samples and the
  // filter never emits before its window fits: N input samples can never make
  // more than floor(N * 16000 / rate / VAD_FRAME) frames (16 kHz alone yields
  // exactly floor(N / VAD_FRAME) and is left out).
  it("at most floor(N * 16000 / rate / VAD_FRAME) frames come out of N samples", () => {
    fc.assert(
      fc.property(fc.constantFrom(...FILTERED_RATES), signal, (rate, values) => {
        const frames = resampler(rate)(values);
        expect(frames.length).toBeLessThanOrEqual(Math.floor((values.length * 16_000) / rate / VAD_FRAME));
      }),
      { numRuns: 100 },
    );
  });

  // The tap weights sum to 1 (unit gain at DC), so a constant c stays c once
  // the filter is off the pre-roll silence it starts on: the first two frames
  // still hold silence from the start of the stream.
  it("a constant signal comes out at its own level after the pre-roll", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...FILTERED_RATES),
        fc.double({ noNaN: true, min: -1, max: 1 }).map((c) => Math.fround(c)),
        (rate, c) => {
          const rest = flatten(resampler(rate)(new Float32Array(6_000).fill(c))).slice(2 * VAD_FRAME);
          expect(rest.length).toBeGreaterThan(0);
          for (const value of rest) expect(Math.abs(value - c)).toBeLessThan(1e-3);
        },
      ),
      { numRuns: 60 },
    );
  });

  // The filter reads its input history and its own buffers, both finite, and
  // no step divides by a value the signal can make zero (the weight sums are
  // fixed): a finite input can never make a NaN come out.
  it("no output sample is NaN", () => {
    fc.assert(
      fc.property(fc.constantFrom(...RATES), signal, (rate, values) => {
        for (const frame of resampler(rate)(values)) {
          for (const value of frame) expect(Number.isNaN(value)).toBe(false);
        }
      }),
      { numRuns: 100 },
    );
  });
});