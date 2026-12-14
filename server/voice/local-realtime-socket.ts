// A realtime voice made of a bot's own hearing and speech providers.
//
// The call bridge of the app (server/voice/realtime-call.ts) talks to a
// realtime voice over one socket: audio in, the person's words out, a text
// to say, its audio out. A computer or a declared speech server has no such
// socket: it takes one recording and says one text. This is that socket
// built over those two calls, so the same call bridge, with the bot's own
// turn writing every reply, runs on a provider that is not a realtime one.
// It decides the turns itself: the person speaks, a silence ends the turn.
import { randomUUID } from "node:crypto";

import { bytesOfPcm16, createResampler, loudness, pcm16Of, wavOfPcm16 } from "./phone-audio.ts";
import { REALTIME_SAMPLE_RATE, TURN_SILENCE_MS, type RealtimeSocket } from "./realtime-call.ts";

/** The two calls a provider that is not a realtime one answers. */
export interface LocalVoiceEngine {
  /** One recording (a WAV file) as the words said in it. */
  transcribe(wav: Uint8Array, signal: AbortSignal): Promise<string>;
  /** A text as raw 16-bit mono PCM at `sampleRate`. */
  speak(text: string, signal: AbortSignal): Promise<{ body: ReadableStream<Uint8Array>; sampleRate: number }>;
}

export interface LocalRealtimeOptions {
  /** The silence that ends a turn. A phone line needs a little more than a
   * microphone beside the person. */
  silenceMs?: number;
  /** How loud a frame must be to count as speech (root mean square, 0 to 1). */
  threshold?: number;
  /** The provider gave way: the socket closes, and the caller falls back. */
  onFailure?(role: "speech" | "hearing", error: unknown): void;
}

const OPEN = 1;
const CLOSED = 3;
const FRAME_MS = 20;
const FRAME = (REALTIME_SAMPLE_RATE * FRAME_MS) / 1000;
/** Loud frames in a row before it is speech: a click is not a word. */
const START_FRAMES = 3;
/** What is kept from before the first loud frame, so a word keeps its start. */
const LEAD_FRAMES = 15;
/** Shorter than this is a noise, not a turn. */
const MIN_SPEECH_MS = 250;
/** One turn never grows past this: it is heard as it stands. */
const MAX_SPEECH_MS = 30_000;
export const LOCAL_TURN_SILENCE_MS = TURN_SILENCE_MS + 200;
export const LOCAL_SPEECH_THRESHOLD = 0.02;

