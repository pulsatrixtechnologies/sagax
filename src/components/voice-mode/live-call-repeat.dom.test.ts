// @vitest-environment happy-dom
// The call that repeated itself (2026-12-07, M-20261207-025), replayed on the
// page's own pieces: the two hooks LiveCall.tsx wires (useLiveCallEngineSession
// and useLiveCallEngineTurns), the real VoiceCall, its speech fence and its
// spoken queue. Only the devices are fakes (microphone frames, a player the
// test starts and stops, a recorder that hands back scripted words) and the
// server is a short script that honours the page's sends and interrupts.
// What the test counts is what the voice service counted: every text handed
// to the voice (one POST /voice/stream each).
//
// The replayed minute: the person asks A and keeps talking while the bot
// thinks (B, 8 s). The answer to A is written and its turn ends while B is
// still being said; its voice starts 0.2 s before B ends. B is sent, and the
// voice of A is still playing when the next answer comes.
import { act, createElement, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { VoiceCall, VoiceCallOptions } from "@/lib/voice-mode/call";
import type { CallState } from "@/lib/voice-mode/call-machine";
import { callTimers } from "@/lib/voice-mode/call-alive";
import { CALL_SETTINGS_KEY, DEFAULT_CALL_SETTINGS } from "@/lib/voice-mode/call-settings";
import { endCall, startCall } from "@/lib/call";
import { CallFailure } from "@/lib/voice-mode/failure";
import type { PcmPlayer, Sentence } from "@/lib/voice-mode/player";
import { CallProgress } from "@/lib/voice-mode/progress";
import { createSpeechFence, type SpeechFence } from "@/lib/voice-mode/speech-fence";
import { LiveTranscriber } from "@/lib/voice-mode/stt-stream";
import { VAD_FRAME, type VoiceProbability } from "@/lib/voice-mode/vad";
import type { VoiceOpenerOwner } from "@/lib/voice-mode/voice-opener";
import type { SpeakItem } from "@/lib/voice-mode/voice-speak-queue";
import type { Bot, Message } from "@/state/store";
import { useLiveCallEngineSession } from "./useLiveCallEngineSession";
import { useLiveCallEngineTurns } from "./useLiveCallEngineTurns";

const devices = vi.hoisted(() => ({ current: null as Partial<VoiceCallOptions> | null }));

// the call the session hook builds gets the test's devices
vi.mock("@/lib/voice-mode/call", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/voice-mode/call")>();
  class ReplayCall extends real.VoiceCall {
    constructor(options: VoiceCallOptions) {
      super({ ...options, ...devices.current });
    }
  }
  return { ...real, VoiceCall: ReplayCall };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** A player the test drives: a queued sentence is silent until `play`,
 * and everything queued is heard at `finish`. */
class ReplayPlayer {
  events: PcmPlayer["events"] = {};
  queue: Sentence[] = [];
  playing = false;
  speed = 1;
  duckLevel: number | null = null;
  open() { return {} as AudioContext; }
  get output() { return null; }
  get busy() { return this.playing || this.queue.length > 0; }
  level() { return 0; }
  enqueue(sentence: Sentence) { this.queue.push(sentence); }
  /** the first queued sentence is heard */
  play() {
    const first = this.queue[0];
    if (!first || this.playing) return;
    this.playing = true;
    this.events.onSentenceStart?.(first.text);
  }
  /** everything queued has been heard */
  finish() {
    this.heard.push(...this.queue.map((sentence) => sentence.text));
    this.playing = false;
    this.queue = [];
    this.events.onIdle?.();
  }
  /** what the person heard, in order */
  heard: string[] = [];
  duck(level = 0.12) { this.duckLevel = level; }
  unduck() { this.duckLevel = null; }
  async cancel() {
    for (const sentence of this.queue) sentence.abort();
    const was = this.busy;
    this.queue = [];
    this.playing = false;
    if (was) this.events.onIdle?.();
  }
  tone() {}
  async close() {}
  extend() {}
  resetLedger() {}
  playback() { return { heard: "", unheard: this.queue.map((sentence) => sentence.text).join(" ") }; }
}

/** A listen socket that never opens: each phrase is uploaded whole, as on the call. */
class ClosedSocket {
  readyState = 0;
  binaryType = "blob";
  private listeners: Record<string, Array<(event: unknown) => void>> = {};
  constructor() { setTimeout(() => this.fire("error", {}), 1); }
  addEventListener(type: string, cb: (event: unknown) => void) { (this.listeners[type] ??= []).push(cb); }
  fire(type: string, event: unknown) { for (const cb of this.listeners[type] ?? []) cb(event); }
  send() {}
  close() { this.readyState = 3; }
}

const scriptedVad: VoiceProbability = { probability: async (frame) => Math.round(frame[0]! * 1e4) / 10, reset() {} };

function frame(probability: number, level: number): Float32Array {
  const out = new Float32Array(VAD_FRAME).fill(level);
  out[0] = probability / 1000;
  return out;
}

const ROUTE = { kind: "local" as const, tts: "computer" as never, stt: "computer" as never, canFallback: false, duplex: false };

type Action = { type: string; text?: string; sendId?: string; voiceCall?: { utteranceId?: string; continues?: boolean; interrupted?: boolean }; expectedUtteranceId?: string; onSent?: () => void };

interface HarnessProps { bot: Bot; messages: Message[]; live: string | undefined; dispatch: (action: Action) => void; onCall: (call: VoiceCall | null) => void }

/** LiveCall.tsx's wiring of the two hooks, without its drawing. */
function Harness({ bot, messages, live, dispatch, onCall }: HarnessProps) {
  const [call, setCall] = useState<VoiceCall | null>(null);
  const [state, setState] = useState<CallState | null>(null);
  const [, setHeard] = useState("");
  const [, setCaption] = useState("");
  const [, setNote] = useState<string | null>(null);
  const [, setNoteRetry] = useState(false);
  const [, setNotice] = useState<string | null>(null);
  const [, setRefusal] = useState<unknown>(null);
  const [, setMetrics] = useState({});
  const [, setInterrupted] = useState<Set<string>>(() => new Set());
  const [, setUnheard] = useState<Map<string, string>>(() => new Map());
  const noteClearsOnVoice = useRef(false);
  const threadRef = useRef(bot.threadId);
  threadRef.current = bot.threadId;
  const botRef = useRef(bot);
  botRef.current = bot;
  const callIdRef = useRef("call-replay-0001");
  const spokenIds = useRef<Set<string>>(new Set());
  const failure = useRef<CallFailure | null>(new CallFailure([]));
  const fence = useRef<SpeechFence>(createSpeechFence());
  const openerOwner = useRef<VoiceOpenerOwner | null>(null);
  const progress = useRef(new CallProgress());
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const pendingSpeak = useRef<Array<SpeakItem & { text: string; kind: "say" | "done" }>>([]);
  const restSaidFor = useRef<string | null | undefined>(null);
  const timers = useRef(callTimers());
  const callLineLocale = useRef<string | undefined>(undefined);
  const askedApproval = useRef(null);
  const askedQuestion = useRef(null);
  const lastCut = useRef<{ unheard: string } | null>(null);
  const streamingRef = useRef<string | undefined>(live);
  streamingRef.current = live;
  onCall(call);
  useLiveCallEngineSession({
    bot, route: ROUTE, onLocalUnavailable() {}, dispatch: dispatch as never, call, setCall, setState, setHeard, setCaption,
    setNote, setNoteRetry, setNotice, setRefusal: setRefusal as never, setMetrics, noteClearsOnVoice, threadRef, botRef,
    callId: "call-replay-0001", callIdRef, fence, openerOwner, progress, streamingRef, askedApproval, askedQuestion,
    lastCut, pendingSpeak, timers, messages,
  });
  useLiveCallEngineTurns({
    // The replay must use the session's call id to reject cards from older calls.
    callId: callIdRef.current,
    bot, call, state, messages, approval: undefined, question: undefined, live, fence, openerOwner, progress, askedApproval,
    askedQuestion, spokenIds, lastCut, pendingSpeak, failure, messagesRef, botRef, restSaidFor, callLineLocale, setInterrupted, setUnheard,
  });
  return null;
}

/** The replayed call: the page, its devices, and the server's script. */
class ReplayedCall {
  clock = 0;
  player = new ReplayPlayer();
  /** every text handed to the voice, in order */
  spoken: string[] = [];
  sends: Array<{ text: string; utteranceId?: string; continues?: boolean; interrupted?: boolean }> = [];
  interrupts: Array<string | undefined> = [];
  messages: Message[] = [];
  live: string | undefined = undefined;
  bot = { id: "b-1", threadId: "t-1", name: "Nimbus", title: "", description: "", busy: false } as Bot;
  call: VoiceCall | null = null;
  private root: Root | null = null;
  private words: string[];
  private ids = 0;

  constructor(words: string[]) {
    this.words = [...words];
    devices.current = {
      player: this.player as unknown as PcmPlayer,
      transcriber: new LiveTranscriber({
        botId: "b-1",
        language: () => "en",
        threadId: () => "t-1",
        socket: () => new ClosedSocket() as unknown as WebSocket,
        transcribe: async () => this.words.shift() ?? "",
        finalTimeoutMs: 200,
      }),
      models: async () => ({ vad: scriptedVad, embedder: null }),
      speech: async (_botId: string, text: string) => {
        this.spoken.push(text);
        return { body: new ReadableStream<Uint8Array>({ start(controller) { controller.close(); } }), sampleRate: 24_000 };
      },
      speechSocket: null,
      voiceprint: null,
      mediaDevices: null,
      deviceId: () => undefined,
      newId: () => `utt-replay-${(this.ids += 1).toString().padStart(4, "0")}`,
      now: () => this.clock,
      getUserMedia: async () => ({ getAudioTracks: () => [{ enabled: true, stop() {} }], getTracks: () => [{ enabled: true, stop() {} }] }) as unknown as MediaStream,
      createCaptureContext: () => ({
        sampleRate: 16_000,
        state: "running",
        createMediaStreamSource: () => ({ connect() {}, disconnect() {} }),
        createAnalyser: () => ({ fftSize: 0, disconnect() {} }),
        createScriptProcessor: () => ({ connect() {}, disconnect() {}, onaudioprocess: null }),
        destination: {},
        close: async () => {},
        resume: async () => {},
      }) as unknown as AudioContext,
    };
  }

  private dispatch = (action: Action) => {
    if (action.type === "send") {
      this.sends.push({ text: action.text!, utteranceId: action.voiceCall?.utteranceId, ...(action.voiceCall?.continues ? { continues: true } : {}), ...(action.voiceCall?.interrupted ? { interrupted: true } : {}) });
      this.messages = [...this.messages, { id: `user-${this.sends.length}`, role: "user", kind: "text", text: action.text!, at: this.clock, sendId: action.sendId, voiceCall: action.voiceCall } as Message];
      action.onSent?.();
    }
    if (action.type === "interrupt") this.interrupts.push(action.expectedUtteranceId);
  };

  render() {
    this.root!.render(createElement(Harness, { bot: { ...this.bot }, messages: this.messages, live: this.live, dispatch: this.dispatch, onCall: (call) => { this.call = call; } }));
  }

  async start() {
    startCall(this.bot.id);
    this.root = createRoot(document.createElement("div"));
    await act(async () => this.render());
    for (let i = 0; i < 50 && this.call?.current.phase !== "listening"; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
    expect(this.call?.current.phase).toBe("listening");
  }

  /** `count` microphone frames of 32 ms */
  async frames(probability: number, level: number, count: number) {
    await act(async () => {
      for (let i = 0; i < count; i++) {
        this.clock += 32;
        this.call!.frame(frame(probability, level));
        await this.call!.settled();
      }
    });
  }

  async talk(ms: number) { await this.frames(0.95, 0.05, Math.round(ms / 32)); }
  async quiet(ms: number) { await this.frames(0.02, 0.001, Math.round(ms / 32)); }
  /** the recorder's round trip */
  async settle() { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); }); }

  /** the phrase just ended: wait for its words to be sent (or for nothing to be) */
  async sent(count: number) {
    for (let i = 0; i < 20 && this.sends.length < count; i++) await this.settle();
    expect(this.sends).toHaveLength(count);
  }

  /** the server's side of a turn */
  async server(change: { busy?: boolean; live?: string | undefined; reply?: { id: string; text: string; answers: string } }) {
    if (change.busy !== undefined) this.bot.busy = change.busy;
    if ("live" in change) this.live = change.live;
    if (change.reply) {
      this.messages = [...this.messages, { id: change.reply.id, role: "bot", kind: "text", text: change.reply.text, at: this.clock, requestMessageId: change.reply.answers } as Message];
      this.live = undefined;
    }
    await act(async () => this.render());
  }

  /** the player: the first queued sentence is heard, or everything queued was heard */
  async voice(step: "starts" | "ends") {
    await act(async () => {
      if (step === "starts") this.player.play();
      else this.player.finish();
    });
  }

  /** the voice plays what it has, and what comes after it, to the end */
  async voiceToTheEnd() {
    for (let i = 0; i < 10 && this.player.busy; i++) {
      await this.voice("starts");
      await this.voice("ends");
      await this.settle();
    }
  }

  stoppedBeforeItRan(utteranceId: string | undefined): boolean {
    return utteranceId !== undefined && this.interrupts.includes(utteranceId);
  }

  async end() {
    await act(async () => this.root?.unmount());
    endCall(this.bot.id);
  }
}

