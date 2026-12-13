// A voice call as one realtime session (the maintainer, 2026-11-02): never text to
// speech. The page holds the microphone and the speaker; the server bridges
// them to the configured realtime voice (xAI's Voice Agent API, GET
// /api/bots/<id>/voice/realtime, server/voice/realtime-call.ts), which listens,
// decides the end of each turn, speaks, and is cut the moment the person
// talks over it. The bot's work runs as its own turns on the thread.
//
//   microphone (echo cancellation, noise suppression, auto gain)
//     -> 24 kHz PCM16, 40 ms frames -> the socket (echo residue sent as silence)
//   socket -> the voice's PCM16 -> played in order; "clear" drops what is queued
//
// The public surface is the one the call pill and the mascot use
// (CallControls in live-call-store.ts).
import { t } from "@/lib/i18n";
import { noteVoiceKeyFrame } from "./api";
import { EchoGuard } from "./echo";
import { INITIAL_CALL, type CallState } from "./call-machine";
import { callAudioConstraints } from "./call";

export const REALTIME_RATE = 24_000;
/** 40 ms of audio per frame sent. */
const FRAME_SAMPLES = 960;
/** The first chunk after a silence waits this much (a prebuffer, no click). */
const START_LEAD_S = 0.05;
const PING_MS = 10_000;

export interface RealtimeCallEvents {
  state: (state: CallState) => void;
  transcript: (line: { id: string; who: "you" | "bot"; text: string; interrupted?: boolean }) => void;
  /** the end of the person's speech to the first audio of the answer */
  firstAudio: (ms: number) => void;
  /** a plain sentence for the pill (a refused key, the voice gone) */
  note: (text: string, code?: string) => void;
  voiceChange: (status: "pending" | "applied" | "nextCall" | "defaulted") => void;
  ended: (by: string) => void;
}

export interface RealtimeCallOptions {
  url: string;
  /** default: navigator.mediaDevices.getUserMedia */
  getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  createContext?: () => AudioContext;
  createSocket?: (url: string) => WebSocket;
  deviceId?: () => string | undefined;
  /** push to talk: the microphone is sent only while held */
  pushToTalk?: () => boolean;
  /** The HTTP status of a URL, or "offline" (default: fetch). Used once
   * when the socket closed before the call was ready. */
  probe?: (url: string) => Promise<number | "offline">;
}

async function probeStatus(url: string): Promise<number | "offline"> {
  try {
    const res = await fetch(url, { cache: "no-store", credentials: "include" });
    return res.status;
  } catch {
    return "offline";
  }
}

const WORKLET = `
class Capture extends AudioWorkletProcessor {
  constructor() { super(); this.buffer = new Float32Array(${FRAME_SAMPLES}); this.at = 0; }
  process(inputs) {
    const input = inputs[0] && inputs[0][0];
    if (!input) return true;
    for (let i = 0; i < input.length; i++) {
      this.buffer[this.at++] = input[i];
      if (this.at === this.buffer.length) { this.port.postMessage(this.buffer.slice(0)); this.at = 0; }
    }
    return true;
  }
}
registerProcessor("sagax-realtime-capture", Capture);
`;

/** Float samples to little-endian PCM16. */
export function floatToPcm16(samples: Float32Array): Int16Array {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const value = Math.max(-1, Math.min(1, samples[i]!));
    out[i] = value < 0 ? value * 0x8000 : value * 0x7fff;
  }
  return out;
}

/** PCM16 to float samples. */
export function pcm16ToFloat(bytes: ArrayBuffer): Float32Array {
  const view = new Int16Array(bytes, 0, Math.floor(bytes.byteLength / 2));
  const out = new Float32Array(view.length);
  for (let i = 0; i < view.length; i++) out[i] = view[i]! / 0x8000;
  return out;
}

function level(samples: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i]! * samples[i]!;
  return Math.sqrt(sum / Math.max(1, samples.length));
}

/** The words a server refusal of the call carries, for the pill. The server
 * writes this sentence in the person's own language (server/voice/voice-mode.ts
 * picks it from the locale and sends it as the refusal's own words,
 * server/voice/grok-account-voice.ts voiceNameCallReason and noCallReason): a
 * refused voice name, a refused key, an unreachable service. The client knows
 * nothing of the person's language, so it never rewrites that sentence: doing
 * so dropped English on a French person for every code (#5220). The server is
 * the single source of these words. */
