import { describe, expect, it } from "vitest";

import { bytesOfPcm16, createResampler, loudness, muLawToPcm16, pcm16Of, pcm16ToMuLaw, PHONE_SAMPLE_RATE, wavOfPcm16 } from "./phone-audio.ts";

/** A tone at `hz`, `seconds` long, at `rate`. */
function tone(hz: number, seconds: number, rate: number, level = 12_000): Int16Array {
  return Int16Array.from({ length: Math.round(seconds * rate) }, (_, i) => Math.round(Math.sin((2 * Math.PI * hz * i) / rate) * level));
}

/** How alike two signals are, 1 for the same shape. */
function alike(a: Int16Array, b: Int16Array): number {
  const length = Math.min(a.length, b.length);
  let dot = 0, aa = 0, bb = 0;
  for (let i = 0; i < length; i += 1) { dot += a[i]! * b[i]!; aa += a[i]! * a[i]!; bb += b[i]! * b[i]!; }
  return dot / Math.sqrt(aa * bb);
}

describe("phone audio", () => {
  it("mu-law keeps a voice: decoding what was encoded is the same sound", () => {
    const spoken = tone(440, 0.1, PHONE_SAMPLE_RATE);
    const line = pcm16ToMuLaw(spoken);
    expect(line.length).toBe(spoken.length);
    expect(alike(muLawToPcm16(line), spoken)).toBeGreaterThan(0.999);
    // the two zeros of mu-law, and the loudest sample each way
    expect(Array.from(muLawToPcm16(Uint8Array.of(0xff, 0x7f, 0x00, 0x80)))).toEqual([0, 0, -32_124, 32_124]);
    expect(Array.from(pcm16ToMuLaw(Int16Array.of(0, 32_767, -32_768)))).toEqual([0xff, 0x80, 0x00]);
  });

  it("resamples the line up to the adapters' rate and back down, the same tone both ways", () => {
    const line = tone(300, 0.2, PHONE_SAMPLE_RATE);
    const up = createResampler(PHONE_SAMPLE_RATE, 24_000)(line);
    expect(Math.abs(up.length - line.length * 3)).toBeLessThanOrEqual(3);
    expect(alike(up, tone(300, 0.2, 24_000))).toBeGreaterThan(0.99);
    const down = createResampler(24_000, PHONE_SAMPLE_RATE)(tone(300, 0.2, 24_000));
    expect(down.length).toBe(line.length);
    expect(Math.abs(loudness(down) - loudness(line))).toBeLessThan(0.02);
    // a rate that is not a multiple of the line's still lands on the line's rate
    expect(Math.abs(createResampler(22_050, PHONE_SAMPLE_RATE)(tone(300, 1, 22_050)).length - PHONE_SAMPLE_RATE)).toBeLessThanOrEqual(1);
  });

  it("gives the same samples however the stream is cut into frames", () => {
    const line = tone(250, 0.3, PHONE_SAMPLE_RATE);
    for (const [from, to] of [[PHONE_SAMPLE_RATE, 24_000], [24_000, PHONE_SAMPLE_RATE]] as const) {
      const source = from === PHONE_SAMPLE_RATE ? line : tone(250, 0.3, 24_000);
      const whole = createResampler(from, to)(source);
      const framed = createResampler(from, to);
      const parts: number[] = [];
      // 20 ms frames, then an odd cut
      for (let at = 0; at < source.length; at += 163) parts.push(...framed(source.subarray(at, at + 163)));
      expect(parts).toEqual(Array.from(whole));
    }
  });

  it("wraps a recording as a WAV file and reads bytes back as samples", () => {
    const samples = Int16Array.of(1, -2, 300, -32_768);
    const wav = wavOfPcm16(samples, 24_000);
    expect(new TextDecoder().decode(wav.subarray(0, 4))).toBe("RIFF");
    expect(new DataView(wav.buffer).getUint32(24, true)).toBe(24_000);
    expect(Array.from(pcm16Of(wav.subarray(44)))).toEqual(Array.from(samples));
    expect(Array.from(pcm16Of(bytesOfPcm16(samples).subarray(0, 5)))).toEqual([1, -2]);
    expect(loudness(new Int16Array(160))).toBe(0);
  });
});