const ANSWER = "The Contoso migration is on track and the last batch of mailboxes moves on Thursday night as planned.";
const ASK = "Anything else you want to go over?";

/** How many times each text was handed to the voice. */
function counts(spoken: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const text of spoken) out[text] = (out[text] ?? 0) + 1;
  return out;
}

beforeEach(() => {
  localStorage.setItem(CALL_SETTINGS_KEY, JSON.stringify({
    ...DEFAULT_CALL_SETTINGS, streamingVoice: false, fullDuplex: false, fasterEndOfTurn: false, thinkingCue: false, captions: false, earcons: false, onlyMyVoice: false, pause: "normal",
  }));
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
});

afterEach(() => {
  devices.current = null;
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("the call of 11:58 replayed (M-20261207-025)", () => {
  it("words said while the bot thinks, with its answer's end arriving after the next send: every text is said once", async () => {
    expect(ANSWER.length).toBe(101);
    expect(ASK.length).toBe(34);
    const call = new ReplayedCall(["How is the Contoso migration going?", "and is the last batch still planned for this week"]);
    await call.start();
    // 11:58:12.8: A, then the 416 ms pause that ends a turn
    await call.talk(1_100);
    await call.quiet(544);
    await call.sent(1);
    expect(call.sends.map((send) => send.text)).toEqual(["How is the Contoso migration going?"]);
    const a = call.sends[0]!;
    // 11:58:14.3: the person goes on at once (B, 8.3 s), while the bot thinks
    await call.talk(2_100);
    // 11:58:16.4: the server starts A's turn, unless the page stopped it first
    const aRuns = !call.stoppedBeforeItRan(a.utteranceId);
    if (aRuns) await call.server({ busy: true });
    await call.talk(3_500);
    // 11:58:19.9: A's answer is written, then its turn ends (B still being said)
    if (aRuns) await call.server({ live: `${ANSWER} ${ASK}` });
    await call.talk(800);
    if (aRuns) await call.server({ busy: false, reply: { id: "bot-a", text: `${ANSWER} ${ASK}`, answers: "user-1" } });
    await call.talk(1_700);
    // 11:58:22.6: A's voice starts 0.2 s before B ends
    if (call.player.queue.length) await call.voice("starts");
    await call.talk(200);
    // (over the bot's voice the steady silence runs a little longer)
    await call.quiet(800);
    await call.sent(2);
    const b = call.sends[1]!;
    // 11:58:25.8: B's turn: the bot answers the whole question again
    await call.server({ busy: true });
    await call.server({ live: `${ANSWER} ${ASK}` });
    await call.server({ busy: false, reply: { id: "bot-b", text: `${ANSWER} ${ASK}`, answers: "user-2" } });
    // 11:58:31.1: A's voice (if any) ends; whatever is queued then plays to its end
    await call.voiceToTheEnd();
    // one answer to the two phrases, each of its sentences said once
    expect(counts(call.spoken)).toEqual({ [ANSWER]: 1, [ASK]: 1 });
    // B completes A: one turn for both phrases, and A's own turn was stopped
    expect(b).toMatchObject({ text: "How is the Contoso migration going? and is the last batch still planned for this week", continues: true });
    expect(call.interrupts).toContain(a.utteranceId);
    expect(call.player.heard).toEqual([ANSWER, ASK]);
    await call.end();
  });
});

const FIRST = "The migration is on track. The last batch moves on Thursday night.";
const WHOLE = "Thursday night is still the plan for the last batch. Nothing has slipped so far.";

describe("D-20261207-030: words said before the first sound of the answer complete the line", () => {
  it("3 s into the thinking (past the old 1.5 s pause): one turn, one answer to the whole line, nothing said twice", async () => {
    const call = new ReplayedCall(["How is the migration going?", "and is the last batch still on for Thursday"]);
    await call.start();
    await call.talk(1_100);
    await call.quiet(544);
    await call.sent(1);
    const a = call.sends[0]!;
    await call.server({ busy: true });
    await call.quiet(3_000);
    // the person goes on, nothing of the answer heard yet
    await call.talk(1_500);
    // the page stopped A's turn (the server drops a stopped turn's answer); else it answers while B is said
    if (call.stoppedBeforeItRan(a.utteranceId)) await call.server({ busy: false });
    else {
      await call.server({ live: FIRST });
      await call.server({ busy: false, reply: { id: "bot-a", text: FIRST, answers: "user-1" } });
    }
    await call.talk(1_000);
    await call.quiet(544);
    await call.sent(2);
    await call.server({ busy: true });
    await call.server({ live: WHOLE });
    await call.server({ busy: false, reply: { id: "bot-b", text: WHOLE, answers: "user-2" } });
    await call.voiceToTheEnd();
    expect(counts(call.spoken)).toEqual({ "Thursday night is still the plan for the last batch.": 1, "Nothing has slipped so far.": 1 });
    expect(call.sends[1]).toMatchObject({ text: "How is the migration going? and is the last batch still on for Thursday", continues: true });
    expect(call.interrupts).toEqual([a.utteranceId]);
    expect(call.player.heard).toEqual(["Thursday night is still the plan for the last batch.", "Nothing has slipped so far."]);
    await call.end();
  });

  it("the answer written and its voice on the way, not heard yet: still the same line; its turn is over, so nothing is stopped", async () => {
    const call = new ReplayedCall(["How is the migration going?", "and the last batch"]);
    await call.start();
    await call.talk(1_100);
    await call.quiet(544);
    await call.sent(1);
    await call.server({ busy: true });
    await call.server({ live: FIRST });
    await call.server({ busy: false, reply: { id: "bot-a", text: FIRST, answers: "user-1" } });
    // its first sentence went to the voice (the rest waits for it), not audible yet
    expect(call.spoken).toEqual(["The migration is on track."]);
    expect(call.call!.current.botAudible).toBe(false);
    await call.quiet(2_000);
    await call.talk(1_000);
    await call.quiet(544);
    await call.sent(2);
    expect(call.sends[1]).toMatchObject({ text: "How is the migration going? and the last batch", continues: true });
    // nothing ran any more: no stop sent to the server
    expect(call.interrupts).toEqual([]);
    await call.server({ busy: true });
    await call.server({ live: WHOLE });
    await call.server({ busy: false, reply: { id: "bot-b", text: WHOLE, answers: "user-2" } });
    await call.voiceToTheEnd();
    // the first answer was dropped unheard; only the answer to the whole line is heard
    expect(call.player.heard).toEqual(["Thursday night is still the plan for the last batch.", "Nothing has slipped so far."]);
    expect(Object.values(counts(call.spoken)).every((n) => n === 1)).toBe(true);
    await call.end();
  });

  it("from the answer's first sound on, words over it are a barge-in as before: a new line, and the cut answer never comes back", async () => {
    const call = new ReplayedCall(["How is the migration going?", "wait, what about the last batch"]);
    await call.start();
    await call.talk(1_100);
    await call.quiet(544);
    await call.sent(1);
    await call.server({ busy: true });
    await call.server({ live: FIRST });
    await call.server({ busy: false, reply: { id: "bot-a", text: FIRST, answers: "user-1" } });
    // the first sound of the answer
    await call.voice("starts");
    expect(call.call!.current.botAudible).toBe(true);
    // the person talks over it: it is cut
    await call.talk(1_200);
    await call.quiet(800);
    await call.sent(2);
    expect(call.sends[1]).toMatchObject({ text: "wait, what about the last batch", interrupted: true });
    expect(call.sends[1]!.continues).toBeUndefined();
    await call.server({ busy: true });
    await call.server({ live: WHOLE });
    await call.server({ busy: false, reply: { id: "bot-b", text: WHOLE, answers: "user-2" } });
    await call.voiceToTheEnd();
    // the cut answer is not said again from the top, nor its rest (its end
    // was waiting its turn behind its voice)
    expect(counts(call.spoken)).toEqual({
      "The migration is on track.": 1,
      "Thursday night is still the plan for the last batch.": 1,
      "Nothing has slipped so far.": 1,
    });
    expect(call.player.heard).toEqual(["Thursday night is still the plan for the last batch.", "Nothing has slipped so far."]);
    await call.end();
  });

  it("a noise while the bot thinks is no turn: the line is asked again alone and answered once", async () => {
    const call = new ReplayedCall(["How is the migration going?", "euh"]);
    await call.start();
    await call.talk(1_100);
    await call.quiet(544);
    await call.sent(1);
    const a = call.sends[0]!;
    await call.server({ busy: true });
    await call.quiet(2_000);
    await call.talk(600);
    expect(call.interrupts).toEqual([a.utteranceId]);
    await call.server({ busy: false });
    await call.quiet(544);
    await call.sent(2);
    expect(call.sends[1]).toMatchObject({ text: "How is the migration going?", continues: true });
    await call.server({ busy: true });
    await call.server({ live: FIRST });
    await call.server({ busy: false, reply: { id: "bot-b", text: FIRST, answers: "user-2" } });
    await call.voiceToTheEnd();
    expect(call.player.heard).toEqual(["The migration is on track.", "The last batch moves on Thursday night."]);
    await call.end();
  });
});

describe("a text is said once, and again only when the person asks (M-20261207-025)", () => {
  it("after the answer was heard, \"say that again\" is a new line: the same words are said again", async () => {
    const call = new ReplayedCall(["How is the migration going?", "sorry, say that again"]);
    await call.start();
    await call.talk(1_100);
    await call.quiet(544);
    await call.sent(1);
    await call.server({ busy: true });
    await call.server({ live: FIRST });
    await call.server({ busy: false, reply: { id: "bot-a", text: FIRST, answers: "user-1" } });
    await call.voiceToTheEnd();
    await call.quiet(1_000);
    await call.talk(1_000);
    await call.quiet(544);
    await call.sent(2);
    expect(call.sends[1]!.continues).toBeUndefined();
    await call.server({ busy: true });
    await call.server({ live: FIRST });
    await call.server({ busy: false, reply: { id: "bot-b", text: FIRST, answers: "user-2" } });
    await call.voiceToTheEnd();
    expect(call.player.heard).toEqual(["The migration is on track.", "The last batch moves on Thursday night.", "The migration is on track.", "The last batch moves on Thursday night."]);
    await call.end();
  });
});

it("hands each product to the local voice once when the same card renders again", async () => {
  const call = new ReplayedCall(["Find the two Nimbus lamps"]);
  await call.start();
  try {
    await call.talk(1_100);
    await call.quiet(544);
    await call.sent(1);
    call.messages = [...call.messages, {
      id: "products", role: "bot", kind: "widget", text: "RAW WIDGET", at: call.clock, requestMessageId: "user-1",
      widget: { v: 1, root: { type: "Card", id: "root", children: [
        { id: "a", type: "Product", title: "Nimbus lamp", price: "25.00", currency: "CAD", inStock: true },
        { id: "b", type: "Product", title: "Nimbus lamp Mini", price: "19.00", currency: "USD", inStock: false },
      ] } },
    }];
    await call.server({ busy: true });
    await call.settle();
    await call.voiceToTheEnd();
    call.messages = [...call.messages];
    await call.server({ busy: false });
    await call.voiceToTheEnd();
    expect(call.spoken.join(" ")).toBe("Nimbus lamp, 25 CAD, In stock. Nimbus lamp Mini, 19 USD, Out of stock.");
  } finally {
    await call.end();
  }
});