export function realtimeRefusalText(fallback: string): string {
  return fallback;
}

/** Why a call dropped, as the pill says it: the server refused the sign-in,
 * the voice refused the key, the network, or a server error. */
export type RealtimeDrop = "auth" | "key" | "network" | "server";

/** The catalog key of each drop line (#5222). These four lines are the only
 * voice failure text the client writes itself, and only for the closes the
 * server said nothing about: it names the catalog key and `t` renders it, so a
 * French person never reads English here either. Nothing invents a sentence
 * about the voice on the client (`realtimeRefusalText` passes the server's own
 * words through, and `voiceErrorNote` keeps that rule for the other voice
 * lines). */
export const REALTIME_DROP_KEYS: Record<RealtimeDrop, `voiceMode.drop.${RealtimeDrop}`> = {
  auth: "voiceMode.drop.auth",
  key: "voiceMode.drop.key",
  network: "voiceMode.drop.network",
  server: "voiceMode.drop.server",
};

/** A drop line in the language the app is showing, read when the pill shows
 * it (never at import time, so a language change is picked up). */
export function realtimeDropText(drop: RealtimeDrop): string {
  return t(REALTIME_DROP_KEYS[drop]);
}

/** A closed call socket as a drop reason. `ended` is the server's own
 * reason (its "ended" frame, by the voice); otherwise the close code, and
 * for a socket that closed before the call was ready (a refused upgrade:
 * the browser only sees 1006) the HTTP status of the voice status route,
 * fetched once to tell a sign-in refusal from a server error. */
export function realtimeDrop(input: { ended?: unknown; code?: number; ready: boolean; status?: number | "offline" }): RealtimeDrop {
  if (input.ended === "key" || input.ended === "network" || input.ended === "server") return input.ended;
  const { code } = input;
  if (code === 1008 || code === 4001 || code === 4003 || code === 4401 || code === 4403) return "auth";
  if (code === 1011 || code === 1012 || code === 1013 || code === 1014) return "server";
  if (input.status === "offline") return "network";
  if (input.status === 401 || input.status === 403) return "auth";
  if (typeof input.status === "number" && input.status >= 500) return "server";
  // the server answers HTTP but refused the call's socket: it did not open it
  if (!input.ready && typeof input.status === "number") return "server";
  return "network";
}

/** The voice status route beside a call socket URL (ws(s)://host/api/bots/<id>/voice/realtime?...). */
export function realtimeStatusUrl(socketUrl: string): string | null {
  try {
    const url = new URL(socketUrl);
    if (!url.pathname.endsWith("/voice/realtime")) return null;
    url.protocol = url.protocol === "wss:" ? "https:" : "http:";
    url.pathname = url.pathname.replace(/\/realtime$/, "/status");
    url.search = "";
    return url.toString();
  } catch {
    return null;
  }
}

export class RealtimeVoiceCall {
  private readonly o: RealtimeCallOptions;
  private state: CallState = { ...INITIAL_CALL, duplex: true };
  private readonly listeners = new Map<keyof RealtimeCallEvents, Set<(...args: never[]) => void>>();
  private connection = 0;
  private socket: WebSocket | null = null;
  private context: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private micAnalyser: AnalyserNode | null = null;
  private botAnalyser: AnalyserNode | null = null;
  private output: GainNode | null = null;
  private sources = new Set<AudioBufferSourceNode>();
  private nextTime = 0;
  private playbackLevel = 0;
  private readonly echo = new EchoGuard();
  private pushing = false;
  private ping: ReturnType<typeof setInterval> | null = null;
  private closed = false;
  private held = false;
  /** the server refused the call (its words are the note) */
  refused = false;
  /** the server said the call is ready */
  private ready = false;
  private retrySurface = false;

  /** A visible panel can keep the microphone and offer Retry on an upstream drop. */
  retainForRetry(): () => void {
    this.retrySurface = true;
    return () => { this.retrySurface = false; };
  }
  private voice: string;
  private socketVoice = "";
  private supportsVoiceChange = false;
  /** the server's reason when the voice ended the call */
  private endedReason: unknown;

  constructor(options: RealtimeCallOptions) {
    this.o = options;
    this.voice = new URL(options.url).searchParams.get("voice") ?? "";
  }

