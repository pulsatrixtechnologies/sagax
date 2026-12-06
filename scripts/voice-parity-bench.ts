// Voice call parity bench: the same recorded phrases through the two call
// paths, without a microphone, a speaker or a window.
//
//   local     the call engine of a local speech source
//             (src/lib/voice-mode/call.ts, wired as
//             src/components/voice-mode/useLiveCallEngineSession.ts wires it)
//             against the real server routes (POST /voice/transcribe,
//             GET /voice/listen, POST /voice/stream, POST /messages) and a
//             compatible local speech server (BENCH_SPEECH_API).
//   realtime  the realtime bridge (GET /voice/realtime,
//             server/voice/realtime-call.ts) against a loopback stand-in for
//             the hosted voice agent. The stand-in keeps the session's own
//             turn detection settings and uses the SAME local speech server
//             to hear and to speak, so the two paths differ only by their
//             pipeline. BENCH_RT_STT_MS and BENCH_RT_TTS_MS replace those
//             two calls by fixed waits (a hosted provider's assumed timing).
//
// The bot is the fake engine CLI in its voice mode (first token after
// BENCH_FIRST_TOKEN_MS, then a word every BENCH_TOKEN_MS): the same answer
// and the same timing on both paths.
//
//   SAGAX_VOICE_PARITY_BENCH=1 pnpm exec vitest run scripts/voice-parity-bench.test.ts
//
// Alone, it runs against a loopback stand-in for the speech server, with
// fixed timings (BENCH_STT_MS 100, BENCH_TTS_FIRST_MS 450, BENCH_TTS_RTF
// 0.7, one voice generation at a time) and phrases made of tone bursts, a
// word each: the same run gives the same numbers, so two versions of the
// call can be compared. With BENCH_SPEECH_API=http://127.0.0.1:<port>/v1 it
// uses a real compatible local speech server, and BENCH_WAV_DIR then holds
// the phrases recorded as 16-bit mono WAV files (any rate): short.wav,
// question.wav, long.wav, pause_a.wav, pause_b.wav, interrupt.wav.
// BENCH_PATHS (local,realtime), BENCH_UPLOAD_ONLY (1: the local call uploads
// each finished phrase, as before streaming transcription; 0: it opens the
// listen socket), BENCH_DUPLEX (0), BENCH_OUT (a JSON file).
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import WebSocket, { WebSocketServer } from "ws";

import { verificationServerEnvironment } from "./control-omb.ts";
import { startFakeXaiVoice } from "../server/testing/fake-xai-voice.ts";
import { freePortBlock } from "../server/testing/ports.ts";
import { VoiceCall } from "../src/lib/voice-mode/call.ts";
import { DEFAULT_CALL_SETTINGS } from "../src/lib/voice-mode/call-settings.ts";
import type { PcmPlayer, Sentence } from "../src/lib/voice-mode/player.ts";
import { LiveTranscriber } from "../src/lib/voice-mode/stt-stream.ts";
import { VAD_FRAME, type VoiceProbability } from "../src/lib/voice-mode/vad.ts";
import { applyBenchRuntimeEvent, benchInterruptBody, readWavPcm16, type BenchReplyState } from "./voice-latency-bench.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const FAKE_KEY = "xai-BENCHfakeKq7Zp2Lw9Rt4Mn6Bv";
const SERVER_ID = "server-bench0000001";
const MIC_RATE = 16_000;
const RT_RATE = 24_000;
const VOICED_RMS = 0.01;
const SOFT_RMS = 0.003;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
const log = (line: string) => { process.stderr.write(`[voice-parity] ${line}\n`); };
const knob = (name: string, fallback: number) => {
  const raw = process.env[name];
  const value = Number(raw);
  return raw !== undefined && raw !== "" && Number.isFinite(value) && value >= 0 ? value : fallback;
};

function rms(samples: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i]! * samples[i]!;
  return Math.sqrt(sum / Math.max(1, samples.length));
}

/** A WAV file's rate (its `fmt ` chunk). */
function wavRate(path: string, read: (path: string) => Buffer): number {
  const buf = read(path);
  const at = buf.indexOf("fmt ");
  return at >= 0 ? buf.readUInt32LE(at + 12) : MIC_RATE;
}

function resample(input: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return input;
  const out = new Float32Array(Math.floor((input.length * to) / from));
  for (let i = 0; i < out.length; i++) {
    const at = (i * from) / to;
    const left = Math.floor(at);
    const right = Math.min(input.length - 1, left + 1);
    out[i] = input[left]! + (input[right]! - input[left]!) * (at - left);
  }
  return out;
}

/** What the person says in one scenario: clips and silences, in order. */
export type ParityStep = { clip: string } | { silenceMs: number } | { clip: string; overAnswerMs: number };
export interface ParityScenario {
  name: string;
  /** what a person would expect: phrases said, and answers heard */
  phrases: number;
  steps: ParityStep[];
}

export const PARITY_SCENARIOS: ParityScenario[] = [
  { name: "short", phrases: 1, steps: [{ clip: "short" }] },
  { name: "question", phrases: 1, steps: [{ clip: "question" }] },
  { name: "long", phrases: 1, steps: [{ clip: "long" }] },
  { name: "pause", phrases: 1, steps: [{ clip: "pause_a" }, { silenceMs: knob("BENCH_PAUSE_MS", 600) }, { clip: "pause_b" }] },
  { name: "interrupt", phrases: 2, steps: [{ clip: "question" }, { clip: "interrupt", overAnswerMs: knob("BENCH_INTERRUPT_AFTER_MS", 1_200) }] },
];

/** One scenario as it was measured (ms from the real end of the phrase's speech). */
export interface ParityRow {
  path: "local" | "realtime";
  scenario: string;
  /** the silence that ended the turn */
  turnEnded?: number;
  /** the words were back */
  transcribed?: number;
  /** the bot's first token */
  firstToken?: number;
  /** the first sound of the answer */
  firstAudio?: number;
  /** the answer's last sound */
  audioEnd?: number;
  /** turns the call sent the bot, and answers that started to play */
  turns: number;
  botTurns: number;
  answers: number;
  heard: string[];
  /** silences of 150 ms or more inside the answer, once it had started */
  gaps?: number[];
  /** interrupt scenario: from the first voiced frame over the answer */
  cutMs?: number;
  /** interrupt scenario: the second answer's first sound, from the end of the interrupting phrase */
  secondFirstAudio?: number;
  notes: string[];
}

interface Clip { mic: Float32Array; firstVoiced: number; lastVoiced: number }

