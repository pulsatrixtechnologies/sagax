// The audio bridge of a phone call, proven without a phone: generated
// mu-law frames go in as the line sends them, the bot's own speech and
// hearing providers answer (two speech servers on loopback ports, then the
// realtime vendor's socket), and mu-law frames come back. One bot per
// provider in this one file: each call takes ITS bot's settings.
import { createServer, ServerResponse, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { afterEach, describe, expect, it } from "vitest";

import { socketHeaders } from "../tts/grok.ts";
import type { CatalogInstance } from "../../shared/provider-catalog.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { createMediaSourcesFor } from "../media/provider-sources.ts";
import { bytesOfPcm16, loudness, muLawToPcm16, pcm16ToMuLaw, PHONE_SAMPLE_RATE } from "./phone-audio.ts";
import { callLineAllows, callLineOnThread } from "./call-line-check.ts";
import type { SummaryCall } from "./phone-call-summary.ts";
import { CALL_VOICE_PATH, createPhoneCallVoice } from "./phone-call-voice.ts";
import { REALTIME_SAMPLE_RATE, type RealtimeSocket, type RealtimeWorkResult } from "./realtime-call.ts";
import type { VoiceModeDeps, VoiceSpeaker } from "./voice-mode-types.ts";
import { isVoiceSocketPath } from "./voice-mode.ts";

const servers: Server[] = [];
const sockets: WebSocket[] = [];
afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.close();
  await Promise.all(servers.splice(0).map((server) => new Promise((done) => { server.closeAllConnections(); server.close(done); })));
});

async function listen(server: Server): Promise<number> {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as AddressInfo).port;
}

/** A tone at phone level, `ms` long, as 16-bit samples at `rate`. */
function tone(ms: number, rate: number): Int16Array {
  return Int16Array.from({ length: (rate * ms) / 1000 }, (_, i) => Math.round(Math.sin((2 * Math.PI * 300 * i) / rate) * 9_000));
}

interface SpeechServer {
  url: string;
  /** every text it was asked to say, with the voice and whether a bearer came */
  said: Array<{ input: string; voice?: string; bearer: boolean }>;
  /** every recording it was asked to hear: its sample rate and how loud */
  heard: Array<{ rate: number; loud: number; bearer: boolean }>;
  /** set: it answers 500 to everything, as a server that went down */
  down?: boolean;
}

/** A local speech server on a loopback port: it says a tone and hears `words`. */
async function speechServer(words: string): Promise<SpeechServer> {
  const state: SpeechServer = { url: "", said: [], heard: [] };
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      const bearer = /^Bearer \S+/.test(req.headers.authorization ?? "");
      if (state.down) { res.writeHead(500).end(); return; }
      if (req.method === "POST" && req.url === "/v1/audio/speech") {
        const asked = JSON.parse(body.toString("utf8")) as { input: string; voice?: string };
        state.said.push({ input: asked.input, ...(asked.voice ? { voice: asked.voice } : {}), bearer });
        res.writeHead(200, { "content-type": "audio/pcm; rate=24000" });
        res.end(Buffer.from(bytesOfPcm16(tone(400, 24_000))));
      } else if (req.method === "POST" && req.url === "/v1/audio/transcriptions") {
        const at = body.indexOf("RIFF");
        const wav = body.subarray(at);
        const samples = new Int16Array(wav.buffer.slice(wav.byteOffset + 44, wav.byteOffset + 44 + 48_000));
        state.heard.push({ rate: wav.readUInt32LE(24), loud: loudness(samples), bearer });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ text: words }));
      } else {
        res.writeHead(404).end();
      }
    });
  });
  state.url = `http://127.0.0.1:${await listen(server)}/v1`;
  return state;
}

interface Vendor {
  /** every credential a socket was opened with, in order */
  opened: string[];
  /** every session it was asked for: the voice, and whether it may answer by itself */
  sessions: Array<{ voice?: string; createResponse?: unknown; rate?: unknown }>;
  /** every text it was asked to say, word for word */
  said: string[];
  /** how much of the line's audio reached it, in samples at its own rate, and how loud */
  heard: { samples: number; loud: number };
  /** credentials it refuses, and voice names it does not know */
  refused: Set<string>;
  unknownVoices: Set<string>;
  open(key: string): RealtimeSocket;
}

/** The realtime vendor's socket, in this process: it answers a session,
 * hears a turn after its silence as `words`, and says the texts it is given. */
function realtimeVendor(words: string): Vendor {
  const vendor: Vendor = {
    opened: [], sessions: [], said: [], heard: { samples: 0, loud: 0 }, refused: new Set(), unknownVoices: new Set(),
    open(key) {
      vendor.opened.push(key);
      let state = 0;
      let loud = 0;
      let quiet = 0;
      let turn = 0;
      const socket: RealtimeSocket = {
        get readyState() { return state; },
        onopen: null, onmessage: null, onclose: null, onerror: null,
        send(data) {
          const event = JSON.parse(data) as { type?: string; audio?: string; session?: { voice?: string; turn_detection?: { create_response?: unknown }; audio?: { input?: { format?: { rate?: unknown } } } }; item?: { type?: string; content?: Array<{ text?: string }> } };
          const emit = (out: Record<string, unknown>) => socket.onmessage?.({ data: JSON.stringify(out) });
          if (event.type === "session.update") {
            const voice = event.session?.voice;
            vendor.sessions.push({ ...(voice ? { voice } : {}), createResponse: event.session?.turn_detection?.create_response, rate: event.session?.audio?.input?.format?.rate });
            if (voice && vendor.unknownVoices.has(voice)) { emit({ type: "error", error: { message: "The provider could not find that voice." } }); socket.close(1008); return; }
            emit({ type: "session.updated", session: voice ? { voice } : {} });
          } else if (event.type === "input_audio_buffer.append" && event.audio) {
            const bytes = Buffer.from(event.audio, "base64");
            const samples = new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength - (bytes.byteLength % 2)));
            const level = loudness(samples);
            vendor.heard.samples += samples.length;
            vendor.heard.loud = Math.max(vendor.heard.loud, level);
            if (level > 0.05) { if (!loud) emit({ type: "input_audio_buffer.speech_started" }); loud += samples.length; quiet = 0; }
            else if (loud) quiet += samples.length;
            if (loud >= REALTIME_SAMPLE_RATE / 2 && quiet >= REALTIME_SAMPLE_RATE / 2) {
              loud = 0; quiet = 0; turn += 1;
              emit({ type: "input_audio_buffer.speech_stopped" });
              emit({ type: "conversation.item.input_audio_transcription.completed", item_id: `item_${turn}`, transcript: words });
            }
          } else if (event.type === "conversation.item.create" && event.item?.type === "force_message") {
            const text = (event.item.content ?? []).map((part) => part.text ?? "").join("");
            const id = `resp_${vendor.said.push(text)}`;
            emit({ type: "response.created", response: { id } });
            emit({ type: "response.output_audio.delta", response_id: id, delta: Buffer.from(bytesOfPcm16(tone(400, REALTIME_SAMPLE_RATE))).toString("base64") });
            emit({ type: "response.output_audio_transcript.done", response_id: id, transcript: text });
            emit({ type: "response.done", response: { id, status: "completed" } });
          }
        },
        close(code = 1000) { if (state === 3) return; state = 3; socket.onclose?.({ code }); },
      };
      setTimeout(() => {
        if (state !== 0) return;
        if (vendor.refused.has(key)) { socket.onerror?.({ message: "The provider rejected the key." }); socket.close(4401); return; }
        state = 1;
        socket.onopen?.({});
      }, 0);
      return socket;
    },
  };
  return vendor;
}

