// The microphone's audio brought to the call's 16 kHz, in the frames the
// voice detector reads (src/lib/voice-mode/call.ts).
import { VAD_FRAME } from "./vad";

const RATE = 16_000;

/** Half the taps of the anti-alias filter, in output samples: 16 output
 * samples each side (at 48 kHz, 97 taps). */
const SINC_HALF_OUTPUT = 16;
/** Fractional positions the filter is tabulated at (1/256 of an input sample). */
const SINC_PHASES = 256;

/** Streaming resampler to 16 kHz in 512-sample frames: a windowed-sinc
 * (Blackman) low-pass at 0.9 of the 8 kHz Nyquist, evaluated at each output
 * position, so a fallback capture at 44.1 or 48 kHz keeps the voice band at
 * full level and folds nothing above 8 kHz back into it (the old 3-sample
 * average let a third of a 12 kHz hiss through as 4 kHz). Its delay is
 * SINC_HALF_OUTPUT output samples (1 ms). 16 kHz passes through. */
export function resampler(fromRate: number): (input: Float32Array) => Float32Array[] {
  const ratio = fromRate / RATE;
  let pending: number[] = [];
  const frame = (out: Float32Array[], value: number) => {
    pending.push(value);
    if (pending.length === VAD_FRAME) {
      out.push(Float32Array.from(pending));
      pending = [];
    }
  };
  if (ratio === 1) {
    return (input) => {
      const out: Float32Array[] = [];
      for (let i = 0; i < input.length; i++) frame(out, input[i]!);
      return out;
    };
  }
  // cutoff in cycles per input sample; under it on downsampling
  const cutoff = 0.5 * Math.min(1, 1 / ratio) * 0.9;
  const half = Math.ceil(SINC_HALF_OUTPUT * Math.max(1, ratio));
  const taps = 2 * half;
  // weights[phase][j] for the input sample at floor(p) - half + 1 + j
  const weights = Array.from({ length: SINC_PHASES + 1 }, (_, phase) => {
    const frac = phase / SINC_PHASES;
    const row = new Float32Array(taps);
    let sum = 0;
    for (let j = 0; j < taps; j++) {
      const t = frac + half - 1 - j;
      const x = 2 * cutoff * t;
      const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      const w = Math.abs(t) >= half ? 0 : 0.42 + 0.5 * Math.cos((Math.PI * t) / half) + 0.08 * Math.cos((2 * Math.PI * t) / half);
      row[j] = sinc * w;
      sum += row[j]!;
    }
    // unity gain at DC
    for (let j = 0; j < taps; j++) row[j]! /= sum;
    return row;
  });
  // input history: buffer[0] is the input sample at index `base`; the
  // stream starts with `half` samples of silence before it
  let buffer = new Float32Array(half);
  let base = -half;
  let position = 0;
  return (input) => {
    const joined = new Float32Array(buffer.length + input.length);
    joined.set(buffer, 0);
    joined.set(input, buffer.length);
    const out: Float32Array[] = [];
    for (;;) {
      const whole = Math.floor(position);
      const first = whole - half + 1 - base;
      if (first + taps > joined.length) break;
      const row = weights[Math.round((position - whole) * SINC_PHASES)]!;
      let acc = 0;
      for (let j = 0; j < taps; j++) acc += joined[first + j]! * row[j]!;
      frame(out, acc);
      position += ratio;
    }
    // keep what the next output still needs
    const keepFrom = Math.max(0, Math.floor(position) - half + 1 - base);
    buffer = joined.slice(keepFrom);
    base += keepFrom;
    return out;
  };
}