/** What each clip says (the recorded ones say the same). */
export const CLIP_WORDS: Record<string, string> = {
  short: "Hello, hello. This is a test.",
  question: "What is the capital of Canada?",
  long: "Can you tell me in a few words what the weather is usually like in Montreal during the month of January?",
  pause_a: "I wanted to ask you something",
  pause_b: "about the capital of France.",
  interrupt: "Wait, stop. Tell me a joke instead.",
};

/** The pitch of each clip's tone: the speech stand-in tells them apart by it. */
const CLIP_HZ = new Map(Object.keys(CLIP_WORDS).map((name, index) => [name, Math.round(110 * 1.36 ** index)]));

/** How long each clip's tone lasts in `samples`, in the order the clips
 * were said. Only frames a burst fills count: its pitch is read from their
 * zero crossings. */
function toneMs(samples: Float32Array, rate: number): Map<string, number> {
  const frame = Math.round(rate * 0.032);
  const heard = new Map<string, number>();
  for (let at = 0; at + frame <= samples.length; at += frame) {
    const slice = samples.subarray(at, at + frame);
    if (rms(slice) < 0.038) continue;
    let crossings = 0;
    for (let i = 1; i < slice.length; i++) if ((slice[i - 1]! < 0) !== (slice[i]! < 0)) crossings += 1;
    const hz = crossings / 2 / 0.032;
    let name = "";
    for (const [clip, pitch] of CLIP_HZ) if (!name || Math.abs(Math.log(pitch / hz)) < Math.abs(Math.log(CLIP_HZ.get(name)! / hz))) name = clip;
    heard.set(name, (heard.get(name) ?? 0) + 32);
  }
  return heard;
}

/** A phrase without a recording: one tone burst a word (a quarter second,
 * a short gap), a longer gap after a comma and after a sentence. */
function toneClip(text: string, hz: number): Float32Array {
  const parts: Float32Array[] = [];
  let phase = 0;
  const quiet = (ms: number) => parts.push(new Float32Array(Math.round((MIC_RATE * ms) / 1000)));
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const burst = new Float32Array(MIC_RATE / 4);
    for (let i = 0; i < burst.length; i++) {
      phase += (2 * Math.PI * hz) / MIC_RATE;
      burst[i] = 0.08 * (Math.sin(phase) + 0.5 * Math.sin(2 * phase)) / 1.5;
    }
    parts.push(burst);
    quiet(/[.!?]$/.test(word) ? knob("BENCH_SENTENCE_GAP_MS", 320) : word.endsWith(",") ? 160 : 64);
  }
  const out = new Float32Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

/** A loopback stand-in for a compatible local speech server, with fixed
 * timings. It "hears" a clip by its pitch, and as many of its words as the
 * share of its voiced audio it was given. */