interface Line {
  frames: Array<Record<string, unknown>>;
  /** the mu-law bytes that came back, all of them */
  audio(): Uint8Array;
  send(frame: Record<string, unknown>): void;
  sendAudio(samples: Int16Array): void;
  until(what: (frame: Record<string, unknown>) => boolean): Promise<Record<string, unknown>>;
  closed: Promise<number>;
}

/** The phone line's end of the socket, as the service that owns the line opens it. */
async function line(port: number, ticket: string): Promise<Line | number> {
  const socket = new WebSocket(`ws://127.0.0.1:${port}${CALL_VOICE_PATH}`, { headers: { authorization: `Bearer ${ticket}` } } as unknown as string[]);
  socket.binaryType = "arraybuffer";
  sockets.push(socket);
  const frames: Array<Record<string, unknown>> = [];
  const audio: Uint8Array[] = [];
  const waits: Array<{ what: (frame: Record<string, unknown>) => boolean; resolve: (frame: Record<string, unknown>) => void }> = [];
  socket.addEventListener("message", (event) => {
    if (typeof event.data !== "string") { audio.push(new Uint8Array(event.data as ArrayBuffer)); return; }
    const frame = JSON.parse(event.data) as Record<string, unknown>;
    frames.push(frame);
    for (const wait of waits.splice(0)) {
      if (wait.what(frame)) wait.resolve(frame);
      else waits.push(wait);
    }
  });
  const closed = new Promise<number>((resolve) => socket.addEventListener("close", (event) => resolve(event.code)));
  const opened = await new Promise<boolean>((resolve) => {
    socket.addEventListener("open", () => resolve(true));
    socket.addEventListener("error", () => resolve(false));
  });
  if (!opened) return 401;
  return {
    frames, closed,
    audio: () => Uint8Array.from(audio.flatMap((part) => Array.from(part))),
    send: (frame) => socket.send(JSON.stringify(frame)),
    sendAudio: (samples) => {
      // the line's own framing: 20 ms of mu-law at 8 kHz
      const bytes = pcm16ToMuLaw(samples);
      for (let at = 0; at < bytes.length; at += 160) socket.send(bytes.subarray(at, at + 160));
    },
    until: (what) => new Promise((resolve, reject) => {
      const found = frames.find(what);
      if (found) return resolve(found);
      waits.push({ what, resolve });
      setTimeout(() => reject(new Error(`no such frame among ${JSON.stringify(frames.map((frame) => frame.type))}`)), 8_000).unref();
    }),
  };
}

interface World {
  port: number;
  voice: ReturnType<typeof createPhoneCallVoice>;
  lab: SpeechServer;
  computer: SpeechServer;
  vendor: Vendor;
  /** what each bot's own turn was asked, by bot */
  asked: Array<{ botId: string; person: string; request: string }>;
  notices: string[];
  usage: Array<{ model: string; provider?: string }>;
  released: string[];
  /** the cards answered by voice: the request and the answer */
  responded: Array<{ requestId: string; behavior: string }>;
  ticket(person: string): string;
}

/** Ada owns bots on a declared server, on her computer and on the realtime
 * vendor, which serves nothing for her; Ben owns one; Cal, whom the realtime
 * vendor serves (an account, then a key of his own), owns one on that
 * vendor and one on Auto. The declared server and the computer are two
 * loopback speech servers; `gone` answers nothing. */