  on<K extends keyof RealtimeCallEvents>(name: K, cb: RealtimeCallEvents[K]): () => void {
    const set = this.listeners.get(name) ?? new Set();
    set.add(cb as never);
    this.listeners.set(name, set);
    return () => set.delete(cb as never);
  }

  private emit<K extends keyof RealtimeCallEvents>(name: K, ...args: Parameters<RealtimeCallEvents[K]>): void {
    for (const cb of this.listeners.get(name) ?? []) (cb as unknown as (...a: Parameters<RealtimeCallEvents[K]>) => void)(...args);
  }

  get current(): CallState {
    return this.state;
  }

  get analysers(): { mic: AnalyserNode | null; bot: AnalyserNode | null } {
    return { mic: this.micAnalyser, bot: this.botAnalyser };
  }

  /** Speaker verification belongs to the older pipeline: the realtime voice
   * hears the person through echo cancellation and its own turn detection. */
  get enrolled(): boolean {
    return false;
  }

  async enroll(): Promise<boolean> {
    return false;
  }

  forgetVoice(): void {}

  private set(patch: Partial<CallState>): void {
    const next = { ...this.state, ...patch };
    if (patch.phase === undefined && this.state.phase !== "held" && this.state.phase !== "ended") {
      next.phase = next.botAudible ? "speaking" : next.botBusy ? "thinking" : this.state.phase === "connecting" ? "connecting" : "listening";
    }
    this.state = next;
    this.emit("state", next);
  }

  async start(): Promise<void> {
    const getUserMedia = this.o.getUserMedia ?? ((constraints) => navigator.mediaDevices.getUserMedia(constraints));
    const supported = (typeof navigator !== "undefined" ? navigator.mediaDevices?.getSupportedConstraints?.() : undefined) as Record<string, boolean> | undefined;
    try {
      this.stream = await getUserMedia({ audio: callAudioConstraints(this.o.deviceId?.(), supported ?? {}), video: false });
    } catch {
      this.emit("note", "The microphone is not available. Allow it for Sagax and try again.", "microphone");
      this.set({ phase: "ended" });
      return;
    }
    if (this.closed) return this.release();
    const context = this.o.createContext?.() ?? new AudioContext({ sampleRate: REALTIME_RATE, latencyHint: "interactive" });
    this.context = context;
    this.output = context.createGain();
    this.botAnalyser = context.createAnalyser();
    this.output.connect(this.botAnalyser);
    this.botAnalyser.connect(context.destination);
    const source = context.createMediaStreamSource(this.stream);
    this.micAnalyser = context.createAnalyser();
    source.connect(this.micAnalyser);
    const url = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
    try {
      await context.audioWorklet.addModule(url);
    } finally {
      URL.revokeObjectURL(url);
    }
    const capture = new AudioWorkletNode(context, "sagax-realtime-capture");
    source.connect(capture);
    capture.port.onmessage = (event: MessageEvent<Float32Array>) => this.frame(event.data, context.sampleRate);
    if (!this.closed) this.connect();
  }

  private connect(): void {
    const url = new URL(this.o.url);
    if (this.voice) url.searchParams.set("voice", this.voice);
    else url.searchParams.delete("voice");
    this.connection++;
    this.pushing = false;
    this.endedReason = undefined;
    this.socketVoice = this.voice;
    this.ready = false;
    this.supportsVoiceChange = false;
    const socket = this.o.createSocket?.(url.toString()) ?? new WebSocket(url);
    if (this.ping) clearInterval(this.ping);
    socket.binaryType = "arraybuffer";
    this.socket = socket;
    socket.onmessage = (event) => {
      if (this.socket !== socket || this.closed) return;
      if (typeof event.data === "string") this.onFrame(event.data);
      else this.play(event.data as ArrayBuffer);
    };
    socket.onclose = (event) => {
      if (this.socket !== socket || this.closed || this.refused) return;
      this.socket = null;
      this.clear();
      const { code, reason } = event as CloseEvent;
      if (reason === "realtime_key_refused" || reason === "realtime_not_configured" || reason === "realtime_unreachable" || reason === "realtime_voice_unknown") {
        this.refused = true;
        this.emit("note", realtimeRefusalText(realtimeDropText("server")), reason);
        this.set({ phase: "ended" });
        return;
      }
      void this.dropped(code);
    };
    this.ping = setInterval(() => this.sendJson({ type: "ping" }), PING_MS);
  }