export function createLocalRealtimeSocket(engine: LocalVoiceEngine, options: LocalRealtimeOptions = {}): RealtimeSocket {
  const silenceFrames = Math.ceil((options.silenceMs ?? LOCAL_TURN_SILENCE_MS) / FRAME_MS);
  const threshold = options.threshold ?? LOCAL_SPEECH_THRESHOLD;
  let state: number = 0;
  let pending = new Int16Array(0);
  const lead: Int16Array[] = [];
  let loud = 0;
  let quiet = 0;
  let speech: Int16Array[] | null = null;
  let voiced = 0;
  let speaking: { id: string; abort: AbortController; reader?: ReadableStreamDefaultReader<Uint8Array> } | null = null;
  const hearing = new AbortController();

  const socket: RealtimeSocket = {
    get readyState() { return state; },
    onopen: null, onmessage: null, onclose: null, onerror: null,
    send(data) {
      if (state !== OPEN) return;
      let event: { type?: unknown; audio?: unknown; session?: { voice?: unknown }; item?: { type?: unknown; content?: Array<{ text?: unknown }> } };
      try { event = JSON.parse(data) as typeof event; } catch { return; }
      if (event.type === "input_audio_buffer.append" && typeof event.audio === "string") heard(pcm16Of(Buffer.from(event.audio, "base64")));
      else if (event.type === "session.update") emit({ type: "session.updated", session: typeof event.session?.voice === "string" ? { voice: event.session.voice } : {} });
      else if (event.type === "response.cancel") stopSpeaking();
      else if (event.type === "conversation.item.create" && event.item?.type === "force_message") {
        const text = (event.item.content ?? []).map((part) => (typeof part.text === "string" ? part.text : "")).join("").trim();
        if (text) void say(text);
      }
    },
    close(code = 1000) { end(code); },
  };

  function emit(event: Record<string, unknown>): void {
    if (state === OPEN) socket.onmessage?.({ data: JSON.stringify(event) });
  }

  function end(code: number): void {
    if (state === CLOSED) return;
    state = CLOSED;
    hearing.abort();
    speaking?.abort.abort();
    void speaking?.reader?.cancel().catch(() => {});
    speaking = null;
    socket.onclose?.({ code });
  }

  function fail(role: "speech" | "hearing", error: unknown): void {
    if (state !== OPEN) return;
    options.onFailure?.(role, error);
    socket.onerror?.({ message: error instanceof Error ? error.message : String(error) });
    end(1011);
  }

  function stopSpeaking(): void {
    const current = speaking;
    if (!current) return;
    speaking = null;
    current.abort.abort();
    void current.reader?.cancel().catch(() => {});
    emit({ type: "response.done", response: { id: current.id, status: "cancelled" } });
  }

  async function say(text: string): Promise<void> {
    stopSpeaking();
    const current: NonNullable<typeof speaking> = { id: randomUUID(), abort: new AbortController() };
    speaking = current;
    emit({ type: "response.created", response: { id: current.id } });
    try {
      const { body, sampleRate } = await engine.speak(text, current.abort.signal);
      const resample = createResampler(sampleRate, REALTIME_SAMPLE_RATE);
      const reader = body.getReader();
      current.reader = reader;
      if (speaking !== current) { void reader.cancel().catch(() => {}); return; }
      let odd: number | null = null;
      for (;;) {
        const { done, value } = await reader.read();
        if (done || speaking !== current) break;
        if (!value?.byteLength) continue;
        const bytes: Uint8Array = odd === null ? value : Buffer.concat([Buffer.of(odd), value]);
        odd = bytes.byteLength % 2 ? bytes[bytes.byteLength - 1]! : null;
        const samples = resample(pcm16Of(bytes));
        if (samples.length) emit({ type: "response.output_audio.delta", response_id: current.id, delta: Buffer.from(bytesOfPcm16(samples)).toString("base64") });
      }
      if (speaking !== current) return;
      speaking = null;
      emit({ type: "response.output_audio_transcript.done", response_id: current.id, transcript: text });
      emit({ type: "response.done", response: { id: current.id, status: "completed" } });
    } catch (error) {
      if (speaking !== current) return;
      speaking = null;
      fail("speech", error);
    }
  }

  async function transcribe(samples: Int16Array): Promise<void> {
    try {
      const text = (await engine.transcribe(wavOfPcm16(samples, REALTIME_SAMPLE_RATE), hearing.signal)).trim();
      if (text) emit({ type: "conversation.item.input_audio_transcription.completed", item_id: randomUUID(), transcript: text });
    } catch (error) {
      if (!hearing.signal.aborted) fail("hearing", error);
    }
  }

  function endOfTurn(): void {
    const said = speech;
    const enough = voiced * FRAME_MS >= MIN_SPEECH_MS;
    speech = null;
    voiced = 0;
    quiet = 0;
    emit({ type: "input_audio_buffer.speech_stopped" });
    if (!said || !enough) return;
    const samples = new Int16Array(said.reduce((total, part) => total + part.length, 0));
    let offset = 0;
    for (const part of said) { samples.set(part, offset); offset += part.length; }
    void transcribe(samples);
  }

  function frame(samples: Int16Array): void {
    const isLoud = loudness(samples) >= threshold;
    if (!speech) {
      lead.push(samples);
      if (lead.length > LEAD_FRAMES) lead.shift();
      loud = isLoud ? loud + 1 : 0;
      if (loud < START_FRAMES) return;
      // the person started talking: what was being said stops, as a realtime voice does
      speech = lead.splice(0);
      voiced = loud;
      loud = 0;
      quiet = 0;
      stopSpeaking();
      emit({ type: "input_audio_buffer.speech_started" });
      return;
    }
    speech.push(samples);
    if (isLoud) { voiced += 1; quiet = 0; } else quiet += 1;
    if (quiet >= silenceFrames || speech.length * FRAME_MS >= MAX_SPEECH_MS) endOfTurn();
  }

  function heard(samples: Int16Array): void {
    const all = new Int16Array(pending.length + samples.length);
    all.set(pending);
    all.set(samples, pending.length);
    let at = 0;
    for (; at + FRAME <= all.length; at += FRAME) frame(all.slice(at, at + FRAME));
    pending = all.slice(at);
  }

  // the bridge sets its handlers after it gets the socket
  setTimeout(() => {
    if (state !== 0) return;
    state = OPEN;
    socket.onopen?.({});
  }, 0);
  return socket;
}
