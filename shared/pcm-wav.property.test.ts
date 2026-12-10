// Property tests for pcmWav, the wrapper that turns mono 16-bit PCM samples,
// or the little-endian bytes of the same samples, into a playable WAV file
// (#6173, family "parsing what a person stated"): every field read back out of
// the bytes must agree with what was stated, the file must follow the RIFF/WAVE
// reference rather than the writer's own arithmetic, and the samples handed in
// must survive the call. Each property states a round trip, an invariant, an
// order, a bound, or an agreement with a reference written here; none copies
// the body of pcmWav.
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { pcmWav } from "./pcm-wav.ts";

// The rates a voice service states for mono PCM audio.
const RATES = fc.constantFrom(8000, 16000, 22050, 24000, 44100, 48000);

// Sample counts that cover the edges of the loop writing the samples: empty,
// one, one more, an odd count, and a long run. A RIFF file carries its data in
// one 32-bit size field, so the count stays far below that bound.
const COUNTS = fc.oneof(fc.constantFrom(0, 1, 2, 3, 64, 999), fc.integer({ min: 0, max: 4096 }));
// The samples fast-check produces: the whole 16-bit range is generated, so the
// extremes (-32768 and 32767) are covered, and each generated run is cut to a
// generated count so the short cases are reached too.
const SAMPLES = fc
  .int16Array({ minLength: 0, maxLength: 4096 })
  .chain((source) => COUNTS.map((count) => source.slice(0, count)));
// The same samples as bytes: the little-endian encoding of the very Int16Array,
// written here byte by byte, so the comparison below is against a reference of
// the format, not against pcmWav.
const ENCODED = (samples: Int16Array): Uint8Array => {
  const bytes = new Uint8Array(samples.length * 2);
  for (let i = 0; i < samples.length; i += 1) {
    const value = samples[i]!;
    bytes[i * 2] = value & 0xff;
    bytes[i * 2 + 1] = (value >> 8) & 0xff;
  }
  return bytes;
};

describe("pcmWav: the header of the file it writes", () => {
  // The format is a public reference: the four-byte tags at their fixed
  // offsets and the two size fields, which a reader of RIFF/WAVE checks
  // against the file length. Both are read here with the reference reader of
  // the format, never with pcmWav itself.
  it("carries the RIFF, WAVE, fmt and data tags at the reference offsets", () => {
    const tag = (bytes: Uint8Array, at: number) => String.fromCharCode(...bytes.slice(at, at + 4));
    fc.assert(
      fc.property(SAMPLES, RATES, (samples, rate) => {
        const bytes = pcmWav(samples, rate);
        expect(tag(bytes, 0)).toBe("RIFF");
        expect(tag(bytes, 8)).toBe("WAVE");
        expect(tag(bytes, 12)).toBe("fmt ");
        expect(tag(bytes, 36)).toBe("data");
      }),
    );
  });

  // The size fields are the ones the format defines: the whole file is the
  // header plus the payload, the field at 4 counts the file less the 8 bytes
  // of its own tag and size (the 36-byte fmt chunk plus the 8 bytes of the
  // data chunk header), and the field at 40 is the payload alone. The three
  // are one reference, so they are checked against each other and against the
  // length of the file, not against a sum written the way pcmWav sums it.
  it("keeps both size fields and the file length mutually consistent", () => {
    const u32 = (bytes: Uint8Array, at: number) =>
      new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(at, true);
    fc.assert(
      fc.property(SAMPLES, RATES, (samples, rate) => {
        const bytes = pcmWav(samples, rate);
        const dataBytes = samples.byteLength;
        expect(bytes.byteLength).toBe(44 + dataBytes);
        expect(u32(bytes, 4)).toBe(36 + dataBytes);
        expect(u32(bytes, 40)).toBe(dataBytes);
        expect(u32(bytes, 4)).toBe(bytes.byteLength - 8);
        // The field at 4 is what follows its own tag and size, and a reader
        // walks that as a chain of chunks: the fmt chunk, 20 bytes (its 8-byte
        // header plus the payload the field at 16 states), then the 8-byte
        // header of the data chunk and the payload the field at 40 states.
        // Both sizes are read out of the file, so the sum is checked against
        // the file rather than against a constant written here.
        expect(u32(bytes, 16)).toBe(16);
        expect(u32(bytes, 4)).toBe(u32(bytes, 16) + u32(bytes, 40) + 20);
      }),
    );
  });

  // A mono 16-bit stream moves rate * 2 bytes per second, so the two rate
  // fields of the fmt chunk are the stated rate and twice it; the channel and
  // bit fields are what makes that arithmetic the right one. The rates come
  // from a fixed list, so each is checked at every field it must appear in.
  it("states the rate the caller gave and twice it for a mono stream", () => {
    const u16 = (bytes: Uint8Array, at: number) =>
      new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint16(at, true);
    const u32 = (bytes: Uint8Array, at: number) =>
      new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(at, true);
    fc.assert(
      fc.property(SAMPLES, RATES, (samples, rate) => {
        const bytes = pcmWav(samples, rate);
        expect(u32(bytes, 24)).toBe(rate);
        expect(u32(bytes, 28)).toBe(rate * 2);
        expect(u16(bytes, 22)).toBe(1); // one channel
        expect(u16(bytes, 34)).toBe(16); // 16 bits per sample
        expect(u16(bytes, 20)).toBe(1); // uncompressed PCM
      }),
    );
  });
});

describe("pcmWav: the payload it writes", () => {
  // The samples are stated as 16-bit little-endian integers, and reading the
  // bytes back the same way must give the very array handed in: an Int16Array
  // view over the tail of the file, whose bytes were never touched by the
  // header. The round trip is the identity on every generated input.
  it("reads back the samples handed in, exactly", () => {
    fc.assert(
      fc.property(SAMPLES, RATES, (samples, rate) => {
        const bytes = pcmWav(samples, rate);
        const back = new Int16Array(bytes.buffer, bytes.byteOffset + 44, samples.length);
        expect(Array.from(back)).toStrictEqual(Array.from(samples));
      }),
    );
  });

  // Handing the same samples over as bytes rather than as an Int16Array
  // describes the same audio, so the two files must be one and the same: the
  // bytes path is a pass-through of the encoded samples, the samples path is
  // the encoding, and both must land on the reference encoding written here.
  it("gives the same file whether samples or their bytes are handed in", () => {
    fc.assert(
      fc.property(SAMPLES, RATES, (samples, rate) => {
        const fromSamples = pcmWav(samples, rate);
        const fromBytes = pcmWav(ENCODED(samples), rate);
        expect(Array.from(fromBytes)).toStrictEqual(Array.from(fromSamples));
        // The tail of each file is the reference encoding, byte for byte.
        const expected = ENCODED(samples);
        expect(Array.from(fromSamples.slice(44))).toStrictEqual(Array.from(expected));
        expect(Array.from(fromBytes.slice(44))).toStrictEqual(Array.from(expected));
      }),
    );
  });

  // The call answers from the samples it was given; it has no reason to write
  // into them, and the file it returns is its own, so a reader holding both
  // still sees the samples as they were stated.
  it("leaves the samples it was given untouched", () => {
    fc.assert(
      fc.property(SAMPLES, RATES, (samples, rate) => {
        const before = Array.from(samples);
        const out = pcmWav(samples, rate);
        expect(Array.from(samples)).toStrictEqual(before);
        expect(Array.from(new Int16Array(out.buffer, out.byteOffset + 44, samples.length))).toStrictEqual(before);
        expect(out.byteLength).toBe(44 + samples.byteLength);
      }),
    );
  });
});