async function startSpeechStandIn(clips: Map<string, Clip>) {
  const sttMs = knob("BENCH_STT_MS", 100);
  const ttsFirstMs = knob("BENCH_TTS_FIRST_MS", 450);
  const rtf = knob("BENCH_TTS_RTF", 0.7);
  const state = { transcriptions: 0, speeches: 0 };
  const clipMs = new Map([...clips].map(([name, clip]) => [name, toneMs(clip.mic, MIC_RATE).get(name) ?? 1]));
  const hear = (wav: Buffer): string => {
    const at = wav.indexOf("data") + 8;
    const samples = new Float32Array(Math.floor((wav.length - at) / 2));
    for (let i = 0; i < samples.length; i++) samples[i] = wav.readInt16LE(at + i * 2) / 32768;
    const heardMs = toneMs(samples, wav.readUInt32LE(24));
    const said: string[] = [];
    for (const [name, ms] of heardMs) {
      const words = CLIP_WORDS[name]!.split(/\s+/);
      const whole = clipMs.get(name) ?? 1;
      if (ms >= whole * 0.9) { said.push(...words); continue; }
      // a few stray frames are another clip's edge, not words
      if (ms < 96) continue;
      const heard = words.slice(0, Math.round((words.length * ms) / whole));
      // a recorder closes a clip it was given cut with a period
      if (heard.length) said.push(...heard.slice(0, -1), `${heard.at(-1)!.replace(/[.,!?]+$/, "")}.`);
    }
    return said.join(" ");
  };
  /** one voice generation at a time, as one local model makes them */
  let voice: Promise<void> = Promise.resolve();
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const path = (req.url ?? "").split("?")[0];
      const body = Buffer.concat(chunks);
      const json = (value: unknown) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(value)); };
      if (path === "/v1/models") return json({ data: [{ id: "bench-speech", capabilities: ["audio.speech", "audio.transcriptions"], ready: true }] });
      if (path === "/v1/voices" || path === "/v1/audio/voices") return json({ voices: ["bench"], default: "bench" });
      if (path === "/v1/audio/transcriptions") {
        state.transcriptions += 1;
        const riff = body.indexOf("RIFF");
        const text = riff >= 0 ? hear(body.subarray(riff)) : "";
        setTimeout(() => json({ text }), sttMs);
        return;
      }
      if (path === "/v1/audio/speech") {
        state.speeches += 1;
        let gone = false;
        res.on("close", () => { gone = true; });
        const text = String((JSON.parse(body.toString("utf8") || "{}") as { input?: unknown }).input ?? "");
        const total = Math.max(4, Math.round(text.length / 1.5)); // 100 ms chunks, about 15 characters a second
        voice = voice.then(async () => {
          if (gone) return;
          await sleep(ttsFirstMs);
          res.writeHead(200, { "content-type": "audio/pcm" });
          for (let i = 0; i < total && !gone; i++) {
            res.write(Buffer.alloc(RT_RATE / 10 * 2, 3));
            await sleep(100 * rtf);
          }
          res.end();
        });
        return;
      }
      res.writeHead(404).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    api: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`,
    state,
    close: () => new Promise<void>((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); }),
  };
}

function loadClips(dir: string, read: (path: string) => Buffer): Map<string, Clip> {
  const clips = new Map<string, Clip>();
  for (const name of new Set(PARITY_SCENARIOS.flatMap((scenario) => scenario.steps.flatMap((step) => ("clip" in step ? [step.clip] : []))))) {
    const path = join(dir, `${name}.wav`);
    if (dir && !existsSync(path)) throw new Error(`BENCH_WAV_DIR has no ${name}.wav`);
    const mic = dir ? resample(readWavPcm16(path), wavRate(path, read), MIC_RATE) : toneClip(CLIP_WORDS[name]!, CLIP_HZ.get(name)!);
    let firstVoiced = -1;
    let lastVoiced = 0;
    for (let at = 0; at + VAD_FRAME <= mic.length; at += VAD_FRAME) {
      if (rms(mic.subarray(at, at + VAD_FRAME)) > VOICED_RMS) {
        if (firstVoiced < 0) firstVoiced = at;
        lastVoiced = at + VAD_FRAME;
      }
    }
    clips.set(name, { mic, firstVoiced: Math.max(0, firstVoiced), lastVoiced });
  }
  return clips;
}

/** The VAD of this bench: a frame's first sample carries its probability. */
const scriptedVad: VoiceProbability = { probability: async (frame) => Math.round(frame[0]! * 1e4) / 10, reset() {} };
function micFrame(samples: Float32Array | null): Float32Array {
  const out = new Float32Array(VAD_FRAME);
  if (samples) out.set(samples.subarray(0, VAD_FRAME));
  else out.fill(0.0005);
  // a soft consonant keeps a turn going (as a trained detector does) but starts none
  const level = samples ? rms(out) : 0;
  out[0] = (level > VOICED_RMS ? 0.92 : level > SOFT_RMS ? 0.4 : 0.03) / 1000;
  return out;
}

/** What was audible, on a clock instead of a sound card: each chunk plays
 * right after the one before it (or `leadMs` from now after a silence), as
 * the page's players schedule it. */
export class Timeline {
  /** [start, end] of each uninterrupted stretch of sound */
  spans: Array<[number, number]> = [];
  private until = 0;
  constructor(private readonly leadMs: number) {}
  get busy(): boolean { return performance.now() < this.until; }
  get end(): number { return this.until; }
  /** Schedule `ms` of sound; returns when it starts. */
  add(ms: number): number {
    const now = performance.now();
    const joins = this.until >= now && this.spans.length > 0;
    const start = joins ? this.until : now + this.leadMs;
    this.until = start + ms;
    if (joins) this.spans.at(-1)![1] = this.until;
    else this.spans.push([start, this.until]);
    return start;
  }
  /** Everything scheduled stops now. */
  cut(): void {
    const now = performance.now();
    this.spans = this.spans.filter(([start]) => start < now);
    const last = this.spans.at(-1);
    if (last && last[1] > now) last[1] = now;
    this.until = 0;
  }
  reset(): void {
    this.spans = [];
    this.until = 0;
  }
  /** Silences of `minMs` or more between two stretches that began after `from`. */
  gaps(from: number, minMs = 150): number[] {
    const spans = this.spans.filter(([, end]) => end > from);
    const out: number[] = [];
    for (let i = 1; i < spans.length; i++) {
      const gap = Math.round(spans[i]![0] - spans[i - 1]![1]);
      if (gap >= minMs) out.push(gap);
    }
    return out;
  }
}

/** The local call's player without a sound card: sentences play in order,
 * each from its first chunk, for as long as its PCM lasts. */
class TimelinePlayer {
  events: PcmPlayer["events"] = {};
  readonly timeline = new Timeline(15);
  private queue: Sentence[] = [];
  private pumping = false;
  private generation = 0;
  private reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  speed = 1;
  duckLevel = 1;
  open() { return {} as AudioContext; }
  get output() { return null; }
  get busy() { return this.queue.length > 0 || this.pumping || this.timeline.busy; }
  level() { return this.timeline.busy ? 0.1 * this.duckLevel : 0; }
  enqueue(sentence: Sentence) {
    this.queue.push(sentence);
    if (!this.pumping) void this.pump();
  }
  duck(level = 0.12) { this.duckLevel = level; }
  unduck() { this.duckLevel = 1; }
  extend(text: string, _caption?: unknown, sentence?: Sentence) { if (sentence) sentence.text += text; }
  async cancel() {
    this.generation += 1;
    for (const sentence of this.queue) sentence.abort();
    this.queue = [];
    this.timeline.cut();
    this.pumping = false;
    this.duckLevel = 1;
    const reader = this.reader;
    this.reader = undefined;
    try { await reader?.cancel(); } catch { /* already closed */ }
  }
  tone() {}
  async close() { await this.cancel(); }
  resetLedger() {}
  playback() { return { heard: "", unheard: "" }; }
  private async pump() {
    if (this.pumping) return;
    this.pumping = true;
    const mine = this.generation;
    try {
      while (this.queue.length && mine === this.generation) {
        const sentence = this.queue.shift()!;
        const audio = await sentence.audio.catch((error: unknown) => { this.events.onError?.(error); return null; });
        if (!audio || mine !== this.generation) continue;
        const reader = audio.body.getReader();
        this.reader = reader;
        let first = true;
        let carry = 0;
        try {
          for (;;) {
            const { done, value } = await reader.read().catch(() => ({ done: true as const, value: undefined }));
            if (done || !value || mine !== this.generation) break;
            const bytes = value.byteLength + carry;
            carry = bytes % 2;
            const start = this.timeline.add(((bytes - carry) / 2 / audio.sampleRate) * 1000);
            if (first) {
              first = false;
              setTimeout(() => { if (mine === this.generation) this.events.onSentenceStart?.(sentence.text, sentence.filler ? { filler: true } : undefined); }, Math.max(0, start - performance.now()));
            }
          }
        } finally {
          if (this.reader === reader) this.reader = undefined;
        }
      }
    } finally {
      if (mine === this.generation) this.pumping = false;
    }
    if (mine !== this.generation) return;
    if (this.queue.length) { void this.pump(); return; }
    const idle = () => {
      if (mine !== this.generation || this.queue.length || this.pumping) return;
      if (this.timeline.busy) { setTimeout(idle, Math.max(10, this.timeline.end - performance.now())); return; }
      this.events.onIdle?.();
    };
    setTimeout(idle, Math.max(0, this.timeline.end - performance.now()) + 20);
  }
}

/** A real-time source of audio: clips are queued, silence fills the rest.
 * `onChunk` gets `chunk` samples every `chunk / rate` seconds. */
class Line {
  private queue: Float32Array[] = [];
  private stopped = false;
  private readonly done: Promise<void>;
  /** when the last voiced sample of the clip being played was sent */
  lastVoicedAt = 0;
  firstVoicedAt = 0;
  constructor(private readonly rate: number, private readonly chunk: number, onChunk: (samples: Float32Array | null) => void) {
    this.done = (async () => {
      const t0 = performance.now();
      const ms = (chunk / rate) * 1000;
      for (let i = 0; !this.stopped; i++) {
        await sleep(t0 + i * ms - performance.now());
        const next = this.queue.shift() ?? null;
        const level = next ? rms(next) : 0;
        if (level > SOFT_RMS) this.lastVoicedAt = performance.now();
        if (level > VOICED_RMS) this.firstVoicedAt ||= performance.now();
        onChunk(next);
      }
    })();
  }
  /** Queue a clip; resolves once its last sample was sent. */
  async say(pcm16k: Float32Array): Promise<void> {
    this.firstVoicedAt = 0;
    const pcm = resample(pcm16k, MIC_RATE, this.rate);
    for (let at = 0; at + this.chunk <= pcm.length; at += this.chunk) this.queue.push(pcm.subarray(at, at + this.chunk));
    while (this.queue.length && !this.stopped) await sleep(16);
  }
  async stop(): Promise<void> {
    this.stopped = true;
    await this.done;
  }
}

/** A loopback stand-in for the hosted voice agent the realtime bridge
 * talks to: server turn detection on the session's own silence, the words
 * from the local speech server, and the bot's reply spoken by it. */
async function startRealtimeStandIn(speechApi: string, voice: string) {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  const sttMs = process.env.BENCH_RT_STT_MS ? knob("BENCH_RT_STT_MS", 0) : null;
  const ttsMs = process.env.BENCH_RT_TTS_MS ? knob("BENCH_RT_TTS_MS", 0) : null;
  const sessions: Array<Record<string, unknown>> = [];
  server.on("connection", (socket) => {
    const send = (event: Record<string, unknown>) => { if (socket.readyState === 1) socket.send(JSON.stringify(event)); };
    let silenceMs = 500;
    let speaking = false;
    let voicedMs = 0;
    let quietMs = 0;
    let heard: Buffer[] = [];
    let preroll: Buffer[] = [];
    let item = 0;
    let response = 0;
    let speech: AbortController | null = null;
    const transcribe = async (pcm: Buffer): Promise<string> => {
      const samples = new Float32Array(pcm.length / 2);
      for (let i = 0; i < samples.length; i++) samples[i] = pcm.readInt16LE(i * 2) / 32768;
      const mic = resample(samples, RT_RATE, MIC_RATE);
      const wav = Buffer.alloc(44 + mic.length * 2);
      wav.write("RIFF", 0); wav.writeUInt32LE(36 + mic.length * 2, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16);
      wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(MIC_RATE, 24); wav.writeUInt32LE(MIC_RATE * 2, 28);
      wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(mic.length * 2, 40);
      for (let i = 0; i < mic.length; i++) wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, mic[i]!)) * 32767), 44 + i * 2);
      const form = new FormData();
      form.append("model", "whisper-1");
      form.append("file", new Blob([new Uint8Array(wav)], { type: "audio/wav" }), "turn.wav");
      const started = performance.now();
      const answer = await fetch(`${speechApi}/audio/transcriptions`, { method: "POST", body: form });
      const text = answer.ok ? String(((await answer.json()) as { text?: unknown }).text ?? "") : "";
      if (sttMs !== null) await sleep(sttMs - (performance.now() - started));
      return text;
    };
    const speak = async (text: string) => {
      const id = `resp_${++response}`;
      const controller = new AbortController();
      speech = controller;
      send({ type: "response.created", response: { id } });
      let status = "completed";
      try {
        const started = performance.now();
        const answer = await fetch(`${speechApi}/audio/speech`, {
          method: "POST", headers: { "content-type": "application/json" }, signal: controller.signal,
          body: JSON.stringify({ model: "tts-1", input: text, voice, response_format: "pcm", stream: true }),
        });
        if (!answer.ok || !answer.body) throw new Error(`speech ${answer.status}`);
        const reader = answer.body.getReader();
        let first = true;
        let carry = Buffer.alloc(0);
        for (;;) {
          const { done, value } = await reader.read();
          if (done || controller.signal.aborted) break;
          if (first && ttsMs !== null) await sleep(ttsMs - (performance.now() - started));
          first = false;
          const bytes = Buffer.concat([carry, Buffer.from(value)]);
          const even = bytes.length - (bytes.length % 2);
          carry = bytes.subarray(even);
          if (even) send({ type: "response.output_audio.delta", response_id: id, delta: bytes.subarray(0, even).toString("base64") });
        }
        if (controller.signal.aborted) status = "cancelled";
      } catch {
        status = controller.signal.aborted ? "cancelled" : "failed";
      }
      if (speech === controller) speech = null;
      send({ type: "response.output_audio_transcript.done", response_id: id, transcript: text });
      send({ type: "response.done", response: { id, status } });
    };
    socket.on("message", (raw) => {
      let event: Record<string, any>;
      try { event = JSON.parse(String(raw)) as Record<string, any>; } catch { return; }
      if (event.type === "session.update") {
        sessions.push(event.session);
        const wanted = Number(event.session?.turn_detection?.silence_duration_ms);
        if (Number.isFinite(wanted) && wanted > 0) silenceMs = wanted;
        send({ type: "session.updated", session: {} });
        return;
      }
      if (event.type === "response.cancel") { speech?.abort(); return; }
      if (event.type === "conversation.item.create" && event.item?.type === "force_message") {
        void speak(String(event.item.content?.[0]?.text ?? ""));
        return;
      }
      if (event.type !== "input_audio_buffer.append") return;
      const pcm = Buffer.from(String(event.audio), "base64");
      const samples = new Float32Array(pcm.length / 2);
      for (let i = 0; i < samples.length; i++) samples[i] = pcm.readInt16LE(i * 2) / 32768;
      const ms = (samples.length / RT_RATE) * 1000;
      const voiced = rms(samples) > (speaking ? SOFT_RMS : VOICED_RMS);
      if (!speaking) {
        preroll.push(pcm);
        if (preroll.length > 12) preroll.shift();
        voicedMs = voiced ? voicedMs + ms : 0;
        if (voicedMs < 80) return;
        speaking = true;
        quietMs = 0;
        heard = preroll;
        preroll = [];
        // server turn detection cuts its own response when the person speaks
        speech?.abort();
        send({ type: "input_audio_buffer.speech_started" });
        return;
      }
      heard.push(pcm);
      quietMs = voiced ? 0 : quietMs + ms;
      if (quietMs < silenceMs) return;
      speaking = false;
      voicedMs = 0;
      const audio = Buffer.concat(heard);
      heard = [];
      send({ type: "input_audio_buffer.speech_stopped" });
      const id = `item_${++item}`;
      void transcribe(audio).then((text) => send({ type: "conversation.item.input_audio_transcription.completed", item_id: id, transcript: text }));
    });
    socket.on("close", () => speech?.abort());
  });
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  const address = server.address() as { port: number };
  return {
    url: `ws://127.0.0.1:${address.port}/v1/realtime`,
    sessions,
    close: () => new Promise<void>((resolve) => {
      for (const client of server.clients) client.terminate();
      server.close(() => resolve());
    }),
  };
}