  /** The socket closed without a word from the server: say why in plain
   * words (realtimeDrop), in the language the app is showing (#5222), never
   * only "the call dropped". */
  private async dropped(code: number | undefined): Promise<void> {
    const attempt = this.connection;
    const ready = this.ready;
    const known = realtimeDrop({ code, ready, ended: this.endedReason });
    let drop = known;
    // a refused upgrade is a 1006 with no frame: ask the server over HTTP once
    if (!ready && known === "network" && this.endedReason === undefined) {
      const statusUrl = realtimeStatusUrl(this.o.url);
      if (statusUrl) drop = realtimeDrop({ code, ready, status: await (this.o.probe ?? probeStatus)(statusUrl) });
    }
    if (this.closed || attempt !== this.connection) return;
    if (drop === "auth") {
      this.refused = true;
      this.hangUp();
      this.emit("ended", "auth");
    }
    this.emit("note", realtimeDropText(drop), `dropped_${drop}`);
    if (!this.closed) this.set({ phase: "ended", botBusy: false });
  }

  setVoice(voice: string): void {
    if (this.closed || this.voice === voice) return;
    this.voice = voice;
    if (this.ready) this.sendVoiceChange();
  }

  private sendVoiceChange(): void {
    if (!this.supportsVoiceChange || this.socket?.readyState !== 1) {
      this.emit("voiceChange", "nextCall");
      return;
    }
    this.emit("voiceChange", "pending");
    this.sendJson({ type: "voice-change", voice: this.voice });
  }

  private sendJson(frame: Record<string, unknown>): void {
    if (this.socket?.readyState === 1) this.socket.send(JSON.stringify(frame));
  }

  /** A microphone frame: resampled to 24 kHz when the context runs at
   * another rate, echo residue sent as silence (the stream keeps its time
   * for the voice's turn detection). */
  private frame(samples: Float32Array, rate: number): void {
    if (this.closed || this.socket?.readyState !== 1) return;
    let frame = samples;
    if (rate !== REALTIME_RATE) {
      const ratio = rate / REALTIME_RATE;
      const length = Math.floor(samples.length / ratio);
      frame = new Float32Array(length);
      for (let i = 0; i < length; i++) frame[i] = samples[Math.floor(i * ratio)]!;
    }
    const silent = this.state.muted || this.held || (this.o.pushToTalk?.() === true && !this.pushing)
      || this.echo.update(level(frame), this.playbackLevel);
    const pcm = floatToPcm16(silent ? new Float32Array(frame.length) : frame);
    this.socket.send(pcm.buffer as ArrayBuffer);
  }

  private onFrame(text: string): void {
    let frame: Record<string, unknown>;
    try { frame = JSON.parse(text) as Record<string, unknown>; } catch { return; }
    switch (frame.type) {
      case "ready":
        this.ready = true;
        this.set({ phase: this.held ? "held" : "listening" });
        // the call went on over another key (one of the person's own is out
        // of credits or rejected): told to the pill's listeners, as the
        // other voice sockets do, never a silent switch
        noteVoiceKeyFrame(frame);
        this.supportsVoiceChange = frame.voiceChanges === true;
        if (this.voice !== this.socketVoice) this.sendVoiceChange();
        else this.emit("voiceChange", frame.voiceReset ? "defaulted" : "applied");
        return;
      case "voice-changed":
        if (frame.voice === this.voice) this.emit("voiceChange", frame.applied === true ? "applied" : "nextCall");
        return;
      case "hearing":
        this.set({ phase: "hearing" });
        return;
      case "thinking":
        this.set({ phase: "thinking" });
        return;
      case "clear":
        this.clear();
        return;
      case "speaking":
        this.set({ botAudible: true });
        return;
      case "done":
        if (!this.sources.size) this.set({ botAudible: false });
        return;
      case "working":
        this.set({ botBusy: frame.busy === true });
        return;
      case "first-audio":
        if (typeof frame.ms === "number") this.emit("firstAudio", frame.ms);
        return;
      case "transcript":
        if (typeof frame.text === "string" && (frame.who === "you" || frame.who === "bot")) {
          this.emit("transcript", { id: `${this.connection}:${String(frame.id ?? "")}`, who: frame.who, text: frame.text, ...(frame.interrupted ? { interrupted: true } : {}) });
        }
        return;
      case "error":
        if (typeof frame.message === "string") this.emit("note", frame.message, "voice");
        return;
      case "refused": {
        // said plainly, never another way of speaking: no realtime voice, no call
        const code = typeof frame.code === "string" ? frame.code : undefined;
        this.emit("note", realtimeRefusalText(typeof frame.error === "string" ? frame.error : realtimeDropText("server")), code);
        this.refused = true;
        this.set({ phase: "ended" });
        return;
      }
      case "ended":
        // the voice ended the call on its side: say why before hanging up
        if (frame.by === "upstream") {
          if (frame.reason === "network" || frame.reason === "server") {
            const previous = this.socket;
            this.socket = null;
            previous?.close();
            this.clear();
            this.emit("note", realtimeDropText(frame.reason), `dropped_${frame.reason}`);
            this.set({ phase: "ended", botBusy: false });
            return;
          }
          this.endedReason = frame.reason;
          const drop = realtimeDrop({ ended: frame.reason, ready: this.ready });
          this.emit("note", realtimeDropText(drop), `dropped_${drop}`);
          if (this.retrySurface) {
            const socket = this.socket;
            this.socket = null;
            socket?.close();
            this.clear();
            this.set({ phase: "ended", botBusy: false });
            return;
          }
        }
        this.emit("ended", String(frame.by ?? ""));
        this.hangUp();
        return;
      default:
        return;
    }
  }

