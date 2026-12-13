// The audio bridge of a phone call, proven without a phone: generated
// mu-law frames go in as the line sends them, the bot's own speech and
// hearing providers answer on loopback ports, and mu-law frames come back.
// One bot per provider in this one file: each call takes ITS bot's settings.
import { createServer, ServerResponse, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { afterEach, describe, expect, it } from "vitest";

import type { CatalogInstance } from "../../shared/provider-catalog.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { createMediaSourcesFor } from "../media/provider-sources.ts";
import { bytesOfPcm16, loudness, muLawToPcm16, pcm16ToMuLaw, PHONE_SAMPLE_RATE } from "./phone-audio.ts";
import { CALL_VOICE_PATH, createPhoneCallVoice } from "./phone-call-voice.ts";
import type { RealtimeWorkResult } from "./realtime-call.ts";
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
  /** what each bot's own turn was asked, by bot */
  asked: Array<{ botId: string; person: string; request: string }>;
  notices: string[];
  usage: Array<{ model: string; provider?: string }>;
  released: string[];
  ticket(person: string, provider?: string): string;
}

/** Ada owns three bots, one per provider; Ben owns one. The declared server
 * and the computer are two loopback speech servers; `gone` answers nothing. */
async function world(): Promise<World> {
  const lab = await speechServer("what is on my calendar");
  const computer = await speechServer("read me the last note");
  const asked: World["asked"] = [];
  const notices: string[] = [];
  const usage: World["usage"] = [];
  const released: string[] = [];
  const pending = new Map<IncomingMessage, { socket: Socket; head: Buffer; release(): void }>();
  const instance = (id: string): CatalogInstance => ({
    instanceId: id, displayName: `Demo ${id}`, driverKind: "openai-compat", snapshot: { state: "available" },
    models: { options: [], uses: { speech: ["narrator"], transcription: ["listener"] } }, providerAccount: { serverId: id },
  });
  const owners: Record<string, string> = { bot_server: "pr_ada", bot_computer: "pr_ada", bot_vendor: "pr_ada", bot_gone: "pr_ada", bot_ben: "pr_ben" };
  const personOf = (auth: RequestAuth) => (auth.kind === "session" ? auth.session.principalId ?? "" : "");
  const deps = {
    organization: true,
    speaker: () => null,
    target: (auth: RequestAuth, botId: string) => (owners[botId] === personOf(auth)
      ? { botId, botName: `Nimbus ${botId.slice(4)}`, threadId: `thread_${botId}` }
      : { status: 404, error: "no such bot" }),
    serverKey: () => undefined,
    hasOwnKey: () => false,
    resolveOwnKey: async () => ({ ok: false, error: "no_key" }),
    xai: {},
    // each bot's own settings, as Edit bot > Voice saves them for its person
    preference: (speaker: VoiceSpeaker) => (speaker.principalId === "pr_ada" ? {
      bots: {
        bot_server: { tts: "server:lab", stt: "server:lab", voices: { "server:lab": "warm" } },
        bot_computer: { tts: "computer", voices: { computer: "calm" } },
        bot_vendor: { tts: "xai", voices: { xai: "ara" } },
        bot_gone: { tts: "server:gone", stt: "server:gone" },
      },
    } : { bots: { bot_ben: { tts: "computer" } } }),
    mediaSourcesFor: createMediaSourcesFor({
      organization: true, orgMeansForMembers: () => false,
      instances: (person) => (person === "pr_ada" ? [instance("lab"), instance("gone")] : []),
      server: (id) => ({ mediaEndpoint: (use) => ({ baseUrl: id === "lab" ? lab.url : "http://127.0.0.1:9/v1", model: use === "speech" ? "narrator" : "listener", key: "demo-server-key" }) }),
      computer: (person) => (person === "pr_ada" ? [{ baseUrl: computer.url, uses: { speech: ["reader"], transcription: ["hearer"] }, desktopId: "demo-computer" }] : []),
    }),
    upgrade: (req: IncomingMessage) => pending.get(req),
    utterances: (text: string) => [text],
    recordUsage: (entry: { model: string; provider?: string }) => { usage.push({ model: entry.model, ...(entry.provider ? { provider: entry.provider } : {}) }); },
    notice: (_threadId: string, message: string) => { notices.push(message); },
    log: () => {},
    realtime: {
      openUpstream: () => { throw new Error("the vendor's realtime voice is not this bridge's"); },
      session: (target: { botId: string }, auth: RequestAuth) => ({
        work: async (request: string): Promise<RealtimeWorkResult> => {
          asked.push({ botId: target.botId, person: personOf(auth), request });
          return { kind: "answer", text: `Answer of ${target.botId}.` };
        },
        respond: async () => true,
      }),
    },
  } as unknown as VoiceModeDeps;
  const voice = createPhoneCallVoice({
    voice: deps,
    speakerOf: (principalId) => ({ principalId, sub: `sub-${principalId}` }),
    personAuth: (principalId) => ({
      auth: { kind: "session", via: "bearer", scopes: ["client"], session: { principalId } } as unknown as RequestAuth,
      release: () => { released.push(principalId); },
    }),
    firstAudioMs: 1_500,
    startMs: 1_500,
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
    port, voice, lab, computer, asked, notices, usage, released,
    ticket: (person, provider = "computer") => voice.offer(person, [{ provider, voice_keys: [{ source: "computer", auth: "api-key" }] }])!.ticket,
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

  it("a bot on a declared server: the line's mu-law is heard and answered by that server, with the bot's voice", async () => {
    const w = await world();
    const call = await line(w.port, w.ticket("pr_ada", "server:lab")) as Line;
    call.send({ type: "start", bot: "bot_server", language: "en" });
    expect(await call.until((frame) => frame.type === "ready")).toMatchObject({ provider: "server:lab", sampleRate: 8_000, encoding: "mulaw" });
    // the greeting came from that server, in that bot's voice, and reached the line as mu-law at 8 kHz
    expect(w.lab.said).toEqual([{ input: "Hi, this is Nimbus server. I’m listening.", voice: "warm", bearer: true }]);
    await expect.poll(() => call.audio().length, { timeout: 4_000 }).toBeGreaterThanOrEqual(3_000);
    expect(loudness(muLawToPcm16(call.audio()))).toBeGreaterThan(0.1);
    // the person speaks: the server hears the same sound, resampled to the adapters' rate
    speak(call);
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
    call.send({ type: "start", bot: "bot_computer", language: "fr" });
    expect(await call.until((frame) => frame.type === "ready")).toMatchObject({ provider: "computer" });
    expect(w.computer.said[0]).toEqual({ input: "Bonjour, ici Nimbus computer. Je t’écoute.", voice: "calm", bearer: true });
    speak(call);
    expect(await call.until((frame) => frame.type === "transcript" && frame.who === "bot" && frame.text === "Answer of bot_computer.")).toBeTruthy();
    // its hearing is on Auto and no vendor serves this person: the computer hears too
    expect(w.computer.heard).toHaveLength(1);
    expect(w.asked).toEqual([{ botId: "bot_computer", person: "pr_ada", request: "read me the last note" }]);
    expect(w.lab.said).toEqual([]);
    expect(w.lab.heard).toEqual([]);
    expect(w.usage).toEqual(expect.arrayContaining([{ model: "computer-tts", provider: "computer" }, { model: "computer-stt", provider: "computer" }]));
  });

  it("a bot on the vendor that speaks on the line today is not taken: its path stays", async () => {
    const w = await world();
    const call = await line(w.port, w.ticket("pr_ada")) as Line;
    call.send({ type: "start", bot: "bot_vendor" });
    expect(await call.until((frame) => frame.type === "refused")).toEqual({ type: "refused", code: "not_selected" });
    expect(await call.closed).toBe(4000);
    expect(w.lab.said.length + w.computer.said.length).toBe(0);
    // not a problem of the voice: nothing to tell the person
    expect(w.notices).toEqual([]);
    expect(w.released).toEqual(["pr_ada"]);
  });

  it("a voice that cannot be reached is refused before any audio, and the person is told once", async () => {
    const w = await world();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const call = await line(w.port, w.ticket("pr_ada", "server:gone")) as Line;
      call.send({ type: "start", bot: "bot_gone" });
      expect(await call.until((frame) => frame.type === "refused")).toEqual({ type: "refused", code: "voice_unreachable" });
      await call.closed;
      expect(call.audio().length).toBe(0);
    }
    expect(w.notices).toEqual(["Voice: voice went on with the line's realtime voice after Demo gone (not reachable)"]);
    expect(w.asked).toEqual([]);
  });

  it("a voice that gives way during the call ends the socket, so the line goes on as today, and the person is told once", async () => {
    const w = await world();
    const call = await line(w.port, w.ticket("pr_ada", "server:lab")) as Line;
    call.send({ type: "start", bot: "bot_server", language: "en" });
    await call.until((frame) => frame.type === "ready");
    w.lab.down = true;
    speak(call);
    expect(await call.until((frame) => frame.type === "ended")).toMatchObject({ by: "upstream", reason: "server" });
    await call.closed;
    expect(w.notices).toEqual(["Voice: voice went on with the line's realtime voice after Demo lab (not reachable)"]);
    expect(w.released).toEqual(["pr_ada"]);
    // the same state again: refused before any audio, and not told a second time
    const again = await line(w.port, w.ticket("pr_ada", "server:lab")) as Line;
    again.send({ type: "start", bot: "bot_server" });
    expect(await again.until((frame) => frame.type === "refused")).toEqual({ type: "refused", code: "voice_unreachable" });
    expect(w.notices).toHaveLength(1);
    // it serves again: the call is taken, and a later failure would be told again
    w.lab.down = false;
    const back = await line(w.port, w.ticket("pr_ada", "server:lab")) as Line;
    back.send({ type: "start", bot: "bot_server" });
    expect(await back.until((frame) => frame.type === "ready")).toMatchObject({ provider: "server:lab" });
  });

  it("a ticket opens only its own person's bots, and only a real, unexpired ticket opens anything", async () => {
    const w = await world();
    // Ada's ticket on Ben's bot: the app's own check hides it
    const other = await line(w.port, w.ticket("pr_ada")) as Line;
    other.send({ type: "start", bot: "bot_ben" });
    expect(await other.until((frame) => frame.type === "refused")).toEqual({ type: "refused", code: "no_such_bot" });
    expect(w.asked).toEqual([]);
    // a forged ticket, and one cut short, never reach the socket
    const real = w.ticket("pr_ada");
    expect(await line(w.port, `${real.slice(0, -2)}xx`)).toBe(401);
    expect(await line(w.port, real.split(".")[0]!)).toBe(401);
    expect(w.voice.personOf(real)).toBe("pr_ada");
    // no ticket without a provider this server reaches itself
    expect(w.voice.offer("pr_ada", [{ provider: "openai", voice_keys: [{ source: "voice-key", auth: "api-key", key: "sk-test-demo" }] }])).toBeUndefined();
    expect(w.voice.offer("pr_ada", undefined)).toBeUndefined();
  });

  it("a ticket past its time opens nothing", () => {
    let at = 1_000_000;
    const voice = createPhoneCallVoice({ voice: { realtime: {} } as unknown as VoiceModeDeps, speakerOf: (principalId) => ({ principalId }), personAuth: () => null, now: () => at });
    const { ticket, expires_in } = voice.offer("pr_ada", [{ provider: "computer", voice_keys: [] }])!;
    expect(expires_in).toBe(120);
    expect(voice.personOf(ticket)).toBe("pr_ada");
    at += 120_001;
    expect(voice.personOf(ticket)).toBeNull();
  });
});