async function startServer(env: Record<string, string>, engineEnv: Record<string, string>, speechApi: string) {
  const port = await freePortBlock([0, 1]);
  const dataDir = mkdtempSync(join(tmpdir(), "omb-voice-parity-"));
  mkdirSync(join(dataDir, "tmp"), { recursive: true });
  const wrapper = join(dataDir, "bench-engine.mjs");
  writeFileSync(wrapper, [
    "#!/usr/bin/env node",
    ...Object.entries(engineEnv).map(([key, value]) => `process.env[${JSON.stringify(key)}] = ${JSON.stringify(value)};`),
    'process.stdin.on("end", () => process.exit(0));',
    `await import(${JSON.stringify(pathToFileURL(join(ROOT, "server", "testing", "fake-claude-cli.ts")).href)});`,
  ].join("\n"), { mode: 0o700 });
  writeFileSync(join(dataDir, "config.json"), JSON.stringify({ instances: { claude: { driver: "claudeAgent", displayName: "Bench", config: { cli: wrapper } } } }));
  // the person's own model server: it announces what it does on /models
  writeFileSync(join(dataDir, "provider-servers.json"), JSON.stringify([{ instanceId: SERVER_ID, name: "Bench speech", url: speechApi, protocol: "openai", models: [] }]));
  const childEnv = { ...verificationServerEnvironment(process.env, dataDir, port), SAGAX_XAI_VOICE_KEY: FAKE_KEY, ...env };
  let out = "";
  const child: ChildProcess = spawn(process.execPath, ["--experimental-strip-types", join(ROOT, "server", "index.ts")], { cwd: ROOT, env: childEnv, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout!.on("data", (chunk) => (out += chunk));
  child.stderr!.on("data", (chunk) => (out += chunk));
  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 40_000;
  for (;;) {
    try { if ((await fetch(`${url}/api/health`)).ok) break; } catch { /* starting */ }
    if (Date.now() > deadline) throw new Error(`bench server did not start:\n${out}`);
    await sleep(150);
  }
  return { url, child, log: () => out };
}

type Api = (method: string, path: string, body?: unknown) => Promise<any>;

/** The thread's runtime events, as the page's store hears them. */
function watchEvents(origin: string, onFrame: (frame: any) => void): { ready: Promise<boolean>; close(): void } {
  const controller = new AbortController();
  let resolve!: (ok: boolean) => void;
  const ready = new Promise<boolean>((done) => { resolve = done; });
  void (async () => {
    const response = await fetch(`${origin}/api/events`, { headers: { origin }, signal: controller.signal });
    if (!response.ok || !response.body) return resolve(false);
    resolve(true);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      let cut;
      while ((cut = buffer.indexOf("\n\n")) >= 0) {
        const block = buffer.slice(0, cut);
        buffer = buffer.slice(cut + 2);
        const data = block.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("");
        if (!data) continue;
        try { onFrame(JSON.parse(data)); } catch { /* not JSON */ }
      }
    }
  })().catch(() => resolve(false));
  return { ready, close: () => controller.abort() };
}

const since = (from: number, at: number | undefined) => (at === undefined || !from ? undefined : Math.round(at - from));

async function runLocal(origin: string, api: Api, bot: { id: string; threadId: string }, clips: Map<string, Clip>, provider: string, voice: string): Promise<ParityRow[]> {
  const headers = { "content-type": "application/json", origin };
  const threadId = bot.threadId;
  const callId = `parity-${Date.now().toString(36)}`;
  const uploadOnly = process.env.BENCH_UPLOAD_ONLY === "1";
  const duplex = process.env.BENCH_DUPLEX === "1";
  await api("POST", `/api/bots/${bot.id}/voice/call`, { threadId, callId, state: "start", language: "en" });
  let reply: BenchReplyState = { text: "" };
  const seen = { turnsStarted: 0, firstTokenAt: 0, interrupts: 0, speechCutAt: 0, audioStarts: [] as number[], utterances: [] as Array<{ text: string; at: number; continues?: boolean }>, partials: 0 };
  const hostOf = (url: string) => url.replace(/^ws:\/\/localhost/, origin.replace(/^http/, "ws"));
  const transcriber = new LiveTranscriber({
    botId: bot.id,
    language: () => "en",
    threadId: () => threadId,
    // BENCH_UPLOAD_ONLY=1: the listen socket is refused, each phrase is uploaded whole
    backoffMs: uploadOnly ? [] : undefined,
    socket: (url) => {
      if (uploadOnly) return { addEventListener(type: string, cb: () => void) { if (type === "error") setTimeout(cb, 1); }, close() {}, send() {}, readyState: 3 } as unknown as globalThis.WebSocket;
      const listen = new URL(hostOf(url));
      listen.searchParams.set("stt", provider);
      listen.searchParams.set("localCall", "1");
      return new WebSocket(listen, { headers: { origin } }) as unknown as globalThis.WebSocket;
    },
    transcribe: async (_botId, audio, language, thread) => {
      const query = new URLSearchParams({ language, ...(thread ? { threadId: thread } : {}), stt: provider, localCall: "1" });
      const response = await fetch(`${origin}/api/bots/${bot.id}/voice/transcribe?${query}`, { method: "POST", headers: { origin, "content-type": audio.type || "audio/wav" }, body: audio });
      if (!response.ok) throw new Error(`transcribe ${response.status}: ${(await response.text()).slice(0, 200)}`);
      return String(((await response.json()) as { text?: unknown }).text ?? "");
    },
  });
  const speech = async (_botId: string, text: string, settings: { speed?: number; language?: string }, thread?: string, signal?: AbortSignal) => {
    const response = await fetch(`${origin}/api/bots/${bot.id}/voice/stream?localCall=1`, {
      method: "POST", headers, signal,
      body: JSON.stringify({ text, tts: provider, stt: provider, voice, voices: `${encodeURIComponent(provider)}:${encodeURIComponent(voice)}`, speed: settings.speed, language: settings.language, threadId: thread }),
    });
    if (response.status === 204 || !response.body) return null;
    if (!response.ok) throw new Error(`speech ${response.status}: ${(await response.text()).slice(0, 200)}`);
    return { body: response.body, sampleRate: Number(response.headers.get("x-voice-sample-rate")) || 24_000 };
  };
  const player = new TimelinePlayer();
  const call = new VoiceCall({
    botId: bot.id,
    threadId: () => threadId,
    voice: () => ({ voice, speed: 1, language: "en", tts: provider, stt: provider, voices: { [provider]: voice } }) as never,
    // the page's defaults, minus what needs a sound card or an enrolled voice
    settings: () => ({ ...DEFAULT_CALL_SETTINGS, onlyMyVoice: false, earcons: false, thinkingCue: false, fullDuplex: duplex }),
    localSpeech: true,
    speech: speech as never,
    player: player as unknown as PcmPlayer,
    transcriber,
    models: async () => ({ vad: scriptedVad, embedder: null }),
    voiceprint: null,
    getUserMedia: async () => ({ getTracks: () => [], getAudioTracks: () => [] }) as unknown as MediaStream,
    createCaptureContext: () => ({
      sampleRate: MIC_RATE, state: "running", resume: async () => {}, close: async () => {}, destination: {},
      createMediaStreamSource: () => ({ connect() {}, disconnect() {} }),
      createAnalyser: () => ({ fftSize: 0, connect() {}, disconnect() {} }),
      createScriptProcessor: () => ({ connect() {}, disconnect() {}, onaudioprocess: null }),
    }) as unknown as AudioContext,
  });
  let metrics: Record<string, number | boolean | string | undefined> = {};
  const errors: string[] = [];
  let duckMs: number | undefined;
  call.on("metrics", (turn, barge) => {
    if (turn) metrics = { ...turn } as never;
    if (barge?.duckedAt !== undefined) duckMs = Math.round(barge.duckedAt - barge.candidateAt);
  });
  call.on("partial", () => { seen.partials += 1; });
  call.on("error", (reason, cause) => errors.push(`${reason}: ${cause instanceof Error ? cause.message : ""}`));
  call.on("speech-cancelled", () => { seen.speechCutAt ||= performance.now(); });
  const answered = new Set<number>();
  let audible = false;
  call.on("state", (state) => {
    if (state.botAudible && !audible) {
      seen.audioStarts.push(performance.now());
      answered.add(seen.turnsStarted);
    }
    audible = state.botAudible;
  });
  call.on("utterance", (text, _metrics, turn) => {
    seen.utterances.push({ text, at: performance.now(), ...(turn.continues ? { continues: true } : {}) });
    reply = { text: "", sentAt: performance.now() };
    void api("POST", `/api/bots/${bot.id}/messages`, {
      threadId, text, sendId: turn.utteranceId,
      voiceCall: {
        callId, utteranceId: turn.utteranceId, language: "en",
        ...(turn.continues ? { continues: true } : {}),
        ...(turn.interrupted ? { interrupted: true } : {}),
        ...(duplex ? { duplex: true } : {}),
        ...(turn.speculative ? { speculative: true } : {}),
      },
    }).then((sent) => { if (!sent.ok) errors.push(`send ${sent.status}`); });
  });
  call.on("interrupt-bot", (target) => {
    seen.interrupts += 1;
    reply.discard = true;
    void api("POST", `/api/bots/${bot.id}/interrupt`, benchInterruptBody(threadId, target));
  });
  const events = watchEvents(origin, (frame) => {
    const event = frame?.kind === "runtime" ? frame.event : null;
    if (!event || event.threadId !== threadId) return;
    if (event.type === "turn.started") seen.turnsStarted += 1;
    applyBenchRuntimeEvent(event, threadId, reply, {
      progress: (text) => { seen.firstTokenAt ||= performance.now(); call.replyProgress(text); },
      done: (text) => { void call.replyDone(text); },
      setBusy: (busy) => call.setBotBusy(busy),
    });
  });
  await events.ready;
  await call.start();
  log(`local call started streaming=${transcriber.streaming} uploadOnly=${uploadOnly} duplex=${duplex}`);
  const line = new Line(MIC_RATE, VAD_FRAME, (samples) => call.frame(micFrame(samples)));
  const rows: ParityRow[] = [];
  try {
    await sleep(600);
    for (const scenario of PARITY_SCENARIOS) {
      Object.assign(seen, { turnsStarted: 0, firstTokenAt: 0, interrupts: 0, speechCutAt: 0, audioStarts: [], utterances: [], partials: 0 });
      metrics = {};
      errors.length = 0;
      answered.clear();
      player.timeline.reset();
      const row: ParityRow = { path: "local", scenario: scenario.name, turns: 0, botTurns: 0, answers: 0, heard: [], notes: [] };
      let speechEnd = 0;
      let firstMetrics: typeof metrics = {};
      let overAt = 0;
      let secondEnd = 0;
      for (const step of scenario.steps) {
        if ("silenceMs" in step) { await sleep(step.silenceMs); continue; }
        const clip = clips.get(step.clip)!;
        if ("overAnswerMs" in step) {
          // wait for the first answer's first sound, then talk over it
          const deadline = performance.now() + 30_000;
          while (!seen.audioStarts.length && performance.now() < deadline) await sleep(20);
          firstMetrics = { ...metrics };
          row.firstToken = since(speechEnd, seen.firstTokenAt || undefined);
          await sleep(step.overAnswerMs);
          seen.speechCutAt = 0;
          duckMs = undefined;
          await line.say(clip.mic);
          overAt = line.firstVoicedAt;
          secondEnd = line.lastVoicedAt;
          continue;
        }
        await line.say(clip.mic);
        speechEnd = line.lastVoicedAt;
      }
      // the answer plays out
      const settle = performance.now() + 45_000;
      await sleep(1_500);
      while ((player.busy || call.current.botBusy || call.current.phase === "thinking" || call.current.phase === "hearing") && performance.now() < settle) await sleep(40);
      const audioEndAt = player.timeline.spans.at(-1)?.[1];
      await sleep(400);
      const m = (overAt ? firstMetrics : metrics) as Record<string, number | undefined>;
      row.turnEnded = since(speechEnd, m.endedAt);
      row.transcribed = since(speechEnd, m.transcribedAt);
      row.firstToken ??= since(speechEnd, seen.firstTokenAt || undefined);
      row.firstAudio = since(speechEnd, seen.audioStarts[0]);
      row.audioEnd = since(speechEnd, audioEndAt);
      row.turns = seen.utterances.length;
      row.botTurns = seen.turnsStarted;
      row.answers = answered.size;
      row.gaps = player.timeline.gaps(overAt ? secondEnd : speechEnd);
      row.heard = seen.utterances.map((utterance) => `${utterance.continues ? "(continues) " : ""}${utterance.text}`);
      if (overAt) {
        row.cutMs = since(overAt, seen.speechCutAt || undefined);
        if (duckMs !== undefined) row.notes.push(`ducked ${duckMs} ms after the first voiced frame the detector kept`);
        row.secondFirstAudio = since(secondEnd, seen.audioStarts.find((at) => at > secondEnd));
      }
      if (seen.interrupts) row.notes.push(`interrupts sent: ${seen.interrupts}`);
      if (seen.partials) row.notes.push(`partials: ${seen.partials}`);
      if (errors.length) row.notes.push(...errors);
      rows.push(row);
      log(`local ${scenario.name}: ${JSON.stringify(row)}`);
      await sleep(1_200);
    }
  } finally {
    await line.stop();
    events.close();
    call.end();
    await api("POST", `/api/bots/${bot.id}/voice/call`, { threadId, callId, state: "end" });
  }
  return rows;
}

async function runRealtime(origin: string, bot: { id: string; threadId: string }, clips: Map<string, Clip>): Promise<ParityRow[]> {
  const seen = { hearingAt: [] as number[], thinkingAt: [] as number[], transcripts: [] as Array<{ text: string; at: number }>, workingAt: [] as number[], audioStarts: [] as number[], clearAt: [] as number[], doneAt: [] as number[], firstTokenAt: 0, turnsStarted: 0, turnsDone: 0 };
  const timeline = new Timeline(50);
  const answered = new Set<string>();
  const notes: string[] = [];
  const events = watchEvents(origin, (frame) => {
    const event = frame?.kind === "runtime" ? frame.event : null;
    if (!event || event.threadId !== bot.threadId) return;
    if (event.type === "turn.started") seen.turnsStarted += 1;
    if (event.type === "turn.completed") seen.turnsDone += 1;
    if (event.type === "content.delta" && event.streamKind === "assistant_text") seen.firstTokenAt ||= performance.now();
  });
  await events.ready;
  const url = `${origin.replace(/^http/, "ws")}/api/bots/${bot.id}/voice/realtime?language=en&threadId=${bot.threadId}`;
  const socket = new WebSocket(url, { headers: { origin } });
  socket.binaryType = "arraybuffer";
  const ready = new Promise<boolean>((resolve) => {
    socket.on("message", (data, binary) => {
      const now = performance.now();
      if (binary) {
        // the page plays PCM16 in order, 50 ms after a silence (realtime-call.ts)
        const before = timeline.spans.length;
        const start = timeline.add(((data as ArrayBuffer).byteLength / 2 / RT_RATE) * 1000);
        if (timeline.spans.length > before) seen.audioStarts.push(start);
        return;
      }
      let frame: Record<string, unknown>;
      try { frame = JSON.parse(String(data)) as Record<string, unknown>; } catch { return; }
      if (frame.type === "ready") resolve(true);
      else if (frame.type === "refused") { notes.push(`refused: ${String(frame.code)}`); resolve(false); }
      else if (frame.type === "hearing") seen.hearingAt.push(now);
      else if (frame.type === "thinking") seen.thinkingAt.push(now);
      else if (frame.type === "transcript" && frame.who === "you") seen.transcripts.push({ text: String(frame.text), at: now });
      else if (frame.type === "working" && frame.busy === true) seen.workingAt.push(now);
      else if (frame.type === "clear") { seen.clearAt.push(now); timeline.cut(); }
      else if (frame.type === "speaking") answered.add(String(frame.responseId));
      else if (frame.type === "done") seen.doneAt.push(now);
      else if (frame.type === "error") notes.push(`error: ${String(frame.message)}`);
    });
    socket.on("close", () => resolve(false));
    socket.on("error", () => resolve(false));
  });
  if (!(await ready)) {
    events.close();
    socket.close();
    return [{ path: "realtime", scenario: "(call)", turns: 0, botTurns: 0, answers: 0, heard: [], notes: ["the realtime call did not open", ...notes] }];
  }
  const line = new Line(RT_RATE, 960, (samples) => {
    if (socket.readyState !== 1) return;
    const pcm = new Int16Array(960);
    if (samples) for (let i = 0; i < 960; i++) pcm[i] = Math.round(Math.max(-1, Math.min(1, samples[i]!)) * 32767);
    socket.send(pcm.buffer);
  });
  const rows: ParityRow[] = [];
  try {
    await sleep(600);
    for (const scenario of PARITY_SCENARIOS) {
      Object.assign(seen, { hearingAt: [], thinkingAt: [], transcripts: [], workingAt: [], audioStarts: [], clearAt: [], doneAt: [], firstTokenAt: 0, turnsStarted: 0, turnsDone: 0 });
      notes.length = 0;
      answered.clear();
      timeline.reset();
      const row: ParityRow = { path: "realtime", scenario: scenario.name, turns: 0, botTurns: 0, answers: 0, heard: [], notes: [] };
      let speechEnd = 0;
      let overAt = 0;
      let secondEnd = 0;
      let first: { thinking?: number; transcript?: number; token?: number; audio?: number } = {};
      for (const step of scenario.steps) {
        if ("silenceMs" in step) { await sleep(step.silenceMs); continue; }
        const clip = clips.get(step.clip)!;
        if ("overAnswerMs" in step) {
          const deadline = performance.now() + 30_000;
          while (!seen.audioStarts.length && performance.now() < deadline) await sleep(20);
          first = { thinking: seen.thinkingAt[0], transcript: seen.transcripts[0]?.at, token: seen.firstTokenAt || undefined, audio: seen.audioStarts[0] };
          await sleep(step.overAnswerMs);
          const clearsBefore = seen.clearAt.length;
          await line.say(clip.mic);
          overAt = line.firstVoicedAt;
          secondEnd = line.lastVoicedAt;
          row.cutMs = since(overAt, seen.clearAt[clearsBefore]);
          continue;
        }
        await line.say(clip.mic);
        speechEnd = line.lastVoicedAt;
      }
      const settle = performance.now() + 45_000;
      await sleep(2_000);
      let quietSince = 0;
      while (performance.now() < settle) {
        // done: nothing plays, the bot's turn is over, and it stayed so a moment
        const idle = !timeline.busy && seen.doneAt.length >= 1 && seen.turnsDone >= seen.turnsStarted;
        quietSince = idle ? quietSince || performance.now() : 0;
        if (quietSince && performance.now() - quietSince > 1_500) break;
        await sleep(40);
      }
      const audioEndAt = timeline.spans.at(-1)?.[1];
      row.turnEnded = since(speechEnd, first.thinking ?? seen.thinkingAt.at(overAt ? 0 : -1));
      row.transcribed = since(speechEnd, first.transcript ?? seen.transcripts.at(overAt ? 0 : -1)?.at);
      row.firstToken = since(speechEnd, first.token ?? (seen.firstTokenAt || undefined));
      row.firstAudio = since(speechEnd, first.audio ?? seen.audioStarts.find((at) => at > speechEnd));
      row.audioEnd = since(speechEnd, audioEndAt);
      row.turns = seen.transcripts.length;
      row.botTurns = seen.turnsStarted;
      row.answers = answered.size;
      row.gaps = timeline.gaps(overAt ? secondEnd : speechEnd);
      row.heard = seen.transcripts.map((transcript) => transcript.text);
      if (overAt) row.secondFirstAudio = since(secondEnd, seen.audioStarts.find((at) => at > secondEnd));
      row.notes.push(...notes);
      rows.push(row);
      log(`realtime ${scenario.name}: ${JSON.stringify(row)}`);
      await sleep(1_200);
    }
  } finally {
    await line.stop();
    events.close();
    try { socket.send(JSON.stringify({ type: "hangup" })); } catch { /* closed */ }
    socket.close();
  }
  return rows;
}

export interface ParityReport {
  rows: ParityRow[];
  setup: Record<string, unknown>;
  serverLog: string;
}

export async function runVoiceParityBench(read: (path: string) => Buffer): Promise<ParityReport> {
  const realApi = (process.env.BENCH_SPEECH_API ?? "").replace(/\/+$/, "");
  const wavDir = process.env.BENCH_WAV_DIR ?? "";
  if (realApi && !wavDir) throw new Error("with BENCH_SPEECH_API, BENCH_WAV_DIR holds the recorded phrases");
  const paths = (process.env.BENCH_PATHS ?? "local,realtime").split(",").map((path) => path.trim());
  const voice = process.env.BENCH_VOICE ?? "";
  const clips = loadClips(wavDir, read);
  const speechStandIn = realApi ? null : await startSpeechStandIn(clips);
  const speechApi = realApi || speechStandIn!.api;
  const provider = `server:${SERVER_ID}`;
  const xai = await startFakeXaiVoice({ transcript: "unused" });
  const standIn = await startRealtimeStandIn(speechApi, voice);
  const server = await startServer({
    SAGAX_XAI_TTS_API: `${xai.url}/v1`,
    SAGAX_XAI_REALTIME_URL: standIn.url,
    SAGAX_VOICE_FULL_DUPLEX: process.env.BENCH_SERVER_DUPLEX ?? "0",
  }, {
    FAKE_CLAUDE_MODE: "voice",
    FAKE_CLAUDE_COLD_MS: String(knob("BENCH_COLD_MS", 0)),
    FAKE_CLAUDE_FIRST_TOKEN_MS: String(knob("BENCH_FIRST_TOKEN_MS", 600)),
    FAKE_CLAUDE_TOKEN_MS: String(knob("BENCH_TOKEN_MS", 25)),
    FAKE_CLAUDE_VOICE_REPLY: process.env.BENCH_REPLY ?? "Sure. It is sunny in Montreal today, with a high of twenty degrees and a light wind. Tomorrow looks a little cooler, with some clouds in the afternoon. Do you want the forecast for the weekend too?",
  }, speechApi);
  const origin = server.url;
  const api: Api = async (method, path, body) => {
    const response = await fetch(`${origin}${path}`, { method, headers: { "content-type": "application/json", origin }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const parsed = await response.json().catch(() => ({})) as Record<string, unknown>;
    return { ok: response.ok, status: response.status, ...parsed };
  };
  const rows: ParityRow[] = [];
  const setup: Record<string, unknown> = {
    speech: realApi ? "a real local speech server" : `stand-in (transcription ${knob("BENCH_STT_MS", 100)} ms, first voice ${knob("BENCH_TTS_FIRST_MS", 450)} ms, voice made at ${knob("BENCH_TTS_RTF", 0.7)} of real time)`,
    firstTokenMs: knob("BENCH_FIRST_TOKEN_MS", 600), tokenMs: knob("BENCH_TOKEN_MS", 25),
    uploadOnly: process.env.BENCH_UPLOAD_ONLY === "1", duplex: process.env.BENCH_DUPLEX === "1",
    realtimeStandIn: { stt: process.env.BENCH_RT_STT_MS ? `fixed ${process.env.BENCH_RT_STT_MS} ms` : "the local speech server", tts: process.env.BENCH_RT_TTS_MS ? `fixed ${process.env.BENCH_RT_TTS_MS} ms` : "the local speech server" },
  };
  try {
    const bot = (await api("GET", "/api/bots")).bots?.[0] as { id: string; threadId: string } | undefined;
    if (!bot) throw new Error("the bench server has no bot");
    const status = await api("GET", `/api/bots/${bot.id}/voice/status?tts=${encodeURIComponent(provider)}&stt=${encodeURIComponent(provider)}`);
    setup.providers = status.providers;
    setup.realtime = status.realtime;
    log(`status providers=${JSON.stringify(status.providers)} realtime=${String(status.realtime)}`);
    if (paths.includes("local")) rows.push(...await runLocal(origin, api, bot, clips, provider, voice));
    if (paths.includes("realtime")) {
      rows.push(...await runRealtime(origin, bot, clips));
      setup.realtimeSession = standIn.sessions[0];
    }
  } finally {
    server.child.kill("SIGTERM");
    await xai.close();
    await standIn.close();
    await speechStandIn?.close();
  }
  return { rows, setup, serverLog: server.log() };
}

/** The report as a table (ms from the real end of speech). */
export function parityTable(rows: readonly ParityRow[]): string {
  const cell = (value: number | undefined) => (value === undefined ? "?" : String(value));
  const lines = ["| path | phrase | turn ended | words back | first token | first sound | sound ends | turns sent | bot turns | answers | silences in the answer | cut | 2nd first sound |", "|---|---|---|---|---|---|---|---|---|---|---|---|---|"];
  for (const row of rows) {
    lines.push(`| ${row.path} | ${row.scenario} | ${cell(row.turnEnded)} | ${cell(row.transcribed)} | ${cell(row.firstToken)} | ${cell(row.firstAudio)} | ${cell(row.audioEnd)} | ${row.turns} | ${row.botTurns} | ${row.answers} | ${row.gaps?.length ? row.gaps.join(", ") : "none"} | ${cell(row.cutMs)} | ${cell(row.secondFirstAudio)} |`);
  }
  return lines.join("\n");
}
