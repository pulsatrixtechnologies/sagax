// The loopback stand-ins of the voice call parity bench
// (scripts/voice-parity-bench.ts): the phrases, a compatible local speech
// server with fixed timings, and the hosted voice agent the realtime bridge
// talks to. Nothing here needs a microphone, a speaker or a network.
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

import { WebSocketServer, type WebSocket } from "ws";

import { VAD_FRAME } from "../src/lib/voice-mode/vad.ts";
import { readWavPcm16 } from "./voice-latency-bench.ts";

export const MIC_RATE = 16_000;
export const RT_RATE = 24_000;
export const VOICED_RMS = 0.01;
export const SOFT_RMS = 0.003;

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
export const knob = (name: string, fallback: number) => {
  const raw = process.env[name];
  const value = Number(raw);
  return raw !== undefined && raw !== "" && Number.isFinite(value) && value >= 0 ? value : fallback;
};

export function rms(samples: Float32Array): number {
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

export function resample(input: Float32Array, from: number, to: number): Float32Array {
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

function pcm16(samples: Buffer): Float32Array {
  const out = new Float32Array(Math.floor(samples.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = samples.readInt16LE(i * 2) / 32768;
  return out;
}

export interface Clip { mic: Float32Array; firstVoiced: number; lastVoiced: number }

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

/** The phrases of the bench: recorded (`dir` holds `<name>.wav`, 16-bit mono,
 * any rate) or made of tone bursts. */
export function loadClips(names: Iterable<string>, dir: string, read: (path: string) => Buffer): Map<string, Clip> {
  const clips = new Map<string, Clip>();
  for (const name of new Set(names)) {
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

/** A loopback stand-in for a compatible local speech server, with fixed
 * timings. It "hears" a clip by its pitch, and as many of its words as the
 * share of its voiced audio it was given.
 *
 * `BENCH_STT_STREAMS` (default `stt.stream`) is what its model announces
 * beside `audio.speech` and `audio.transcriptions`; empty, it only takes a
 * recording. With `stt.stream` it serves `WS /v1/stt`: the words of the
 * audio so far every BENCH_STT_PARTIAL_MS of new audio once
 * BENCH_STT_FIRST_MS of speech were heard (each written down in
 * BENCH_STT_MS), and the whole utterance BENCH_STT_FINAL_MS after a
 * `finalize`, with an estimate that the speaker is done.
 *
 * `BENCH_TTS_STREAMS` (default `tts.stream`) is the same for its voice;
 * empty, it says one request at a time over HTTP only. With `tts.stream`
 * it serves `WS /v1/tts`: text as it is written (`text.delta`), spoken in
 * pieces, each one generation with the HTTP route's timings: the first
 * piece at a clause (a comma after 12 characters) or a sentence, then
 * everything written while the last piece was spoken, up to its last
 * sentence end; `text.done` says the rest and answers `audio.done`,
 * `text.clear` cuts at once and answers `audio.clear`. */
export async function startSpeechStandIn(clips: Map<string, Clip>) {
  const sttMs = knob("BENCH_STT_MS", 100);
  const ttsFirstMs = knob("BENCH_TTS_FIRST_MS", 450);
  const rtf = knob("BENCH_TTS_RTF", 0.7);
  const partialMs = knob("BENCH_STT_PARTIAL_MS", 300);
  const finalMs = knob("BENCH_STT_FINAL_MS", 60);
  const firstMs = knob("BENCH_STT_FIRST_MS", 400);
  const words = (list: string) => list.split(",").map((word) => word.trim()).filter(Boolean);
  const streams = [...words(process.env.BENCH_STT_STREAMS ?? "stt.stream"), ...words(process.env.BENCH_TTS_STREAMS ?? "tts.stream")];
  const state = { transcriptions: 0, speeches: 0, listens: 0 };
  const clipMs = new Map([...clips].map(([name, clip]) => [name, toneMs(clip.mic, MIC_RATE).get(name) ?? 1]));
  /** The words of `samples`. A listen socket hears a phrase in pieces (one
   * for each finalize): `closed` is how much of each clip its earlier pieces
   * already wrote down (ms of tone), moved on when `keep` is set. */
  const hear = (samples: Float32Array, rate: number, closed?: Map<string, number>, keep = false): string => {
    const said: string[] = [];
    for (const [name, ms] of toneMs(samples, rate)) {
      // a few stray frames are another clip's edge, not words
      if (ms < 96) continue;
      const all = CLIP_WORDS[name]!.split(/\s+/);
      const whole = clipMs.get(name) ?? 1;
      const from = closed?.get(name) ?? 0;
      const ends = from + ms >= whole * 0.9;
      const to = ends ? whole : from + ms;
      const words = all.slice(Math.round((all.length * from) / whole), Math.round((all.length * to) / whole));
      if (keep) closed?.set(name, ends ? 0 : to);
      if (!words.length) continue;
      // a recorder closes a clip it was given cut with a period
      said.push(...(ends ? words : [...words.slice(0, -1), `${words.at(-1)!.replace(/[.,!?]+$/, "")}.`]));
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
      if (path === "/v1/models") return json({ data: [{ id: "bench-speech", capabilities: ["audio.speech", "audio.transcriptions", ...streams], ready: true }] });
      if (path === "/v1/voices" || path === "/v1/audio/voices") return json({ voices: ["bench"], default: "bench" });
      if (path === "/v1/audio/transcriptions") {
        state.transcriptions += 1;
        const riff = body.indexOf("RIFF");
        const wav = riff >= 0 ? body.subarray(riff) : null;
        const text = wav ? hear(pcm16(wav.subarray(wav.indexOf("data") + 8)), wav.readUInt32LE(24)) : "";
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
  // WS /v1/stt: the streaming shape (binary PCM in; transcript.created,
  // transcript.partial, a final on `finalize`, transcript.done on `audio.done`)
  const listeners = new WebSocketServer({ noServer: true });
  const listen = (peer: WebSocket, rate: number) => {
    state.listens += 1;
    const send = (frame: Record<string, unknown>) => { if (peer.readyState === 1) peer.send(JSON.stringify(frame)); };
    let heard: Buffer[] = [];
    let bytes = 0;
    let passed = 0;
    let serial = 0;
    let last = "";
    const said: string[] = [];
    const closed = new Map<string, number>();
    const words = (keep = false) => hear(pcm16(Buffer.concat(heard)), rate, closed, keep);
    send({ type: "transcript.created" });
    peer.on("message", (data: Buffer, binary: boolean) => {
      if (binary) {
        heard.push(data);
        bytes += data.byteLength;
        if (bytes - passed < (rate * 2 * partialMs) / 1000) return;
        passed = bytes;
        const mine = serial;
        // the first words wait for some speech: less is a guess, not a word
        const spoken = [...toneMs(pcm16(Buffer.concat(heard)), rate).values()].reduce((sum, ms) => sum + ms, 0);
        if (spoken < firstMs) return;
        const text = words();
        setTimeout(() => {
          if (mine !== serial || !text || text === last) return;
          last = text;
          send({ type: "transcript.partial", text, is_final: false, speech_final: false, end_of_turn_confidence: 0 });
        }, sttMs);
        return;
      }
      let message: { type?: unknown };
      try { message = JSON.parse(String(data)) as { type?: unknown }; } catch { return; }
      if (message.type === "finalize") {
        const text = words(true);
        heard = [];
        bytes = 0;
        passed = 0;
        serial += 1;
        last = "";
        if (text) said.push(text);
        const done = /[.!?]$/.test(text) ? 0.81 : text.endsWith(",") ? 0.2 : 0.45;
        setTimeout(() => send({ type: "transcript.partial", text, is_final: true, speech_final: true, end_of_turn_confidence: text ? done : 0 }), finalMs);
      } else if (message.type === "audio.done") {
        send({ type: "transcript.done", text: said.join(" ") });
        peer.close();
      }
    });
  };
  // WS /v1/tts: the streaming voice (text.delta, text.done and text.clear
  // in; audio.delta, audio.done and audio.clear out)
  const speak = (peer: WebSocket) => {
    state.speeches += 1;
    const send = (frame: Record<string, unknown>) => { if (peer.readyState === 1) peer.send(JSON.stringify(frame)); };
    /** written and not yet given to the voice */
    let text = "";
    /** text.done came for the utterance being written */
    let done = false;
    /** nothing of that utterance was spoken yet */
    let first = true;
    let speaking = false;
    let generation = 0;
    let idle: ReturnType<typeof setTimeout> | null = null;
    /** What the voice may say now. `settled`: nothing more came for a
     * moment, so a mark at the very end ends a sentence too. */
    const piece = (settled: boolean): string => {
      let cut = done ? text.length : -1;
      if (cut < 0) for (const match of text.matchAll(/[.!?…]["')\]]*(?=\s)/g)) cut = match.index + match[0].length;
      if (cut < 0 && settled && /[.!?…]["')\]]*\s*$/.test(text)) cut = text.length;
      if (cut < 0 && first) {
        const comma = /[,;:](?=\s)/.exec(text.slice(12));
        if (comma) cut = 12 + comma.index + 1;
      }
      if (cut <= 0) return "";
      const out = text.slice(0, cut);
      text = text.slice(cut);
      return out.trim();
    };
    const pump = (settled = false) => {
      if (speaking) return;
      const say = piece(settled);
      if (!say) {
        if (done && !text.trim()) {
          text = "";
          done = false;
          first = true;
          send({ type: "audio.done" });
        }
        return;
      }
      speaking = true;
      first = false;
      const mine = generation;
      const total = Math.max(4, Math.round(say.length / 1.5));
      voice = voice.then(async () => {
        if (mine !== generation) return;
        await sleep(ttsFirstMs);
        for (let i = 0; i < total && mine === generation && peer.readyState === 1; i++) {
          send({ type: "audio.delta", delta: Buffer.alloc(RT_RATE / 10 * 2, 3).toString("base64") });
          await sleep(100 * rtf);
        }
      }).then(() => {
        if (mine !== generation) return;
        speaking = false;
        pump();
      });
    };
    peer.on("message", (data: Buffer) => {
      let message: { type?: unknown; delta?: unknown };
      try { message = JSON.parse(String(data)) as { type?: unknown; delta?: unknown }; } catch { return; }
      if (idle) clearTimeout(idle);
      idle = null;
      if (message.type === "text.delta") {
        text += String(message.delta ?? "");
        idle = setTimeout(() => pump(true), 250);
        pump();
      } else if (message.type === "text.done") {
        done = true;
        pump();
      } else if (message.type === "text.clear") {
        generation += 1;
        text = "";
        done = false;
        first = true;
        speaking = false;
        send({ type: "audio.clear" });
      }
    });
    peer.on("close", () => { generation += 1; if (idle) clearTimeout(idle); });
  };
  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", "http://stand-in");
    if (url.pathname === "/v1/stt" && streams.includes("stt.stream")) listeners.handleUpgrade(req, socket, head, (peer) => listen(peer, Number(url.searchParams.get("sample_rate")) || MIC_RATE));
    else if (url.pathname === "/v1/tts" && streams.includes("tts.stream")) listeners.handleUpgrade(req, socket, head, speak);
    else socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    api: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`,
    state,
    close: () => new Promise<void>((resolve) => {
      for (const peer of listeners.clients) peer.terminate();
      server.closeAllConnections?.();
      server.close(() => resolve());
    }),
  };
}

/** A loopback stand-in for the hosted voice agent the realtime bridge
 * talks to: server turn detection on the session's own silence, the words
 * from the local speech server, and the bot's reply spoken by it. */
export async function startRealtimeStandIn(speechApi: string, voice: string) {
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
      const mic = resample(pcm16(pcm), RT_RATE, MIC_RATE);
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
      const samples = pcm16(pcm);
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
