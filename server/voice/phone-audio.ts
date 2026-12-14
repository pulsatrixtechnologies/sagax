// The audio of a phone line, both ways: G.711 mu-law at 8 kHz on the line,
// 16-bit PCM for every speech and hearing adapter of the app. Pure, so the
// bridge is proven on generated frames, without a phone.

/** What a phone line carries: mono mu-law at this rate. */
export const PHONE_SAMPLE_RATE = 8_000;

const BIAS = 0x84;
const CLIP = 32_635;

const DECODE = new Int16Array(256);
for (let byte = 0; byte < 256; byte += 1) {
  const value = ~byte & 0xff;
  const magnitude = (((value & 0x0f) << 3) + BIAS) << ((value & 0x70) >> 4);
  DECODE[byte] = value & 0x80 ? BIAS - magnitude : magnitude - BIAS;
}

/** Mu-law bytes as 16-bit samples. */
export function muLawToPcm16(bytes: Uint8Array): Int16Array {
  const out = new Int16Array(bytes.length);
  for (let i = 0; i < bytes.length; i += 1) out[i] = DECODE[bytes[i]!]!;
  return out;
}

/** 16-bit samples as mu-law bytes. */
export function pcm16ToMuLaw(samples: Int16Array): Uint8Array {
  const out = new Uint8Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    let sample = samples[i]!;
    const sign = sample < 0 ? 0x80 : 0;
    if (sign) sample = -sample;
    sample = Math.min(sample, CLIP) + BIAS;
    let exponent = 7;
    for (let mask = 0x4000; exponent > 0 && !(sample & mask); mask >>= 1) exponent -= 1;
    out[i] = ~(sign | (exponent << 4) | ((sample >> (exponent + 3)) & 0x0f)) & 0xff;
  }
  return out;
}

/** The 16-bit little-endian samples of a byte chunk (an odd last byte is
 * the caller's to carry). */
export function pcm16Of(bytes: Uint8Array): Int16Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength - (bytes.byteLength % 2));
  const out = new Int16Array(view.byteLength / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = view.getInt16(i * 2, true);
  return out;
}

/** 16-bit samples as little-endian bytes. */
export function bytesOfPcm16(samples: Int16Array): Uint8Array {
  const out = new Uint8Array(samples.length * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < samples.length; i += 1) view.setInt16(i * 2, samples[i]!, true);
  return out;
}

/** A resampler for one stream, chunk after chunk: it keeps what a chunk
 * leaves over, so cutting the audio anywhere gives the same samples. Going
 * up it interpolates between two samples; going down it averages the
 * samples each output sample stands for, which is the low-pass a phone
 * line needs. */
export function createResampler(from: number, to: number): (input: Int16Array) => Int16Array {
  if (from === to) return (input) => input;
  if (to > from) {
    let previous = 0;
    let primed = false;
    /** the next output sample's place in units of 1/to of an input sample
     * (whole numbers, so no cut of the stream moves it), where 0 is
     * `previous` and `to * i` is input[i - 1] */
    let place = 0;
    return (input) => {
      if (!input.length) return new Int16Array(0);
      if (!primed) { previous = input[0]!; primed = true; place = to; }
      const at = (index: number) => (index === 0 ? previous : input[index - 1]!);
      const out: number[] = [];
      for (;;) {
        const index = Math.floor(place / to);
        if (index + 1 > input.length) break;
        out.push(Math.round(at(index) + ((at(index + 1) - at(index)) * (place % to)) / to));
        place += from;
      }
      place -= input.length * to;
      previous = input[input.length - 1]!;
      return Int16Array.from(out);
    };
  }
  let sum = 0;
  let count = 0;
  let phase = 0;
  return (input) => {
    const out: number[] = [];
    for (const sample of input) {
      sum += sample;
      count += 1;
      phase += to;
      if (phase >= from) {
        out.push(Math.round(sum / count));
        sum = 0;
        count = 0;
        phase -= from;
      }
    }
    return Int16Array.from(out);
  };
}

/** One recording as a WAV file, the form every hearing adapter takes. */
export function wavOfPcm16(samples: Int16Array, sampleRate: number): Uint8Array {
  const data = bytesOfPcm16(samples);
  const out = new Uint8Array(44 + data.length);
  const view = new DataView(out.buffer);
  const text = (offset: number, value: string) => { for (let i = 0; i < value.length; i += 1) out[offset + i] = value.charCodeAt(i); };
  text(0, "RIFF");
  view.setUint32(4, 36 + data.length, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, data.length, true);
  out.set(data, 44);
  return out;
}

/** How loud a stretch of samples is: its root mean square, 0 to 1. */
export function loudness(samples: Int16Array): number {
  if (!samples.length) return 0;
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return Math.sqrt(sum / samples.length) / 32_768;
}