async function world(options: { hold?: Promise<void>; answerMs?: number; paid?: boolean; capped?: boolean; auth?: boolean[]; phrase?: string; checkMs?: number; card?: boolean; botText?: (call: SummaryCall, prompt: string, signal: AbortSignal) => Promise<string | null>; summaryMs?: number; /** every operation of the bot's engine reaches this server before it runs */ shown?: boolean; /** the line of the person a turn answers */ said?: string; /** Cal's own computer is on too */ calComputer?: boolean; /** the bots are another person's, whose default voice this is */ ownerVoice?: string } = {}): Promise<World> {
  const lab = await speechServer("what is on my calendar");
  const computer = await speechServer("read me the last note");
  const vendor = realtimeVendor(options.phrase ?? "call me back at noon");
  const asked: World["asked"] = [];
  const notices: string[] = [];
  const usage: World["usage"] = [];
  const released: string[] = [];
  const responded: World["responded"] = [];
  const pending = new Map<IncomingMessage, { socket: Socket; head: Buffer; release(): void }>();
  const instance = (id: string): CatalogInstance => ({
    instanceId: id, displayName: `Demo ${id}`, driverKind: "openai-compat", snapshot: { state: "available" },
    models: { options: [], uses: { speech: ["narrator"], transcription: ["listener"] } }, providerAccount: { serverId: id },
  });
  const owners: Record<string, string> = { bot_server: "pr_ada", bot_computer: "pr_ada", bot_vendor: "pr_ada", bot_gone: "pr_ada", bot_plain: "pr_ada", bot_ben: "pr_ben", bot_realtime: "pr_cal", bot_auto: "pr_cal", bot_backup: "pr_cal", bot_adabackup: "pr_ada" };
  const personOf = (auth: RequestAuth) => (auth.kind === "session" ? auth.session.principalId ?? "" : "");
  const deps = {
    organization: true,
    speaker: () => null,
    target: (auth: RequestAuth, botId: string) => (owners[botId] === personOf(auth)
      ? { botId, botName: `Nimbus ${botId.slice(4)}`, threadId: `thread_${botId}`, ...(options.ownerVoice ? { ownerPrincipalId: "pr_owner" } : {}) }
      : { status: 404, error: "no such bot" }),
    serverKey: () => undefined,
    // The existing fallback scenario represents a person who consented to paid retries.
    credentialPolicy: () => ({ aspect: "voice", personalKeysEnabled: true, allowPersonalWhenActingAs: false, paidKeyConfirmed: options.paid ?? true }),
    // the realtime vendor serves Cal alone: his account first, then his own key
    grokAccount: (speaker: VoiceSpeaker) => ((speaker.principalId === "pr_cal" || options.auth) ? "demo-account-cal" : undefined),
    personalKey: (speaker: VoiceSpeaker) => (speaker.principalId === "pr_cal" ? "demo-key-cal" : undefined),
    hasOwnKey: () => false,
    resolveOwnKey: async () => ({ ok: false, error: "no_key" }),
    assertWithinBudget: () => { if (options.capped) throw new Error("cap"); },
    xai: { transcribe: async () => {
      options.auth?.push(Boolean(socketHeaders("demo")["X-XAI-Token-Auth"]));
      return { text: "heard by account" };
    } },
    // each bot's own settings, as Edit bot > Voice saves them for its person
    preference: (speaker: VoiceSpeaker) => (speaker.principalId === "pr_owner" ? { voice: options.ownerVoice } : speaker.principalId === "pr_ada" ? {
      bots: {
        bot_server: { tts: "server:lab", stt: "server:lab", voices: { "server:lab": "warm" } },
        bot_computer: { tts: "computer", voices: { computer: "calm" } },
        bot_vendor: { tts: "xai", voices: { xai: "ara" } },
        bot_gone: { tts: "server:gone", stt: "server:gone" },
        // D-20261215-007: the vendor first, her computer as the backup
        bot_adabackup: { tts: "xai", ttsBackup: "computer", sttBackup: "computer", voices: { computer: "calm" } },
      },
    } : speaker.principalId === "pr_cal" ? {
      // bot_auto has no settings of its own: Auto
      bots: { bot_realtime: { tts: "xai", voices: { xai: "eve" } }, bot_backup: { tts: "xai", ttsBackup: "computer", voices: { xai: "eve" } } },
    } : { bots: { bot_ben: { tts: "computer" } } }),
    mediaSourcesFor: ((sources) => (async (...asked) => { await options.hold; return sources(...asked); }) as typeof sources)(createMediaSourcesFor({
      organization: true, orgMeansForMembers: () => false,
      instances: (person) => (person === "pr_ada" ? [instance("lab"), instance("gone")] : []),
      server: (id) => ({ mediaEndpoint: (use) => ({ baseUrl: id === "lab" ? lab.url : "http://127.0.0.1:9/v1", model: use === "speech" ? "narrator" : "listener", key: "demo-server-key" }) }),
      computer: (person) => (person === "pr_ada" || (options.calComputer && person === "pr_cal") ? [{ baseUrl: computer.url, uses: { speech: ["reader"], transcription: ["hearer"] }, desktopId: "demo-computer" }] : []),
    })),
    upgrade: (req: IncomingMessage) => pending.get(req),
    utterances: (text: string) => [text],
    recordUsage: (entry: { model: string; provider?: string }) => { usage.push({ model: entry.model, ...(entry.provider ? { provider: entry.provider } : {}) }); },
    notice: (_threadId: string, message: string) => { notices.push(message); },
    log: () => {},
    realtime: {
      openUpstream: (key: string) => {
        options.auth?.push(Boolean(socketHeaders(key)["X-XAI-Token-Auth"]));
        return vendor.open(key);
      },
      session: (target: { botId: string }, auth: RequestAuth) => ({
        work: async (request: string): Promise<RealtimeWorkResult> => {
          asked.push({ botId: target.botId, person: personOf(auth), request });
          // the bot's turn asks before it acts: a card, said aloud, then the rest of the turn
          if (options.card) return { kind: "card", card: { requestId: "q1", prompt: "I want to close a ticket. Allow once, or deny?", call: { tool: "mcp__tickets__close_ticket", summary: "Close ticket 4521" } }, next: async () => ({ kind: "answer", text: "Closed." }) };
          return { kind: "answer", text: options.phrase ? "Repeated 987654." : `Answer of ${target.botId}.`, ...(options.said ? { request: options.said } : {}) };
        },
        respond: async (requestId: string, behavior: string) => { responded.push({ requestId, behavior }); return true; },
      }),
    },
  } as unknown as VoiceModeDeps;
  const voice = createPhoneCallVoice({
    voice: deps,
    speakerOf: (principalId) => ({ principalId, sub: `sub-${principalId}`, ...(principalId === "pr_off" ? { disabled: true } : {}) }),
    personAuth: (principalId) => ({
      auth: { kind: "session", via: "bearer", scopes: ["client"], session: { principalId } } as unknown as RequestAuth,
      release: () => { released.push(principalId); },
    }),
    firstAudioMs: 1_500,
    startMs: 1_500,
    ...(options.answerMs ? { answerMs: options.answerMs } : {}),
    ...(options.checkMs ? { checkMs: options.checkMs } : {}),
    ...(options.botText ? { botText: options.botText } : {}),
    ...(options.summaryMs ? { summaryMs: options.summaryMs } : {}),
    ...(options.shown ? { operationsShown: () => true } : {}),
    // the engine and model the bot's turns run on when the call starts
    callModel: (botId) => ({ instanceId: `engine-of-${botId}`, model: "call-model" }),
  });
  const server = createServer((_req, res) => { res.writeHead(404).end(); });
  server.on("upgrade", (req, socket, head) => {
    const res = new ServerResponse(req);
    res.assignSocket(socket as Socket);
    pending.set(req, { socket: socket as Socket, head, release: () => {} });
    const ticket = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1] ?? "";
    void voice.open(req, res, ticket).then((taken) => {
      if (!taken) { res.writeHead(401); res.end(); socket.destroy(); }
    });
  });
  const port = await listen(server);
  return {
    port, voice, lab, computer, vendor, asked, notices, usage, released, responded,
    ticket: (person) => voice.offer(person)!.ticket,
  };
}

/** One spoken turn on the line: a second of voice, then the silence that ends it. */
function speak(on: Line): void {
  on.sendAudio(tone(1_000, PHONE_SAMPLE_RATE));
  on.sendAudio(new Int16Array(PHONE_SAMPLE_RATE));
}