  /** The voice's PCM16, played in order right after what is queued. */
  private play(bytes: ArrayBuffer): void {
    const context = this.context;
    if (!context || !this.output || this.closed) return;
    const samples = pcm16ToFloat(bytes);
    if (!samples.length) return;
    const buffer = context.createBuffer(1, samples.length, REALTIME_RATE);
    buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
    const node = context.createBufferSource();
    node.buffer = buffer;
    node.connect(this.output);
    const at = Math.max(this.nextTime, context.currentTime + (this.sources.size ? 0 : START_LEAD_S));
    node.start(at);
    this.nextTime = at + buffer.duration;
    this.sources.add(node);
    this.playbackLevel = Math.max(this.playbackLevel * 0.5, level(samples));
    node.onended = () => {
      if (!this.sources.delete(node)) return;
      if (!this.sources.size) {
        this.playbackLevel = 0;
        this.set({ botAudible: false });
      }
    };
    if (!this.state.botAudible) this.set({ botAudible: true });
  }

  /** Everything queued stops at once (a barge-in, the interrupt button). */
  private clear(): void {
    for (const node of this.sources) {
      try { node.stop(); } catch { /* not started */ }
    }
    this.sources.clear();
    this.nextTime = 0;
    this.playbackLevel = 0;
    this.set({ botAudible: false, phase: "hearing" });
  }

  sendText(text: string): boolean {
    if (!text.trim() || this.closed || !this.ready || this.socket?.readyState !== 1) return false;
    this.sendJson({ type: "text", text: text.trim() });
    return true;
  }

  interrupt(): void {
    this.clear();
    this.sendJson({ type: "interrupt" });
  }

  setMuted(muted: boolean): void {
    this.set({ muted });
  }

  hold(): void {
    this.held = true;
    this.clear();
    this.set({ phase: "held" });
  }

  resume(): void {
    this.held = false;
    this.state = { ...this.state, phase: "listening" };
    this.set({});
  }

  pushToTalk(down: boolean): void {
    this.pushing = down;
    if (down && this.state.botAudible) this.interrupt();
  }

  retry(): void {
    if (this.closed || this.refused) return;
    if (this.socket && this.socket.readyState <= 1) return;
    this.endedReason = undefined;
    this.refused = false;
    this.set({ phase: "connecting", botBusy: false, botAudible: false });
    this.connect();
  }

  hangUp(): void {
    if (this.closed) return;
    this.closed = true;
    this.sendJson({ type: "hangup" });
    try { this.socket?.close(1000); } catch { /* closed */ }
    this.release();
    this.state = { ...this.state, phase: "ended" };
    this.emit("state", this.state);
  }

  private release(): void {
    if (this.ping) clearInterval(this.ping);
    this.ping = null;
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    this.stream = null;
    for (const node of this.sources) {
      try { node.stop(); } catch { /* not started */ }
    }
    this.sources.clear();
    void this.context?.close().catch(() => {});
    this.context = null;
  }
}
