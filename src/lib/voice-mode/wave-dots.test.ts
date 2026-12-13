import { describe, expect, it } from "vitest";

import { bufferDotLevels, fadeDots, waveDotOpacity, WAVE_DOTS } from "./wave-dots";

describe("call wave dots", () => {
  it("maps a time-domain buffer onto one row, on the call's peak scale", () => {
    const samples = new Uint8Array(WAVE_DOTS * 4);
    samples.fill(128);
    samples[2] = 255;
    const levels = bufferDotLevels(samples);
    expect(levels).toHaveLength(WAVE_DOTS);
    expect(levels[0]).toBeCloseTo(1);
    expect(levels[1]).toBe(0);
    expect(bufferDotLevels(null).every((level) => level === 0)).toBe(true);
  });

  it("reduced motion shows the level and drops the trail; motion keeps a fading glow", () => {
    // D-20261211-006: the dots do not animate under reduced motion. They
    // show the current level. With motion, a loud dot fades instead of popping off.
    const loud = Array.from({ length: WAVE_DOTS }, () => 1);
    const quiet = Array.from({ length: WAVE_DOTS }, () => 0);
    expect(fadeDots(quiet, loud, true)).toEqual(quiet);
    expect(fadeDots(quiet, loud, false)[0]).toBeCloseTo(0.72);
    expect(fadeDots(loud, null, false)).toEqual(loud);
    expect(waveDotOpacity(0)).toBeCloseTo(0.18);
    expect(waveDotOpacity(1)).toBeCloseTo(1);
  });
});