describe("a phone call speaks with its bot's own voice", () => {
  it("is one of the sockets the server's upgrade gate lets through", () => {
    expect(isVoiceSocketPath(CALL_VOICE_PATH)).toBe(true);
    expect(CALL_VOICE_PATH.startsWith("/api/org/link/")).toBe(true);
  });

  // Successful calls now require the same positive line verdict as production.
  async function allow(call: Line) {
    const request = await call.until((frame) => frame.type === "request");
    call.send({ type: "request", id: request.id, run: true });
  }

  it("opens the account transport and masks spoken digits before the conversation", async () => {
    const auth: boolean[] = [];
    const w = await world({ auth, phrase: "code 12-34 56" });
    const call = await line(w.port, w.ticket("pr_cal")) as Line;
    call.send({ type: "start", checks: true, identifiedBy: "attested", bot: "bot_realtime" });
    await call.until((frame) => frame.type === "ready");
    expect(auth).toEqual([true]);
    speak(call);
    await allow(call);
    await expect.poll(() => w.asked[0]?.request).toBe("code [digits masked]");
    await call.until((frame) => frame.type === "transcript" && frame.who === "bot" && String(frame.text).includes("Repeated"));
    expect(JSON.stringify(call.frames)).not.toMatch(/12-34|987654/);
  });

  it("takes the call of a proven caller only: any other is left to the line's own voice, nothing heard, run or answered", async () => {
    const w = await world();
    for (const identifiedBy of [undefined, "", "caller_id", "something", true, "constructor"]) {
      const call = await line(w.port, w.ticket("pr_cal")) as Line;
      call.send({ type: "start", checks: true, bot: "bot_realtime", ...(identifiedBy === undefined ? {} : { identifiedBy }) });
      expect(await call.until((frame) => frame.type === "refused"), String(identifiedBy)).toEqual({ type: "refused", code: "caller_unproven" });
      speak(call);
      await call.closed;
      expect(call.audio().length, "its bot's voice says nothing").toBe(0);
    }
    expect(w.asked, "no words reached the bot").toEqual([]);
    expect(w.vendor.opened).toEqual([]);
    for (const identifiedBy of ["attested", "pin"]) {
      const call = await line(w.port, w.ticket("pr_cal")) as Line;
      call.send({ type: "start", checks: true, bot: "bot_realtime", identifiedBy });
      expect(await call.until((frame) => frame.type === "ready" || frame.type === "refused"), identifiedBy).toMatchObject({ type: "ready" });
    }
  });

  it("speaks a shared bot with its owner's default voice (#9673)", async () => {
    const w = await world({ ownerVoice: "rex" });
    const call = await line(w.port, w.ticket("pr_cal")) as Line;
    call.send({ type: "start", checks: true, identifiedBy: "attested", bot: "bot_auto" });
    await call.until((frame) => frame.type === "ready");
    expect(w.vendor.sessions).toMatchObject([{ voice: "rex" }]);
  });

  it("does not retry a refused account on a paid key without consent", async () => {
    const w = await world({ paid: false });
    w.vendor.refused.add("demo-account-cal");
    const call = await line(w.port, w.ticket("pr_cal")) as Line;
    call.send({ type: "start", checks: true, identifiedBy: "attested", bot: "bot_auto" });
    await call.until((frame) => frame.type === "refused");
    expect(w.vendor.opened).toEqual(["demo-account-cal"]);
  });

  it("switches hearing to the computer when the cap is reached mid-call", async () => {
    const options = { auth: [] as boolean[], capped: false };
    const w = await world(options);
    const call = await line(w.port, w.ticket("pr_ada")) as Line;
    call.send({ type: "start", checks: true, identifiedBy: "attested", bot: "bot_computer" });
    await call.until((frame) => frame.type === "ready");
    options.capped = true;
    speak(call);
    await allow(call);
    expect(options.auth).toEqual([]);
    expect(w.usage).toContainEqual({ provider: "computer", model: "computer-stt" });
  });

  it.each([true, false])("charges the hearing source and keeps local hearing at the cap (%s)", async (capped) => {
    const auth: boolean[] = [];
    const w = await world({ auth, capped });
    const call = await line(w.port, w.ticket("pr_ada")) as Line;
    call.send({ type: "start", checks: true, identifiedBy: "attested", bot: "bot_computer" });
    await call.until((frame) => frame.type === "ready");
    speak(call);
    await allow(call);
    expect(auth).toEqual(capped ? [] : [true]);
    expect(w.usage).toContainEqual(capped ? { provider: "computer", model: "computer-stt" } : { provider: "xai", model: "grok-stt" });
  });

  it("a bot on a declared server: the line's mu-law is heard and answered by that server, with the bot's voice", async () => {
    const w = await world();
    const call = await line(w.port, w.ticket("pr_ada")) as Line;
    call.send({ type: "start", checks: true, identifiedBy: "attested", bot: "bot_server", language: "en" });
    expect(await call.until((frame) => frame.type === "ready")).toMatchObject({ provider: "server:lab", sampleRate: 8_000, encoding: "mulaw" });
    // the greeting came from that server, in that bot's voice, and reached the line as mu-law at 8 kHz
    expect(w.lab.said).toEqual([{ input: "Hi, this is Nimbus server. I’m listening.", voice: "warm", bearer: true }]);
    await expect.poll(() => call.audio().length, { timeout: 4_000 }).toBeGreaterThanOrEqual(3_000);
    expect(loudness(muLawToPcm16(call.audio()))).toBeGreaterThan(0.1);
    // the person speaks: the server hears the same sound, resampled to the adapters' rate
    speak(call);
    await allow(call);
    expect(await call.until((frame) => frame.type === "transcript" && frame.who === "you")).toMatchObject({ text: "what is on my calendar", final: true });
    expect(w.lab.heard).toHaveLength(1);
    expect(w.lab.heard[0]).toMatchObject({ rate: 24_000, bearer: true });
    expect(w.lab.heard[0]!.loud).toBeGreaterThan(0.1);
    // the bot's own turn wrote the reply, as the person, on that bot; the server said it
    expect(await call.until((frame) => frame.type === "transcript" && frame.who === "bot" && frame.text === "Answer of bot_server.")).toBeTruthy();
    expect(w.asked).toEqual([{ botId: "bot_server", person: "pr_ada", request: "what is on my calendar" }]);
    expect(w.lab.said[1]).toEqual({ input: "Answer of bot_server.", voice: "warm", bearer: true });
    await expect.poll(() => call.audio().length, { timeout: 4_000 }).toBeGreaterThanOrEqual(6_000);
    expect(w.computer.said).toEqual([]);
    expect(w.usage).toEqual(expect.arrayContaining([{ model: "server-tts", provider: "server:lab" }, { model: "server-stt", provider: "server:lab" }]));
    // hanging up ends the call and the person's short session
    call.send({ type: "hangup" });
    await call.closed;
    expect(w.released).toEqual(["pr_ada"]);
    expect(w.notices).toEqual([]);
    // nothing of the server's key or address crossed the socket
    const crossed = JSON.stringify(call.frames);
    expect(crossed).not.toContain("demo-server-key");
    expect(crossed).not.toContain("127.0.0.1");
  });

  it("a bot on the person's computer: the same line, that bot's own provider and voice", async () => {
    const w = await world();
    const call = await line(w.port, w.ticket("pr_ada")) as Line;
    call.send({ type: "start", checks: true, identifiedBy: "attested", bot: "bot_computer", language: "fr" });
    expect(await call.until((frame) => frame.type === "ready")).toMatchObject({ provider: "computer" });
    expect(w.computer.said[0]).toEqual({ input: "Bonjour, ici Nimbus computer. Je t’écoute.", voice: "calm", bearer: true });
    speak(call);
    await allow(call);
    expect(await call.until((frame) => frame.type === "transcript" && frame.who === "bot" && frame.text === "Answer of bot_computer.")).toBeTruthy();
    // its hearing is on Auto and no vendor serves this person: the computer hears too
    expect(w.computer.heard).toHaveLength(1);
    expect(w.asked).toEqual([{ botId: "bot_computer", person: "pr_ada", request: "read me the last note" }]);
    expect(w.lab.said).toEqual([]);
    expect(w.lab.heard).toEqual([]);
    expect(w.usage).toEqual(expect.arrayContaining([{ model: "computer-tts", provider: "computer" }, { model: "computer-stt", provider: "computer" }]));
  });

  it("a bot on the realtime vendor: that vendor hears and speaks with the bot's voice, and the bot's own turn writes the reply", async () => {
    const w = await world();
    const call = await line(w.port, w.ticket("pr_cal")) as Line;
    call.send({ type: "start", checks: true, identifiedBy: "attested", bot: "bot_realtime", language: "en" });
    expect(await call.until((frame) => frame.type === "ready")).toMatchObject({ provider: "xai", sampleRate: 8_000, encoding: "mulaw" });
    // Cal's own account opened it, first in the line's order; the session is
    // that bot's voice, and the vendor's model never answers by itself
    expect(w.vendor.opened).toEqual(["demo-account-cal"]);
    expect(w.vendor.sessions).toEqual([{ voice: "eve", createResponse: false, rate: 24_000 }]);
    // the greeting is said by that voice, word for word, and reaches the line as mu-law at 8 kHz
    expect(await call.until((frame) => frame.type === "transcript" && frame.who === "bot")).toMatchObject({ text: "Hi, this is Nimbus realtime. I’m listening." });
    expect(w.vendor.said).toEqual(["Hi, this is Nimbus realtime. I’m listening."]);
    await expect.poll(() => call.audio().length, { timeout: 4_000 }).toBeGreaterThanOrEqual(3_000);
    // the person speaks: the vendor hears the line's sound, resampled to its own rate
    speak(call);
    await allow(call);
    expect(await call.until((frame) => frame.type === "transcript" && frame.who === "you")).toMatchObject({ text: "call me back at noon", final: true });
    expect(w.vendor.heard.samples).toBeGreaterThanOrEqual(REALTIME_SAMPLE_RATE);
    expect(w.vendor.heard.loud).toBeGreaterThan(0.1);
    // the bot's own turn wrote the reply, as Cal, on that bot; the vendor only said it
    expect(await call.until((frame) => frame.type === "transcript" && frame.who === "bot" && frame.text === "Answer of bot_realtime.")).toBeTruthy();
    expect(w.asked).toEqual([{ botId: "bot_realtime", person: "pr_cal", request: "call me back at noon" }]);
    expect(w.vendor.said[1]).toBe("Answer of bot_realtime.");
    await expect.poll(() => call.audio().length, { timeout: 4_000 }).toBeGreaterThanOrEqual(6_000);
    // neither speech server was asked anything for this bot
    expect(w.lab.said.length + w.computer.said.length + w.lab.heard.length + w.computer.heard.length).toBe(0);
    call.send({ type: "hangup" });
    await call.closed;
    expect(w.usage).toEqual([{ model: "grok-realtime" }]);
    expect(w.released).toEqual(["pr_cal"]);
    expect(w.notices).toEqual([]);
    // no credential crossed the socket
    expect(JSON.stringify(call.frames)).not.toContain("demo-");
  });

  it("a bot on Auto follows the app's call: the realtime vendor when it serves the person, with the bot's own turn", async () => {
    const w = await world();
    const call = await line(w.port, w.ticket("pr_cal")) as Line;
    call.send({ type: "start", checks: true, identifiedBy: "attested", bot: "bot_auto" });
    expect(await call.until((frame) => frame.type === "ready")).toMatchObject({ provider: "xai" });
    // no language known: greeted in both, French first, as the line's own voice does
    expect(w.vendor.sessions).toMatchObject([{ createResponse: false, rate: 24_000 }]);
    expect(w.vendor.said).toEqual(["Bonjour, ici Nimbus auto. Hi, this is Nimbus auto."]);
  });

  it("a credential the realtime vendor refuses gives way to the person's next one, and an unknown voice name to the default voice", async () => {
    const w = await world();
    w.vendor.refused.add("demo-account-cal");
    w.vendor.unknownVoices.add("eve");
    const call = await line(w.port, w.ticket("pr_cal")) as Line;
    call.send({ type: "start", checks: true, identifiedBy: "attested", bot: "bot_realtime", language: "fr" });
    expect(await call.until((frame) => frame.type === "ready")).toMatchObject({ provider: "xai" });
    // the account refused: Cal's own key; the name refused: the same key once more, on its default voice
    expect(w.vendor.opened).toEqual(["demo-account-cal", "demo-key-cal", "demo-key-cal"]);
    expect(w.vendor.sessions.at(-1)).toEqual({ createResponse: false, rate: 24_000 });
    // nothing of the tries that gave way reached the line before `ready`
    expect(call.frames[0]).toMatchObject({ type: "ready" });
    expect(w.vendor.said).toEqual(["Bonjour, ici Nimbus realtime. Je t’écoute."]);
  });

  it("the realtime vendor serves nothing for the person here: the call is not taken, and the line's own voice answers as today", async () => {
    const w = await world();
    // Ada's bot names that vendor, and this server holds no credential of hers for it
    const call = await line(w.port, w.ticket("pr_ada")) as Line;
    call.send({ type: "start", checks: true, identifiedBy: "attested", bot: "bot_vendor" });
    expect(await call.until((frame) => frame.type === "refused")).toEqual({ type: "refused", code: "not_selected" });
    expect(await call.closed).toBe(4000);
    expect(w.vendor.opened).toEqual([]);
    expect(w.lab.said.length + w.computer.said.length).toBe(0);
    // not a problem of the voice: nothing to tell the person
    expect(w.notices).toEqual([]);
    expect(w.released).toEqual(["pr_ada"]);
    // her bot on Auto: Auto never names her computer by itself, as in the app
    const plain = await line(w.port, w.ticket("pr_ada")) as Line;
    plain.send({ type: "start", checks: true, identifiedBy: "attested", bot: "bot_plain" });
    expect(await plain.until((frame) => frame.type === "refused")).toEqual({ type: "refused", code: "not_selected" });
    expect(w.computer.said).toEqual([]);
    // every credential of Cal's refused: not taken either, and Ada's computer is never asked for him
    w.vendor.refused.add("demo-account-cal").add("demo-key-cal");
    const other = await line(w.port, w.ticket("pr_cal")) as Line;
    other.send({ type: "start", checks: true, identifiedBy: "attested", bot: "bot_realtime" });
    expect(await other.until((frame) => frame.type === "refused")).toEqual({ type: "refused", code: "voice_unreachable" });
    expect(w.notices).toEqual([]);
    expect(w.computer.said).toEqual([]);
  });

  it("a computer chosen as the backup speaks the call when the realtime vendor serves nothing for the person (D-20261215-007)", async () => {
    const w = await world();
    const call = await line(w.port, w.ticket("pr_ada")) as Line;
    call.send({ type: "start", checks: true, identifiedBy: "attested", bot: "bot_adabackup", language: "fr" });
    expect(await call.until((frame) => frame.type === "ready")).toMatchObject({ provider: "computer" });
    expect(w.computer.said[0]).toEqual({ input: "Bonjour, ici Nimbus adabackup. Je t’écoute.", voice: "calm", bearer: true });
    expect(w.vendor.opened).toEqual([]);
    speak(call);
    await allow(call);
    expect(await call.until((frame) => frame.type === "transcript" && frame.who === "bot" && frame.text === "Answer of bot_adabackup.")).toBeTruthy();
    expect(w.computer.heard).toHaveLength(1);
  });

  it("a computer chosen as the backup takes the call when every credential of the realtime vendor refuses it, and only then (D-20261215-007)", async () => {
    const w = await world({ calComputer: true });
    const first = await line(w.port, w.ticket("pr_cal")) as Line;
    first.send({ type: "start", checks: true, identifiedBy: "attested", bot: "bot_backup", language: "en" });
    // the vendor serves: the primary speaks, the computer is not asked
    expect(await first.until((frame) => frame.type === "ready")).toMatchObject({ provider: "xai" });
    expect(w.computer.said).toEqual([]);
    first.send({ type: "hangup" });
    await first.closed;
    // no credits left on any of Cal's credentials: his computer takes the same call
    w.vendor.refused.add("demo-account-cal").add("demo-key-cal");
    const call = await line(w.port, w.ticket("pr_cal")) as Line;
    call.send({ type: "start", checks: true, identifiedBy: "attested", bot: "bot_backup", language: "en" });
    expect(await call.until((frame) => frame.type === "ready")).toMatchObject({ provider: "computer" });
    expect(call.frames[0]).toMatchObject({ type: "ready" });
    expect(w.computer.said[0]).toMatchObject({ input: "Hi, this is Nimbus backup. I’m listening." });
    // his bot on the vendor alone keeps today's answer
    const plain = await line(w.port, w.ticket("pr_cal")) as Line;
    plain.send({ type: "start", checks: true, identifiedBy: "attested", bot: "bot_realtime" });
    expect(await plain.until((frame) => frame.type === "refused")).toEqual({ type: "refused", code: "voice_unreachable" });
    expect(w.computer.said).toHaveLength(1);
  });

  it("a voice that cannot be reached is refused before any audio, and the person is told once", async () => {
    const w = await world();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const call = await line(w.port, w.ticket("pr_ada")) as Line;
      call.send({ type: "start", checks: true, identifiedBy: "attested", bot: "bot_gone" });
      expect(await call.until((frame) => frame.type === "refused")).toEqual({ type: "refused", code: "voice_unreachable" });
      await call.closed;
      expect(call.audio().length).toBe(0);
    }
    // Changed with the review of the bridge: the note said the line's realtime voice "went on", which
    // this server does not see (the line answers with its own voice, whatever state it is in). It now
    // says what was seen here: the call was left to the line after that provider did not answer.
    expect(w.notices).toEqual(["Voice: a phone call was left to the phone line's own voice after Demo gone (not reachable)"]);
    expect(w.asked).toEqual([]);
  });

  it("a voice that gives way during the call ends the socket, so the line goes on as today, and the person is told once", async () => {
    const w = await world();
    const call = await line(w.port, w.ticket("pr_ada")) as Line;
    call.send({ type: "start", checks: true, identifiedBy: "attested", bot: "bot_server", language: "en" });
    await call.until((frame) => frame.type === "ready");
    w.lab.down = true;
    speak(call);
    expect(await call.until((frame) => frame.type === "ended")).toMatchObject({ by: "upstream", reason: "server" });
    await call.closed;
    expect(w.notices).toEqual(["Voice: a phone call was left to the phone line's own voice after Demo lab (not reachable)"]);
    expect(w.released).toEqual(["pr_ada"]);
    // the same state again: refused before any audio, and not told a second time
    const again = await line(w.port, w.ticket("pr_ada")) as Line;
    again.send({ type: "start", checks: true, identifiedBy: "attested", bot: "bot_server" });
    expect(await again.until((frame) => frame.type === "refused")).toEqual({ type: "refused", code: "voice_unreachable" });
    expect(w.notices).toHaveLength(1);
    // it serves again: the call is taken, and a later failure would be told again
    w.lab.down = false;
    const back = await line(w.port, w.ticket("pr_ada")) as Line;
    back.send({ type: "start", checks: true, identifiedBy: "attested", bot: "bot_server" });
    expect(await back.until((frame) => frame.type === "ready")).toMatchObject({ provider: "server:lab" });
  });

  it("the line's own check comes before each request: the bot is not asked and the line is not heard while it is awaited", async () => {
    const w = await world();
    const call = await line(w.port, w.ticket("pr_cal")) as Line;
    call.send({ type: "start", bot: "bot_realtime", language: "en", checks: true, identifiedBy: "attested" });
    // the line asked for its checks, and the server says it keeps them
    expect(await call.until((frame) => frame.type === "ready")).toMatchObject({ provider: "xai", checks: true });
    await call.until((frame) => frame.type === "transcript" && frame.who === "bot");
    speak(call);
    // the request is shown to the line with the words heard, before the bot gets it
    const first = await call.until((frame) => frame.type === "request");
    expect(first).toEqual({ type: "request", id: expect.any(String), text: "call me back at noon" });
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(w.asked).toEqual([]);
    // what the line carries while its answer is awaited never reaches the voice that hears
    const before = w.vendor.heard.samples;
    speak(call);
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(w.vendor.heard.samples).toBe(before);
    expect(call.frames.filter((frame) => frame.type === "request")).toHaveLength(1);
    // the line lets it go with its own words: they are said word for word, then the bot's own turn runs
    call.send({ type: "request", id: first.id, run: true, say: "Thanks, you’re verified." });
    expect(await call.until((frame) => frame.type === "transcript" && frame.who === "bot" && frame.text === "Answer of bot_realtime.")).toBeTruthy();
    expect(w.asked).toEqual([{ botId: "bot_realtime", person: "pr_cal", request: "call me back at noon" }]);
    expect(w.vendor.said.slice(1)).toEqual(["Thanks, you’re verified.", "Answer of bot_realtime."]);
    // the next request is checked again, and one the line keeps never reaches the bot
    speak(call);
    const second = await call.until((frame) => frame.type === "request" && frame.id !== first.id);
    call.send({ type: "request", id: second.id, run: false, say: "That is not verified." });
    await expect.poll(() => w.vendor.said.at(-1)).toBe("That is not verified.");
    expect(w.asked).toHaveLength(1);
    // words of the line's own are said as they come
    call.send({ type: "say", text: "The call could not be passed on." });
    await expect.poll(() => w.vendor.said.at(-1)).toBe("The call could not be passed on.");
    expect(w.asked).toHaveLength(1);
    call.send({ type: "hangup" });
    await call.closed;
  });

  it("refuses an unchecked start and never runs a request without an answer", async () => {
    const w = await world({ checkMs: 200 });
    // An intermediate line must fall back to its own voice. Otherwise it bypasses the keypad.
    const plain = await line(w.port, w.ticket("pr_cal")) as Line;
    plain.send({ type: "start", bot: "bot_realtime", language: "en" });
    expect(await plain.until((frame) => frame.type === "ready" || frame.type === "refused")).toMatchObject({ type: "refused" });
    await plain.closed;
    // the line said it checks and then says nothing: the request is never run unchecked
    const silent = await line(w.port, w.ticket("pr_cal")) as Line;
    silent.send({ type: "start", bot: "bot_auto", language: "en", checks: true, identifiedBy: "attested" });
    await silent.until((frame) => frame.type === "ready");
    speak(silent);
    await silent.until((frame) => frame.type === "request");
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(w.asked).toEqual([]);
  });

  it("a line that checks before an operation: the words are talk, and each operation of the call's requests is shown to it with its request before it runs", async () => {
    const w = await world({ shown: true, said: "m-said" });
    const call = await line(w.port, w.ticket("pr_cal")) as Line;
    call.send({ type: "start", bot: "bot_realtime", language: "en", checks: true, identifiedBy: "attested", v: 2 });
    // the line said what it does, and the server says it does its part
    const ready = await call.until((frame) => frame.type === "ready");
    expect(ready).toMatchObject({ provider: "xai", checks: true, v: 2 });
    const callId = ready.callId as string;
    await call.until((frame) => frame.type === "transcript" && frame.who === "bot");
    speak(call);
    // the person's words are still shown (the line reads a call to pass from them), said to be words
    const words = await call.until((frame) => frame.type === "request");
    expect(words).toEqual({ type: "request", id: expect.any(String), about: "words", text: "call me back at noon" });
    expect(callLineOnThread("thread_bot_realtime")).toBe(true);
    call.send({ type: "request", id: words.id, run: true });
    expect(await call.until((frame) => frame.type === "transcript" && frame.who === "bot" && frame.text === "Answer of bot_realtime.")).toBeTruthy();
    // the turn of that request is over: the line is told, so what it confirmed for it covers nothing later
    expect(await call.until((frame) => frame.type === "request_done")).toEqual({ type: "request_done", request: "m-said" });
    // an operation of the work a request of this call started waits on the line, shown what is about to
    // run: its kind, its tool, its summary with a said code masked, and its request, never the person's words
    let ran: boolean | undefined;
    void callLineAllows({ callId, request: "m-1" }, { tool: "mcp__tickets__close_ticket", input: "{\"id\":4521}", summary: "Close ticket 4521, code 482913" }).then((run) => { ran = run; });
    const operation = await call.until((frame) => frame.about === "action");
    expect(operation).toEqual({ type: "request", id: expect.any(String), about: "action", kind: "act", name: "mcp__tickets__close_ticket", summary: "Close ticket 4521, code [digits masked]", request: "m-1" });
    // nothing of the line is heard while it is awaited (a code is being typed), and nothing runs
    const before = w.vendor.heard.samples;
    speak(call);
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(w.vendor.heard.samples).toBe(before);
    expect(ran).toBeUndefined();
    // the line lets it run and says the person is confirmed for that request; its words are said by the bot's voice
    call.send({ type: "request", id: operation.id, run: true, covers: true, say: "Thanks, you’re verified." });
    await expect.poll(() => ran).toBe(true);
    await expect.poll(() => w.vendor.said.at(-1)).toBe("Thanks, you’re verified.");
    // a read is shown as a read, with what this server classes of it; one the line keeps does not run
    const read = callLineAllows({ callId, request: "m-2" }, { tool: "Read", input: JSON.stringify({ file_path: "~/notes/today.txt" }), summary: "Read a note" });
    const second = await call.until((frame) => frame.about === "action" && frame.id !== operation.id);
    expect(second).toMatchObject({ kind: "read", name: "Read", sensitive: false, request: "m-2" });
    call.send({ type: "request", id: second.id, run: false, covers: true, say: "That is not verified." });
    expect(await read).toBe(false);
    // the call ends: an operation still waiting does not run
    const late = callLineAllows({ callId, request: "m-3" }, { tool: "mcp__tickets__close_ticket" });
    await call.until((frame) => frame.about === "action" && frame.id !== operation.id && frame.id !== second.id);
    call.send({ type: "hangup" });
    await call.closed;
    expect(await late).toBe(false);
    expect(callLineOnThread("thread_bot_realtime")).toBe(false);
    // the line is gone: the request it confirmed the person for goes on, and no other runs unchecked
    expect(await callLineAllows({ callId, request: "m-1" }, { tool: "mcp__tickets__close_ticket" })).toBe(true);
    expect(await callLineAllows({ callId, request: "m-2" }, { tool: "mcp__tickets__close_ticket" })).toBe(false);
    expect(w.asked).toEqual([{ botId: "bot_realtime", person: "pr_cal", request: "call me back at noon" }]);
  });

  it("a request that goes to an engine which runs operations unseen is checked whole by the line before the bot gets it, as before", async () => {
    // no word that the bot's engine shows this server every operation: the older check, on every request
    const w = await world();
    const call = await line(w.port, w.ticket("pr_cal")) as Line;
    call.send({ type: "start", bot: "bot_realtime", language: "en", checks: true, identifiedBy: "attested", v: 2 });
    const ready = await call.until((frame) => frame.type === "ready");
    await call.until((frame) => frame.type === "transcript" && frame.who === "bot");
    speak(call);
    // the words are a whole request to check, not talk
    const words = await call.until((frame) => frame.type === "request");
    expect(words).toEqual({ type: "request", id: expect.any(String), about: "request", text: "call me back at noon" });
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(w.asked).toEqual([]);
    call.send({ type: "request", id: words.id, run: true });
    await expect.poll(() => w.asked).toHaveLength(1);
    // the line checked the request before the bot got it: its operations are not asked for one by one,
    // and its turn is not run at Ask for the line
    expect(await callLineAllows({ callId: ready.callId as string, request: "m-1" }, { tool: "mcp__tickets__close_ticket" })).toBe(true);
    expect(call.frames.filter((frame) => frame.about === "action")).toEqual([]);
    expect(callLineOnThread("thread_bot_realtime")).toBe(false);
    call.send({ type: "hangup" });
    await call.closed;
  });

  it("a line that checks before an operation is asked before the person's spoken yes to a card counts", async () => {
    const w = await world({ card: true, phrase: "Allow once.", shown: true });
    const call = await line(w.port, w.ticket("pr_cal")) as Line;
    call.send({ type: "start", bot: "bot_realtime", language: "en", checks: true, identifiedBy: "attested", v: 2 });
    await call.until((frame) => frame.type === "ready");
    await call.until((frame) => frame.type === "transcript" && frame.who === "bot");
    speak(call);
    const words = await call.until((frame) => frame.about === "words");
    call.send({ type: "request", id: words.id, run: true });
    // the bot asks to do something, aloud; the person says yes
    await expect.poll(() => w.vendor.said.at(-1)).toBe("I want to close a ticket. Allow once, or deny?");
    speak(call);
    // the yes is no new request: the line is shown what the card asks to run and the request it belongs to, never the words said
    const operation = await call.until((frame) => frame.about === "action");
    expect(operation).toEqual({ type: "request", id: expect.any(String), about: "action", kind: "act", name: "mcp__tickets__close_ticket", summary: "Close ticket 4521", request: "q1" });
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(w.responded).toEqual([]);
    call.send({ type: "request", id: operation.id, run: true, say: "Thanks, you’re verified." });
    await expect.poll(() => w.responded).toEqual([{ requestId: "q1", behavior: "allow" }]);
    await expect.poll(() => w.vendor.said.slice(-2)).toEqual(["Thanks, you’re verified.", "Closed."]);
    expect(call.frames.filter((frame) => frame.about === "words")).toHaveLength(1);
    call.send({ type: "hangup" });
    await call.closed;
  });

  it("a line that does not say it checks before an operation is shown the words alone, and checks each one as before", async () => {
    const w = await world({ shown: true });
    for (const v of [undefined, 1, "2"]) {
      const call = await line(w.port, w.ticket("pr_cal")) as Line;
      call.send({ type: "start", bot: "bot_realtime", language: "en", checks: true, identifiedBy: "attested", ...(v === undefined ? {} : { v }) });
      const ready = await call.until((frame) => frame.type === "ready");
      expect(ready).not.toHaveProperty("v");
      await call.until((frame) => frame.type === "transcript" && frame.who === "bot");
      speak(call);
      // the frame of before, with no word of what it is about: that line checks it
      expect(await call.until((frame) => frame.type === "request")).toEqual({ type: "request", id: expect.any(String), text: "call me back at noon" });
      // and no operation is shown to a line that would take it for one more request
      expect(callLineOnThread("thread_bot_realtime")).toBe(false);
      expect(await callLineAllows({ callId: ready.callId as string, request: "m-1" }, { tool: "mcp__tickets__close_ticket" })).toBe(true);
      expect(call.frames.filter((frame) => "about" in frame)).toEqual([]);
      call.send({ type: "hangup" });
      await call.closed;
    }
    expect(w.asked).toEqual([]);
  });

  /** A call this server carried for Cal and his bot, over: the id it gave that part of the call. */
  async function carried(w: World): Promise<string> {
    const call = await line(w.port, w.ticket("pr_cal")) as Line;
    call.send({ type: "start", bot: "bot_realtime", language: "en", checks: true, identifiedBy: "attested", v: 2 });
    const callId = (await call.until((frame) => frame.type === "ready")).callId as string;
    call.send({ type: "hangup" });
    await call.closed;
    return callId;
  }

  it("the summary of a call is written by the model the call ran on, for the person who was on it, from what the call kept", async () => {
    const written: Array<{ call: SummaryCall; prompt: string }> = [];
    const w = await world({ botText: async (call, prompt) => { written.push({ call, prompt }); return "  Cal asked to be called back at noon.  "; } });
    const callId = await carried(w);
    const opened = w.vendor.opened.length;
    const ask = await line(w.port, w.ticket("pr_cal")) as Line;
    ask.send({ type: "summary", bot: "bot_realtime", calls: [callId], v: 2, instruction: "Summarize this call in one sentence.", text: "user: call me back at noon\nagent: I will." });
    expect(await ask.until((frame) => frame.type === "summary" || frame.type === "refused")).toEqual({ type: "summary", text: "Cal asked to be called back at noon." });
    await ask.closed;
    // the caller, the call's own conversation and the model its turns ran on, as the call resolved them
    expect(written).toEqual([{
      call: { botId: "bot_realtime", threadId: "thread_bot_realtime", speaker: { principalId: "pr_cal", sub: "sub-pr_cal" }, model: { instanceId: "engine-of-bot_realtime", model: "call-model" } },
      prompt: "Summarize this call in one sentence.\n\nTranscript:\nuser: call me back at noon\nagent: I will.",
    }]);
    // no voice was opened and no turn was run for it: the call's model wrote it and nothing else was asked
    expect(w.vendor.opened).toHaveLength(opened);
    expect(w.asked).toEqual([]);
    expect(w.released).toEqual(["pr_cal", "pr_cal"]);
    // a summary that names no call this server carried for that person and that bot is not written:
    // nothing is resolved from the bot's settings of the moment in its place
    const others = await carried(w);
    for (const calls of [undefined, [], ["no-such-call"], "not-a-list"]) {
      const none = await line(w.port, w.ticket("pr_cal")) as Line;
      none.send({ type: "summary", bot: "bot_realtime", ...(calls === undefined ? {} : { calls }), instruction: "Summarize.", text: "user: hello" });
      expect(await none.until((frame) => frame.type === "summary" || frame.type === "refused"), JSON.stringify(calls)).toEqual({ type: "refused", code: "no_summary" });
    }
    // Cal's call names nothing for another bot of his, nor for another person
    const auto = await line(w.port, w.ticket("pr_cal")) as Line;
    auto.send({ type: "summary", bot: "bot_auto", calls: [others], instruction: "Summarize.", text: "user: hello" });
    expect(await auto.until((frame) => frame.type === "summary" || frame.type === "refused")).toEqual({ type: "refused", code: "no_summary" });
    // another person's bot is hidden as for a call, and its model is not asked
    const other = await line(w.port, w.ticket("pr_cal")) as Line;
    other.send({ type: "summary", bot: "bot_computer", calls: [others], instruction: "Summarize.", text: "user: hello" });
    expect(await other.until((frame) => frame.type === "summary" || frame.type === "refused")).toEqual({ type: "refused", code: "no_such_bot" });
    // nothing to summarize, or nothing to say how: refused, the model not asked
    for (const empty of [{ instruction: "Summarize.", text: "  " }, { instruction: "", text: "user: hello" }, { text: 7 }]) {
      const none = await line(w.port, w.ticket("pr_cal")) as Line;
      none.send({ type: "summary", bot: "bot_realtime", calls: [callId], ...empty });
      expect(await none.until((frame) => frame.type === "summary" || frame.type === "refused")).toEqual({ type: "refused", code: "no_summary" });
    }
    expect(written).toHaveLength(1);
  });

  it("a call's model that writes no summary is a refusal: the line writes its plain line, and no other model is asked", async () => {
    const outcomes: Array<() => Promise<string | null>> = [
      async () => null,
      async () => "   ",
      async () => { throw new Error("the engine is down"); },
      () => new Promise(() => {}),
    ];
    for (const outcome of outcomes) {
      const w = await world({ botText: outcome, summaryMs: 150 });
      const callId = await carried(w);
      const opened = w.vendor.opened.length;
      const ask = await line(w.port, w.ticket("pr_cal")) as Line;
      ask.send({ type: "summary", bot: "bot_realtime", calls: [callId], instruction: "Summarize.", text: "user: hello" });
      expect(await ask.until((frame) => frame.type === "summary" || frame.type === "refused")).toEqual({ type: "refused", code: "no_summary" });
      expect(w.vendor.opened).toHaveLength(opened);
    }
    // a server with no such call for its bots (none is given): the same refusal
    const w = await world();
    const callId = await carried(w);
    const ask = await line(w.port, w.ticket("pr_cal")) as Line;
    ask.send({ type: "summary", bot: "bot_realtime", calls: [callId], instruction: "Summarize.", text: "user: hello" });
    expect(await ask.until((frame) => frame.type === "summary" || frame.type === "refused")).toEqual({ type: "refused", code: "no_summary" });
  });

  it("a voice slow to show is refused in time and noted, never left to the line's own wait", async () => {
    // the person's sources do not answer (a computer waking up, a server slow to list)
    const w = await world({ hold: new Promise(() => {}), answerMs: 300 });
    const started = Date.now();
    const call = await line(w.port, w.ticket("pr_ada")) as Line;
    call.send({ type: "start", checks: true, identifiedBy: "attested", bot: "bot_computer" });
    expect(await call.until((frame) => frame.type === "refused")).toEqual({ type: "refused", code: "voice_unreachable" });
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(w.notices).toEqual(["Voice: a phone call was left to the phone line's own voice after This computer (not reachable)"]);
    expect(w.released).toEqual(["pr_ada"]);
  });

  it("a provider with nothing that answers for the person is noted with the app's own sentence", async () => {
    const w = await world();
    // Ben's bot names his computer, and no computer of his is connected
    const call = await line(w.port, w.ticket("pr_ben")) as Line;
    call.send({ type: "start", checks: true, identifiedBy: "attested", bot: "bot_ben", language: "en" });
    expect(await call.until((frame) => frame.type === "refused")).toEqual({ type: "refused", code: "voice_unreachable" });
    expect(w.notices).toEqual(["Voice: a phone call was left to the phone line's own voice after This computer (not reachable). The selected provider is not reachable. Check its connection."]);
    // Ada's computer was never asked for him
    expect(w.computer.said).toEqual([]);
  });

  it("a ticket opens only its own person's bots, and only a real, unexpired ticket opens anything", async () => {
    const w = await world();
    // Ada's ticket on Ben's bot: the app's own check hides it
    const other = await line(w.port, w.ticket("pr_ada")) as Line;
    other.send({ type: "start", checks: true, identifiedBy: "attested", bot: "bot_ben" });
    expect(await other.until((frame) => frame.type === "refused")).toEqual({ type: "refused", code: "no_such_bot" });
    expect(w.asked).toEqual([]);
    // a forged ticket, and one cut short, never reach the socket
    const real = w.ticket("pr_ada");
    expect(await line(w.port, `${real.slice(0, -2)}xx`)).toBe(401);
    expect(await line(w.port, real.split(".")[0]!)).toBe(401);
    expect(w.voice.personOf(real)).toBe("pr_ada");
    // Changed with the review of the bridge: the offer no longer reads what answered a moment before
    // (a chain that came late or a computer asleep hid the bridge and the line's own voice answered
    // with no word); the socket decides. A ticket names its own person, and a person who is turned
    // off gets none.
    expect(w.voice.personOf(w.voice.offer("pr_cal")!.ticket)).toBe("pr_cal");
    expect(w.voice.offer("pr_off")).toBeUndefined();
    // Cal's ticket on Ada's bot: hidden the same way, and her computer is not asked
    const cal = await line(w.port, w.ticket("pr_cal")) as Line;
    cal.send({ type: "start", checks: true, identifiedBy: "attested", bot: "bot_computer" });
    expect(await cal.until((frame) => frame.type === "refused")).toEqual({ type: "refused", code: "no_such_bot" });
    expect(w.computer.said).toEqual([]);
  });

  it("a ticket past its time opens nothing", () => {
    let at = 1_000_000;
    const voice = createPhoneCallVoice({ voice: { realtime: {} } as unknown as VoiceModeDeps, speakerOf: (principalId) => ({ principalId }), personAuth: () => null, now: () => at });
    const { ticket, expires_in } = voice.offer("pr_ada")!;
    expect(expires_in).toBe(120);
    expect(voice.personOf(ticket)).toBe("pr_ada");
    at += 120_001;
    expect(voice.personOf(ticket)).toBeNull();
  });
});
