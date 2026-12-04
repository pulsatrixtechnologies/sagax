// Keep installed voices on the voice-mode path too. Buffered WAV from a
// local engine becomes the same 24 kHz PCM that live calls already read.
import type { AppConfig } from "../config.ts";
import type { VoiceProviderAdapter } from "../voice/voice-mode.ts";
import * as system from "./system-voices.ts";
import * as chatterbox from "./chatterbox.ts";
import type { Audio } from "./elevenlabs.ts";

function wavFrames24(audio: Uint8Array) {
  const bytes = Buffer.from(audio.buffer, audio.byteOffset, audio.byteLength);
  if (bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 12) !== "WAVE") throw new Error("The local voice did not return WAV audio.");
  let channels = 0, rate = 0, bits = 0, format = 0;
  let data: Buffer | undefined;
  for (let at = 12; at + 8 <= bytes.length;) {
    const tag = bytes.toString("ascii", at, at + 4);
    const size = bytes.readUInt32LE(at + 4);
    const start = at + 8;
    if (tag === "fmt " && size >= 16 && start + 16 <= bytes.length) {
      format = bytes.readUInt16LE(start); channels = bytes.readUInt16LE(start + 2);
      rate = bytes.readUInt32LE(start + 4); bits = bytes.readUInt16LE(start + 14);
    }
    if (tag === "data") data = bytes.subarray(start, Math.min(bytes.length, start + size));
    at = start + size + (size % 2);
  }
  if (format !== 1 || bits !== 16 || !channels || !rate || !data) throw new Error("The local voice needs to return 16-bit PCM WAV audio.");
  const samples = data;
  const frames = Math.floor(data.length / (channels * 2));
  const length = Math.floor(frames * 24_000 / rate);
  const sample = (frame: number): number => {
    let sum = 0;
    const start = Math.min(frames - 1, frame) * channels * 2;
    for (let channel = 0; channel < channels; channel++) sum += samples.readInt16LE(start + channel * 2);
    return sum / channels;
  };
  function read(start: number, count: number) {
    if (rate === 24_000 && channels === 1) return samples.subarray(start * 2, (start + count) * 2);
    const out = Buffer.alloc(count * 2);
    for (let i = 0; i < count; i++) {
      const source = (start + i) * rate / 24_000;
      const left = Math.floor(source);
      const fraction = source - left;
      out.writeInt16LE(Math.round(sample(left) * (1 - fraction) + sample(left + 1) * fraction), i * 2);
    }
    return out;
  }
  return { length, read };
}

export function wavPcm24(audio: Uint8Array): Uint8Array {
  const frames = wavFrames24(audio);
  return frames.read(0, frames.length);
}

export function wavPcmStream24(audio: Uint8Array) {
  const frames = wavFrames24(audio);
  let offset = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const count = Math.min(4096, frames.length - offset);
      if (count) controller.enqueue(frames.read(offset, count));
      offset += count;
      if (offset === frames.length) controller.close();
    },
  });
  return { body, sampleRate: 24_000 };
}

function installed(synthesize: (text: string, voice?: string) => Promise<Audio>, listVoices: NonNullable<VoiceProviderAdapter["listVoices"]>): VoiceProviderAdapter {
  return {
    listVoices,
    synthesize: (text, voice) => synthesize(text, voice),
    async synthesizeStream(text, voice, _key, _opts, signal) {
      signal?.throwIfAborted();
      const audio = await synthesize(text, voice);
      signal?.throwIfAborted();
      return wavPcmStream24(audio.bytes);
    },
  };
}

export function createInstalledVoices(config: () => AppConfig) {
  return {
    system: installed((text, voice) => system.synthesizeSystem(text, voice), () => system.listSystemVoices()),
    chatterbox: installed((text, voice) => {
      const cfg = config().tts;
      return chatterbox.synthesizeChatterbox(text, voice || cfg?.voice || "default", cfg?.baseUrl ?? "", cfg?.model);
    }, () => chatterbox.listChatterboxVoices(config().tts?.baseUrl ?? "")),
  };
}
