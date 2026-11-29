// Synthetic PCM16 mono at 24 kHz for the voice probe (same rate as
// src/lib/voice-mode/realtime-call.ts REALTIME_RATE). A short modulated
// tone stands in for "bonjour" when no --audio file is given.
import { readFileSync } from "node:fs";

export const PROBE_SAMPLE_RATE = 24_000;
/** 40 ms frames, matching the page capture worklet. */
export const PROBE_FRAME_SAMPLES = 960;

/** Little-endian PCM16 bytes for one frame (or a shorter tail). */
export function pcm16Frame(samples: Int16Array): Buffer {
  return Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength);
}

/** Float samples to little-endian PCM16 (same clip as floatToPcm16). */
export function floatToPcm16(samples: Float32Array): Int16Array {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const value = Math.max(-1, Math.min(1, samples[i]!));
    out[i] = value < 0 ? value * 0x8000 : value * 0x7fff;
  }
  return out;
}

/** A ~1.5 s voiced clip: fundamental + harmonic with a soft amplitude
 * envelope, then trailing silence so server VAD can end the turn. */
export function syntheticBonjourPcm(options: { durationMs?: number; silenceMs?: number } = {}): Int16Array {
  const durationMs = options.durationMs ?? 1_500;
  const silenceMs = options.silenceMs ?? 600;
  const voiced = Math.round((PROBE_SAMPLE_RATE * durationMs) / 1_000);
  const silent = Math.round((PROBE_SAMPLE_RATE * silenceMs) / 1_000);
  const out = new Int16Array(voiced + silent);
  const f0 = 180;
  for (let i = 0; i < voiced; i++) {
    const t = i / PROBE_SAMPLE_RATE;
    const env = Math.sin(Math.PI * (i / Math.max(1, voiced - 1)));
    const wave = 0.45 * Math.sin(2 * Math.PI * f0 * t) + 0.2 * Math.sin(2 * Math.PI * f0 * 2 * t);
    const mod = 0.85 + 0.15 * Math.sin(2 * Math.PI * 3 * t);
    out[i] = Math.max(-0x8000, Math.min(0x7fff, Math.round(wave * mod * env * 0x7fff)));
  }
  return out;
}

/** Split PCM16 into 40 ms frames (last frame zero-padded). */
export function pcmFrames(pcm: Int16Array): Int16Array[] {
  const frames: Int16Array[] = [];
  for (let at = 0; at < pcm.length; at += PROBE_FRAME_SAMPLES) {
    const slice = pcm.subarray(at, Math.min(at + PROBE_FRAME_SAMPLES, pcm.length));
    if (slice.length === PROBE_FRAME_SAMPLES) {
      frames.push(slice);
    } else {
      const pad = new Int16Array(PROBE_FRAME_SAMPLES);
      pad.set(slice);
      frames.push(pad);
    }
  }
  return frames;
}

/** Load raw PCM16 LE mono, or generate synthetic "bonjour". */
export function loadProbeAudio(path: string | undefined): Int16Array {
  if (!path) return syntheticBonjourPcm();
  const bytes = readFileSync(path);
  if (bytes.byteLength < 2 || bytes.byteLength % 2 !== 0) {
    throw new Error(`--audio must be raw PCM16 LE mono (even byte length), got ${bytes.byteLength} bytes`);
  }
  return new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2);
}
