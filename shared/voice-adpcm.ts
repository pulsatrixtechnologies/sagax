import { pcmWav } from "./pcm-wav.ts";

// IMA ADPCM for 16 kHz mono turns. A little-endian sample count, then
// low nibble first. Each upload starts with predictor and index at zero.
// Keep the wire format in sync with VoiceNoteRecording on Apple devices.
export const ADPCM_MIME = "audio/x-ima-adpcm";
const steps = [
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37,
  41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173,
  190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658,
  724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066,
  2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894,
  6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289,
  16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
];
const changes = [-1, -1, -1, -1, 2, 4, 6, 8];

class Predictor {
  sample = 0;
  index = 0;

  advance(code: number) {
    const step = steps[this.index]!;
    const delta = (step >> 3) + (code & 4 ? step : 0) + (code & 2 ? step >> 1 : 0) + (code & 1 ? step >> 2 : 0);
    this.sample = Math.max(-32768, Math.min(32767, this.sample + (code & 8 ? -delta : delta)));
    this.index = Math.max(0, Math.min(88, this.index + changes[code & 7]!));
    return this.sample;
  }
}

// Only compress the canonical PCM header our recorder produces.
const header = pcmWav(new Int16Array(), 16000);
export function compressTurn(wav: ArrayBuffer) {
  if (wav.byteLength <= 44 || wav.byteLength % 2) return null;
  const view = new DataView(wav);
  if (view.getUint32(4, true) !== wav.byteLength - 8 || view.getUint32(40, true) !== wav.byteLength - 44) return null;
  for (let i = 0; i < 40; i++) {
    if ((i < 4 || i >= 8) && view.getUint8(i) !== header[i]) return null;
  }
  const count = (wav.byteLength - 44) / 2;
  const packed = new Uint8Array(4 + Math.ceil(count / 2));
  new DataView(packed.buffer).setUint32(0, count, true);
  const state = new Predictor();
  for (let i = 0; i < count; i++) {
    const diff = view.getInt16(44 + 2 * i, true) - state.sample;
    const magnitude = Math.min(7, Math.floor(Math.abs(diff) * 4 / steps[state.index]!));
    const code = magnitude | (diff < 0 ? 8 : 0);
    state.advance(code);
    packed[4 + (i >> 1)]! |= code << ((i & 1) * 4);
  }
  return packed;
}

export function expandTurn(bytes: Uint8Array, maxBytes: number) {
  if (bytes.length < 5) return null;
  const count = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true);
  if (!count || bytes.length !== 4 + Math.ceil(count / 2)) return null;
  if (44 + count * 2 > maxBytes) return "too-long";
  const samples = new Int16Array(count);
  const state = new Predictor();
  for (let i = 0; i < count; i++) {
    samples[i] = state.advance((bytes[4 + (i >> 1)]! >> ((i & 1) * 4)) & 15);
  }
  return pcmWav(samples, 16000);
}
