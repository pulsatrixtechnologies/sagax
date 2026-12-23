// Realtime audio transport for an ordinary conversation turn. The voice
// provider transcribes the microphone and speaks the bot's reply. The chat
// engine owns the answer, permission cards, and any tool use.
import { randomUUID } from "node:crypto";

import { callTurnFailedLine, voiceTimeoutQuietLine } from "../../shared/api-error-speech.ts";
import { isProviderVoiceId, XAI_DEFAULT_VOICE } from "../../shared/voice-providers.ts";
import { spokenConsent } from "../../shared/call-consent.ts";
import { speakable } from "../tts/speech-text.ts";
import { grokVoiceFailure } from "../tts/grok.ts";

/** A keypad code spoken aloud or repeated by the bot must not enter the phone transcript. */
export function maskPhoneDigits(text: string): string {
  return text.replace(/(?:\p{Nd}[\s.-]*){5,}\p{Nd}/gu, "[digits masked]");
}

/** xAI's Voice Agent API. Tests point SAGAX_XAI_REALTIME_URL at a loopback fake. */
export const XAI_REALTIME_URL = "wss://api.x.ai/v1/realtime";
/** PCM16 mono at this rate both ways (the page resamples once). */
export const REALTIME_SAMPLE_RATE = 24_000;
/** The longest a delegated turn is waited for before the voice says it
 * continues in the chat. */
export const WORK_TIMEOUT_MS = 10 * 60_000;
/** Server turn detection: the silence that ends a turn. 500 ms is the
 * reference apps' default; a stutter ("I'm, I'm") is one turn. */
export const TURN_SILENCE_MS = 500;
const MAX_OUTPUT_CHARS = 6_000;
const VOICE_CHANGE_TIMEOUT_MS = 5_000;

export function realtimeUrl(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.SAGAX_XAI_REALTIME_URL?.trim() ?? "";
  return /^ws:\/\/127\.0\.0\.1:\d{1,5}(\/[\w/.-]*)?$/.test(override) ? override : XAI_REALTIME_URL;
}

/** Why a call ended on the voice's side, in words the page maps to a
 * plain sentence (src/lib/voice-mode/realtime-call.ts realtimeDropText):
 * the key refused, the network, or the voice service's own failure. */
export type RealtimeDropReason = "key" | "network" | "server";

/** The upstream close code (and the last error the socket said) as a drop
 * reason. 1008 and the 4xxx auth codes are a refused key, 1011 to 1014 a
 * failure of the voice service; anything else (1006: no close frame) the
 * network. */
export function realtimeDropReason(code: number | undefined, lastError?: string): RealtimeDropReason {
  if (code === 1008 || code === 4001 || code === 4003 || code === 4401 || code === 4403) return "key";
  if (lastError && /rejected the key|does not serve this voice|api key|permission|credits/i.test(lastError)) return "key";
  if (code !== undefined && code >= 1011 && code <= 1014) return "server";
  if (code !== undefined && code >= 4500 && code < 4600) return "server";
  return "network";
}

/** Keep automatic model replies off. Only the chat engine supplies words. */
export function realtimeSessionUpdate(input: { voice?: string }) {
  const voice = input.voice && isProviderVoiceId("xai", input.voice) ? input.voice : undefined;
  return {
    type: "session.update",
    session: {
      ...(voice ? { voice } : {}),
      turn_detection: { type: "server_vad", silence_duration_ms: TURN_SILENCE_MS, prefix_padding_ms: 300, threshold: 0.5, create_response: false },
      audio: {
        input: { format: { type: "audio/pcm", rate: REALTIME_SAMPLE_RATE }, transcription: { model: "grok-transcribe" } },
        output: { format: { type: "audio/pcm", rate: REALTIME_SAMPLE_RATE } },
      },
    },
  };
}

export interface RealtimeSocket {
  readonly readyState: number;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: unknown) => void) | null;
  onerror: ((event: unknown) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

/** A permission card waiting on the person, as the voice asks it. */
export interface RealtimeCard {
  requestId: string;
  prompt: string;
  /** What the card asks to run, as the card names it (a phone line is shown it before a spoken yes counts). */
  call?: { tool?: string; mcpTool?: string; input?: string; summary?: string };
  /** The line of the person whose request opened the card (its message id), when known. */
  request?: string;
}

/** `request`: the line of the person the turn answered (its message id), when known. */
export type RealtimeWorkResult =
  | { kind: "answer"; text: string; request?: string }
  /** the turn waits on the person: `next` resolves once it goes on */
  | { kind: "card"; card: RealtimeCard; next: () => Promise<RealtimeWorkResult> }
  | { kind: "failed"; reason: string; request?: string }
  | { kind: "timeout"; request?: string };

/** How a spoken decision was taken; `notice` is said once, in the bot's voice. */
export interface RealtimeCardAnswer {
  ok: boolean;
  notice?: string;
}

export interface RealtimeBridgeDeps {
  /** Opens the upstream realtime session with the key (Authorization header). */
  openUpstream(): RealtimeSocket;
  /** To the page: JSON frames and PCM16 audio. */
  sendText(frame: Record<string, unknown>): void;
  sendBinary(pcm: Uint8Array): void;
  closePage(code?: number): void;
  /** Hands `request` to the bot as an ordinary turn on the call's thread and
   * resolves with its answer, a card it opened, or its failure. `signal`
   * ends the wait (the call hung up), never the bot's turn. */
  work(request: string, signal: AbortSignal): Promise<RealtimeWorkResult>;
  /** The person's decision on a card (allow once or deny). */
  respond(requestId: string, behavior: "allow" | "deny"): Promise<boolean | RealtimeCardAnswer>;
  /** A check of the line's own before a request reaches the bot (a phone
   * line asks its own before each one). `run` false keeps the request from
   * the bot; `say` is said in either case, word for word. Absent: every
   * request runs, as in the app. */
  check?(request: string, signal: AbortSignal): Promise<{ run: boolean; say?: string }>;
  /** The line's check before the person's spoken yes to a card lets its
   * operation run. `run` false leaves the card as it is, unanswered; `say`
   * is said in either case. Absent: the yes counts at once, as in the app. */
  checkCard?(card: RealtimeCard, signal: AbortSignal): Promise<{ run: boolean; say?: string }>;
  /** The call's id (Message.callId on the lines it sends the bot). */
  callId?: string;
  voice?: string;
  language?: string;
  /** Usage: seconds of audio in and out. */
  usage?(seconds: { input: number; output: number }): void;
  log(line: string): void;
  onEnd?(): void;
  now?(): number;
}

interface ResponseState {
  id: string;
  cancelled: boolean;
  audioBytes: number;
  firstAudioAt?: number;
}

const OPEN = 1;

/** One call: the upstream session, the page, and the rules between them. */
export class RealtimeCallBridge {
  readonly callId: string;
  private readonly deps: RealtimeBridgeDeps;
  private upstream: RealtimeSocket | null = null;
  private readonly responses = new Map<string, ResponseState>();
  private current: ResponseState | null = null;
  private readonly heard = new Set<string>();
  private readonly waits = new AbortController();
  private pendingTurns = 0;
  private utterance = 0;
  private card: Extract<RealtimeWorkResult, { kind: "card" }> | null = null;
  /** A card whose prompt has been queued but not heard yet. Consent stays off until its audio starts, and a barge-in drops it. */
  private unarmedCard: { result: Extract<RealtimeWorkResult, { kind: "card" }>; utterance: number } | null = null;
  private pendingSpeech: { text: string; utterance: number; notice?: true } | null = null;
  private endAfterSpeech = false;
  private endTimer: ReturnType<typeof setTimeout> | undefined;
  private speechStoppedAt: number | null = null;
  private closed = false;
  private waitingForReply = false;
  private queuedVoice: string | undefined;
  private voiceChange: { voice: string; eventId: string; timer: ReturnType<typeof setTimeout> } | undefined;
  private readyResolve!: (ok: boolean) => void;
  private readyOnce = false;
  private readonly startedAt: number;
  readonly ready: Promise<boolean> = new Promise((resolve) => { this.readyResolve = resolve; });
  lastError: string | undefined;
  readonly stats = { turns: 0, works: 0, cancelled: 0, dropped: 0, answers: 0, approvals: 0, firstAudioMs: [] as number[] };
  private inputBytes = 0;
  private outputBytes = 0;

  constructor(deps: RealtimeBridgeDeps) {
    this.deps = deps;
    this.callId = deps.callId ?? randomUUID();
    this.startedAt = this.now();
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  start(): void {
    let socket: RealtimeSocket;
    try {
      socket = this.deps.openUpstream();
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error);
      this.readyResolve(false);
      return;
    }
    this.upstream = socket;
    socket.onopen = () => {
      this.send(realtimeSessionUpdate({ voice: this.deps.voice }));
    };
    socket.onmessage = (event) => this.onUpstream(event.data);
    socket.onerror = (event) => {
      const said = (event as { message?: unknown } | null)?.message;
      this.lastError = typeof said === "string" && said ? said : this.lastError ?? "The realtime voice is not reachable.";
    };
    socket.onclose = (event) => {
      this.readyResolve(false);
      const code = (event as { code?: unknown } | null)?.code;
      if (!this.closed) this.end("upstream", realtimeDropReason(typeof code === "number" ? code : undefined, this.lastError));
    };
  }

  /** PCM16 from the page's microphone. */
  audio(pcm: Uint8Array): void {
    if (this.closed || !pcm.byteLength) return;
    this.inputBytes += pcm.byteLength;
    this.send({ type: "input_audio_buffer.append", audio: Buffer.from(pcm).toString("base64") });
  }

  /** A JSON frame from the page. */
  pageMessage(text: string): void {
    let message: { type?: unknown; voice?: unknown; text?: unknown } | null = null;
    try { message = JSON.parse(text) as { type?: unknown; voice?: unknown; text?: unknown }; } catch { return; }
    if (message?.type === "text" && typeof message.text === "string") {
      const words = message.text.trim();
      if (!words || this.closed || !this.readyOnce) return;
      this.cut("interrupt");
      this.stats.turns++;
      this.speechStoppedAt = this.now();
      this.deps.sendText({ type: "thinking" });
      this.acceptWords(randomUUID(), words);
    } else if (message?.type === "voice-change" && typeof message.voice === "string") {
      if (message.voice === "" || isProviderVoiceId("xai", message.voice)) {
        this.queuedVoice = message.voice;
        this.applyQueuedVoice();
      }
    } else if (message?.type === "interrupt") this.cut("interrupt");
    else if (message?.type === "ping") this.deps.sendText({ type: "pong" });
    else if (message?.type === "hangup") this.end("person");
  }

  private applyQueuedVoice(): void {
    if (this.closed || this.current || this.waitingForReply || this.voiceChange || this.queuedVoice === undefined) return;
    const voice = this.queuedVoice;
    this.queuedVoice = undefined;
    const eventId = randomUUID();
    const timer = setTimeout(() => this.finishVoiceChange(false), VOICE_CHANGE_TIMEOUT_MS);
    this.voiceChange = { voice, eventId, timer };
    this.send({ type: "session.update", event_id: eventId, session: { voice: voice || XAI_DEFAULT_VOICE } });
  }

  private finishVoiceChange(applied: boolean): void {
    const change = this.voiceChange;
    if (!change) return;
    clearTimeout(change.timer);
    this.voiceChange = undefined;
    this.deps.sendText({ type: "voice-changed", voice: change.voice, applied });
    this.applyQueuedVoice();
    this.speakPending();
  }

  /** The page went away, or the person hung up. */
  end(by: "person" | "bot" | "upstream" | "page" = "page", reason?: RealtimeDropReason): void {
    if (this.closed) return;
    this.closed = true;
    this.noteHandshakeTimeout(by);
    clearTimeout(this.voiceChange?.timer);
    clearTimeout(this.endTimer);
    this.waits.abort();
    this.deps.onEnd?.();
    try { this.upstream?.close(1000); } catch { /* already closed */ }
    this.deps.usage?.({ input: this.inputBytes / 2 / REALTIME_SAMPLE_RATE, output: this.outputBytes / 2 / REALTIME_SAMPLE_RATE });
    const first = this.stats.firstAudioMs;
    const median = first.length ? [...first].sort((a, b) => a - b)[Math.floor(first.length / 2)] : undefined;
    this.deps.log(`[voice-realtime] call ended by=${by}${reason ? ` reason=${reason}` : ""} turns=${this.stats.turns} works=${this.stats.works} cancelled=${this.stats.cancelled} dropped=${this.stats.dropped} answers=${this.stats.answers} approvals=${this.stats.approvals} firstAudioP50=${median ?? "?"}ms`);
    this.deps.sendText({ type: "ended", by, ...(reason ? { reason } : {}) });
    this.deps.closePage(1000);
  }

  /** A handshake that never became ready is logged, never spoken. A fast
   * refusal (quota, a bad key) is not a timeout. */
  private noteHandshakeTimeout(by: "person" | "bot" | "upstream" | "page"): void {
    if (by !== "upstream" || this.readyOnce) return;
    const waited = this.now() - this.startedAt;
    const timedOut = /timed?\s*out|\btimeout\b/i.test(this.lastError ?? "");
    if (waited < 4_000 && !timedOut) return;
    this.deps.log(voiceTimeoutQuietLine("realtime-handshake", waited));
  }

  private send(event: Record<string, unknown>): void {
    if (!this.upstream || this.upstream.readyState !== OPEN) return;
    try { this.upstream.send(JSON.stringify(event)); } catch { /* the close handler ends the call */ }
  }

  /** Barge-in or the interrupt button: the response being said stops, its
   * audio is dropped, and none of it is played later. */
  private cut(reason: "speech" | "interrupt"): void {
    const speaking = this.current;
    this.utterance++;
    this.pendingSpeech = null;
    this.unarmedCard = null;
    this.waitingForReply = false;
    this.deps.sendText({ type: "clear", reason });
    if (!speaking || speaking.cancelled) return;
    speaking.cancelled = true;
    this.stats.cancelled++;
    this.current = null;
    // server VAD already cancels on speech; an explicit cancel covers the button
    if (reason === "interrupt") this.send({ type: "response.cancel" });
  }

  private onUpstream(data: unknown): void {
    if (this.closed) return;
    let event: Record<string, any>;
    try {
      event = JSON.parse(typeof data === "string" ? data : Buffer.from(data as ArrayBuffer).toString("utf8")) as Record<string, any>;
    } catch {
      return;
    }
    const type = String(event.type ?? "");
    switch (type) {
      case "session.updated":
        if (this.voiceChange && typeof event.session?.voice === "string") {
          const voice = this.voiceChange.voice || XAI_DEFAULT_VOICE;
          if (event.session.voice.toLowerCase() === voice.toLowerCase()) this.finishVoiceChange(true);
        }
        this.readyOnce = true;
        this.readyResolve(true);
        return;
      case "input_audio_buffer.speech_started":
        this.waitingForReply = false;
        this.speechStoppedAt = null;
        this.deps.sendText({ type: "hearing" });
        this.cut("speech");
        this.applyQueuedVoice();
        return;
      case "input_audio_buffer.speech_stopped":
        this.speechStoppedAt = this.now();
        this.stats.turns++;
        this.deps.sendText({ type: "thinking" });
        return;
      case "conversation.item.input_audio_transcription.completed": {
        const text = String(event.transcript ?? "").trim();
        if (!text) return;
        const id = String(event.item_id ?? randomUUID());
        this.acceptWords(id, text);
        return;
      }
      case "response.created": {
        const id = String(event.response?.id ?? event.response_id ?? "");
        if (!id || !this.waitingForReply) return;
        const state: ResponseState = { id, cancelled: false, audioBytes: 0 };
        this.waitingForReply = false;
        this.responses.set(id, state);
        this.current = state;
        if (this.responses.size > 200) this.responses.delete(this.responses.keys().next().value!);
        return;
      }
      case "response.output_audio.delta":
      case "response.audio.delta": {
        const id = String(event.response_id ?? "");
        const state = this.responses.get(id) ?? (id ? null : this.current);
        // a cut answer never plays, even when its audio is still arriving
        if (!state || state.cancelled) {
          this.stats.dropped++;
          return;
        }
        const pcm = Buffer.from(String(event.delta ?? ""), "base64");
        if (!pcm.byteLength) return;
        if (state.firstAudioAt === undefined) {
          state.firstAudioAt = this.now();
          this.armSpokenCard();
          if (this.speechStoppedAt !== null) {
            const waited = state.firstAudioAt - this.speechStoppedAt;
            this.stats.firstAudioMs.push(waited);
            this.deps.sendText({ type: "first-audio", ms: waited, responseId: id });
            this.speechStoppedAt = null;
          }
          this.deps.sendText({ type: "speaking", responseId: id });
        }
        state.audioBytes += pcm.byteLength;
        this.outputBytes += pcm.byteLength;
        this.deps.sendBinary(pcm);
        return;
      }
      case "response.output_audio_transcript.done":
      case "response.audio_transcript.done": {
        const id = String(event.response_id ?? "");
        const state = this.responses.get(id);
        const text = String(event.transcript ?? "").trim();
        if (!state || !text) return;
        this.deps.sendText({ type: "transcript", who: "bot", id: id || randomUUID(), text: this.deps.check ? maskPhoneDigits(text) : text, final: true, ...(state?.cancelled ? { interrupted: true } : {}) });
        return;
      }
      case "response.done": {
        const id = String(event.response?.id ?? event.response_id ?? "");
        const state = this.responses.get(id);
        if (!state) return;
        const status = String(event.response?.status ?? "");
        if (state && (status === "cancelled" || status === "incomplete") && state.audioBytes > 0) state.cancelled = true;
        if (this.current?.id === id) this.current = null;
        this.deps.sendText({ type: "done", responseId: id });
        if (this.endAfterSpeech && !state.cancelled) {
          const playback = state.audioBytes / (2 * REALTIME_SAMPLE_RATE) * 1_000;
          const elapsed = this.now() - (state.firstAudioAt ?? this.now());
          this.endTimer = setTimeout(() => this.end("bot"), Math.max(0, playback - elapsed) + 100);
          this.endTimer.unref?.();
          return;
        }
        this.applyQueuedVoice();
        this.speakPending();
        return;
      }
      case "error": {
        if (this.voiceChange && event.error?.event_id === this.voiceChange.eventId) {
          this.finishVoiceChange(false);
          return;
        }
        const message = String(event.error?.message ?? "the realtime voice failed");
        const failure = grokVoiceFailure(message);
        this.lastError = message;
        // the kind is logged, so an unknown voice and dry credits never read
        // as one another in the journal (#5179)
        this.deps.log(`[voice-realtime] upstream error: ${String(event.error?.code ?? event.error?.type ?? failure).slice(0, 60)} (${failure})`);
        // a cancel with nothing to cancel is not a failure
        if (/cancel/i.test(message)) return;
        // a voice the provider does not know names what to do (pick another
        // voice); everything else stays a problem to keep talking through
        this.deps.sendText({ type: "error", message: failure === "voice" ? message : "The voice had a problem. Keep talking, or hang up and call again." });
        return;
      }
      default:
        return;
    }
  }

  /** Says a text no turn asked for, verbatim (a phone call's greeting). It
   * stops like any reply when the person speaks. */
  say(text: string): void {
    if (this.closed || !this.readyOnce || !text.trim()) return;
    this.pendingSpeech = { text: text.slice(0, MAX_OUTPUT_CHARS), utterance: this.utterance };
    this.speakPending();
  }

  /** Called when end_call settles in the chat engine. Let its goodbye play. */
  finishByBot(): void {
    this.endAfterSpeech = true;
    if (!this.pendingTurns && !this.waitingForReply && !this.current) this.end("bot");
  }

  private acceptWords(id: string, text: string): void {
    if (this.heard.has(id)) return;
    if (this.deps.check) text = maskPhoneDigits(text);
    this.heard.add(id);
    if (this.heard.size > 2_000) this.heard.delete(this.heard.values().next().value!);
    this.deps.sendText({ type: "transcript", who: "you", id, text, final: true });
    void this.runTurn(text, this.utterance);
  }

  private async runTurn(text: string, utterance: number): Promise<void> {
    this.pendingTurns++;
    this.deps.sendText({ type: "working", busy: true });
    try {
      const heardCard = this.card;
      // A card's answer is the person's word on a request that already
      // passed the line's check; a new request passes it first.
      // Without a check nothing is waited on: the turn starts at once.
      if (!heardCard && this.deps.check) {
        const checked = await this.deps.check(text, this.waits.signal);
        if (this.closed) return;
        if (checked.say && utterance === this.utterance) this.say(checked.say);
        if (!checked.run) return;
      }
      // The yes to a card is about to let an operation run: the line's
      // check comes before it counts. Kept, the card waits as it was.
      if (heardCard && this.deps.checkCard && spokenConsent(text, "voice") === "allow") {
        const checked = await this.deps.checkCard(heardCard.card, this.waits.signal);
        if (this.closed) return;
        if (checked.say && utterance === this.utterance) this.say(checked.say);
        if (!checked.run) return;
      }
      const result = heardCard ? await this.answerPermission(text) : await this.startTurn(text);
      if (this.closed) return;
      // The person moved on before this result: a card they never heard cannot be allowed later.
      if (utterance !== this.utterance) return;
      if (result.kind === "card" && result !== heardCard) this.unarmedCard = { result, utterance };
      this.queueSpeech(result, utterance);
    } catch {
      if (!this.closed && utterance === this.utterance) {
        this.queueSpeech({ kind: "failed", reason: "error" }, utterance);
      }
    } finally {
      if (--this.pendingTurns === 0 && !this.closed) {
        this.deps.sendText({ type: "working", busy: false });
        if (this.endAfterSpeech && !this.pendingSpeech && !this.waitingForReply && !this.current && !this.endTimer) this.end("bot");
      }
    }
  }

  private startTurn(text: string): Promise<RealtimeWorkResult> {
    this.stats.works++;
    return this.deps.work(text, this.waits.signal);
  }

  /** Spoken consent arms only once this prompt's audio has started, and only if that utterance is still current. */
  private armSpokenCard(): void {
    const pending = this.unarmedCard;
    if (!pending || pending.utterance !== this.utterance) {
      this.unarmedCard = null;
      return;
    }
    this.card = pending.result;
    this.unarmedCard = null;
  }

  private async answerPermission(text: string): Promise<RealtimeWorkResult> {
    const card = this.card!;
    const decision = spokenConsent(text, "voice");
    if (!decision) return card;
    this.card = null;
    this.stats.approvals++;
    // Start listening before accepting, since the engine can settle immediately.
    const continuation = decision === "allow" ? card.next() : null;
    const answered = await this.deps.respond(card.card.requestId, decision);
    const { ok, notice } = typeof answered === "boolean" ? { ok: answered, notice: undefined } : answered;
    if (ok && notice) {
      this.say(notice);
      if (this.pendingSpeech) this.pendingSpeech.notice = true;
    }
    if (!ok) return { kind: "failed", reason: "permission" };
    return continuation ? await continuation : { kind: "answer", text: this.deps.language === "fr" ? "C’est annulé." : "Cancelled." };
  }

  private queueSpeech(result: RealtimeWorkResult, utterance: number): void {
    const french = this.deps.language === "fr";
    let text: string;
    switch (result.kind) {
      case "answer":
        this.stats.answers++;
        text = speakable(result.text.split(/^---\s*$/m, 1)[0]!);
        break;
      case "card":
        text = result.card.prompt;
        break;
      case "timeout":
        text = french ? "Ça continue dans la conversation." : "This will continue in the chat.";
        break;
      case "failed":
        text = callTurnFailedLine(this.deps.language);
        break;
    }
    if (!text) return;
    // a notice still waiting to be said goes first, never lost under the answer
    if (this.pendingSpeech?.notice) text = `${this.pendingSpeech.text} ${text}`;
    this.pendingSpeech = { text: text.slice(0, MAX_OUTPUT_CHARS), utterance };
    this.speakPending();
  }

  private speakPending(): void {
    if (this.closed || this.current || this.waitingForReply || this.voiceChange) return;
    const pending = this.pendingSpeech;
    this.pendingSpeech = null;
    if (!pending || pending.utterance !== this.utterance) return;
    this.waitingForReply = true;
    // The realtime API synthesizes this text verbatim. It does not run a
    // second model over the answer or receive the bot's private context.
    this.send({ type: "conversation.item.create", item: {
      type: "force_message",
      role: "assistant",
      interruptible: true,
      content: [{ type: "output_text", text: pending.text }],
    } });
  }
}
