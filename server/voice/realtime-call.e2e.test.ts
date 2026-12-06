import { afterEach, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { closeSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WebSocket, WebSocketServer, type WebSocket as WsSocket } from "ws";

import { launchVerificationServer, verificationServerArgs, verificationServerEnvironment } from "../../scripts/control-omb.ts";
import { waitForExit } from "../testing/cleanup.ts";
import { openRealtimeSocket } from "../tts/grok.ts";
import { RealtimeCallBridge } from "./realtime-call.ts";
import { realtimeWork } from "./realtime-call-host.ts";
import type { Message, StoreChange } from "../store.ts";

/** The fake voice model's own pause before it speaks (xAI's is a few hundred ms). */
const VOICE_FIRST_AUDIO_MS = 180;
/** The fake bot's turn for a request that needs its tools. */
const ENGINE_TURN_MS = 400;
const CHUNK = Buffer.alloc(4_800, 7).toString("base64"); // 100 ms of 24 kHz PCM16

interface FakeXai {
  url: string;
  sessions: Array<Record<string, any>>;
  spoken: string[];
  stop(): Promise<void>;
}

/** Server VAD on loopback: a voiced frame (any non-zero byte) starts speech,
 * three silent frames after it end it. */
async function fakeXai(transcripts: string[], options: { key?: string } = {}): Promise<FakeXai> {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  const sessions: Array<Record<string, any>> = [];
  const spoken: string[] = [];
  server.on("connection", (socket: WsSocket, request) => {
    if (options.key && request.headers.authorization !== `Bearer ${options.key}`) {
      socket.close(4001);
      return;
    }
    let speaking = false;
    let quiet = 0;
    let response = 0;
    let streaming: ReturnType<typeof setInterval> | null = null;
    const send = (event: Record<string, unknown>) => socket.send(JSON.stringify(event));
    const speak = (afterMs: number, chunks = 5) => {
      const id = `resp_${++response}`;
      setTimeout(() => {
        send({ type: "response.created", response: { id } });
        let sent = 0;
        streaming = setInterval(() => {
          if (sent++ >= chunks) {
            clearInterval(streaming!);
            streaming = null;
            send({ type: "response.done", response: { id, status: "completed" } });
            return;
          }
          send({ type: "response.output_audio.delta", response_id: id, delta: CHUNK });
        }, 20);
      }, afterMs);
    };
    socket.on("message", (raw) => {
      const event = JSON.parse(String(raw)) as Record<string, any>;
      if (event.type === "session.update") {
        sessions.push(event.session);
        send({ type: "session.updated", session: {} });
        return;
      }
      if (event.item?.type === "force_message") {
        spoken.push(event.item.content[0].text);
        speak(VOICE_FIRST_AUDIO_MS, 30);
        return;
      }
      if (event.type !== "input_audio_buffer.append") return;
      const voiced = Buffer.from(String(event.audio), "base64").some((byte) => byte !== 0);
      if (voiced && !speaking) {
        speaking = true;
        quiet = 0;
        // the voice is cut by the person (server VAD interrupts its own response)
        if (streaming) { clearInterval(streaming); streaming = null; }
        send({ type: "input_audio_buffer.speech_started" });
        return;
      }
      if (!voiced && speaking && ++quiet >= 3) {
        speaking = false;
        send({ type: "input_audio_buffer.speech_stopped" });
        const words = transcripts.shift() ?? "";
        send({ type: "conversation.item.input_audio_transcription.completed", item_id: `item_${transcripts.length}`, transcript: words });

      }
    });
  });
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  const { port } = server.address() as { port: number };
  return {
    url: `ws://127.0.0.1:${port}/v1/realtime`,
    sessions,
    spoken,
    stop: () => new Promise((resolve) => { for (const client of server.clients) client.terminate(); server.close(() => resolve()); }),
  };
}

/** The fake engine: a request sent to the thread gets the bot's answer after ENGINE_TURN_MS. */
function fakeBot() {
  const listeners = new Set<(change: StoreChange) => void>();
  const sent: string[] = [];
  const work = realtimeWork({
    onChange: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    threadId: "t1",
    send: async (text) => {
      sent.push(text);
      setTimeout(() => {
        const message = { id: `a${sent.length}`, at: Date.now(), role: "bot", kind: "text", text: "The latest mail is from Ada, unread, about the two server windows tonight.", turnTerminal: true, requestMessageId: `u${sent.length}` } as Message;
        for (const listener of listeners) listener({ type: "message", threadId: "t1", message });
      }, ENGINE_TURN_MS);
      return { messageId: `u${sent.length}` };
    },
    answer: async () => true,
    busy: () => false,
    timeoutMs: 10_000,
  });
  return { work, sent };
}

const voiced = () => new Uint8Array(960).fill(9);
const silent = () => new Uint8Array(960);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const step of cleanup.reverse()) await step();
  cleanup = [];
});

async function call(transcripts: string[]) {
  const xai = await fakeXai(transcripts, { key: "xai-test" });
  cleanup.push(() => xai.stop());
  const bot = fakeBot();
  const frames: Array<Record<string, any>> = [];
  const audio: Array<{ at: number; bytes: number }> = [];
  const bridge = new RealtimeCallBridge({
    openUpstream: () => openRealtimeSocket("xai-test", xai.url),
    sendText: (frame) => frames.push({ ...frame, at: Date.now() }),
    sendBinary: (pcm) => audio.push({ at: Date.now(), bytes: pcm.byteLength }),
    closePage: () => {},
    work: bot.work,
    respond: async () => true,
    log: () => {},
  });
  cleanup.push(() => bridge.end("person"));
  bridge.start();
  expect(await bridge.ready).toBe(true);
  /** the person says something: voiced frames, then the silence that ends the turn */
  const say = async () => {
    for (let i = 0; i < 5; i++) bridge.audio(voiced());
    for (let i = 0; i < 4; i++) bridge.audio(silent());
    await wait(10);
  };
  return { xai, bot, bridge, frames, audio, say };
}

describe("a realtime voice call (fake xAI, fake engine)", () => {
  it("sends small talk as one engine turn before speaking its answer", async () => {
    const { bridge, bot, frames, say, xai } = await call(["Are you there?"]);
    expect(xai.sessions[0]?.turn_detection).toMatchObject({ type: "server_vad", create_response: false });
    await say();
    expect(bot.sent).toEqual(["Are you there?"]);
    expect(frames.some((frame) => frame.type === "speaking")).toBe(false);
    await expect.poll(() => frames.some((frame) => frame.type === "first-audio"), { timeout: 2_000 }).toBe(true);
    expect(bridge.stats.works).toBe(1);
    expect(bridge.stats.answers).toBe(1);
  });

  it("a barge-in cuts the answer: nothing of it plays after the person speaks", async () => {
    const { frames, audio, say, bridge } = await call(["Tell me a long story", "Stop, what time is it?"]);
    await say();
    await wait(ENGINE_TURN_MS + VOICE_FIRST_AUDIO_MS + 120);
    expect(audio.length).toBeGreaterThan(0);
    // the person talks over it
    bridge.audio(voiced());
    await wait(30);
    const cutAt = frames.filter((frame) => frame.type === "clear").at(-1)?.at;
    expect(cutAt).toBeDefined();
    const countAtCut = audio.filter((chunk) => chunk.at <= cutAt!).length;
    await wait(150);
    const firstResponse = frames.find((frame) => frame.type === "speaking")?.responseId;
    // only the next answer may play, never the rest of the cut one
    const late = audio.filter((chunk) => chunk.at > cutAt!);
    expect(late.length).toBe(0);
    expect(countAtCut).toBeGreaterThan(0);
    expect(firstResponse).toBe("resp_1");
    for (let i = 0; i < 4; i++) bridge.audio(silent());
    await wait(ENGINE_TURN_MS + VOICE_FIRST_AUDIO_MS + 120);
    expect(frames.filter((frame) => frame.type === "speaking").map((frame) => frame.responseId)).toEqual(["resp_1", "resp_2"]);
  });

  it("a refused key is said as one: the call can name it", async () => {
    const xai = await fakeXai([], { key: "the-right-key" });
    cleanup.push(() => xai.stop());
    const bridge = new RealtimeCallBridge({
      openUpstream: () => openRealtimeSocket("a-wrong-key", xai.url),
      sendText: () => {}, sendBinary: () => {}, closePage: () => {},
      work: async () => ({ kind: "timeout" }), respond: async () => true, log: () => {},
    });
    bridge.start();
    expect(await bridge.ready).toBe(false);
  });
});

it("speaks the conversation engine's reply with the bot's persona, rules and memory", async () => {
  const transcript = "Are you there?";
  const answer = "Nimbus here. Lantern lit. The silver moth is in the east tower.";
  const soul = "I am Nimbus, a moonlit archivist.";
  const rule = "When asked if you are there, reply with Lantern lit.";
  const earlierMemory = "The silver moth is in the west tower.";
  const memory = "The silver moth is in the east tower.";
  const voice = "Ara";
  const followup = "Where is the silver moth now?";
  const xai = await fakeXai([transcript, followup], { key: "fixture-voice" });
  cleanup.push(() => xai.stop());
  const fixture = await launchVerificationServer({});
  cleanup.push(() => fixture.close());
  const { dataDir, logPath, url } = fixture.info;
  await waitForExit(fixture.child, { signal: "SIGTERM" });
  const config = join(dataDir, "config.json");
  writeFileSync(config, JSON.stringify({ ...JSON.parse(readFileSync(config, "utf8")), xai: { key: "fixture-voice" } }));
  // Restart the isolated fixture with a loopback voice endpoint. Other
  // verification servers inherit their existing environment.
  const env = {
    ...verificationServerEnvironment({ FAKE_CLAUDE_REPLIES: JSON.stringify([answer, answer, answer]) }, dataDir, Number(new URL(url).port)),
    SAGAX_XAI_REALTIME_URL: xai.url,
  };
  const log = openSync(logPath, "a", 0o600);
  const server = spawn(process.execPath, verificationServerArgs(env), { env, stdio: ["ignore", log, log] });
  closeSync(log);
  cleanup.push(() => waitForExit(server, { signal: "SIGTERM" }));
  await expect.poll(async () => {
    try { return (await fetch(url + "/api/health", { signal: AbortSignal.timeout(1_000) })).ok; } catch { return false; }
  }, { timeout: 20_000 }).toBe(true);
  const api = async <T = unknown>(method: string, path: string, status: number, body?: unknown): Promise<T> => {
    const response = await fetch(url + path, {
      method, headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const value = await response.json();
    expect(response.status, JSON.stringify(value)).toBe(status);
    return value as T;
  };
  const { bot } = await api<{ bot: { id: string; threadId: string } }>("POST", "/api/bots", 201, { name: "Nimbus", settings: { soul } });
  const botPath = `/api/bots/${bot.id}`;
  await api("POST", `${botPath}/rules/sets`, 201, { name: "Lantern rule", text: rule });
  await api("PUT", `${botPath}/memory`, 200, { text: earlierMemory });
  await api("POST", `${botPath}/messages`, 202, { threadId: bot.threadId, text: "The blue lantern was repaired yesterday." });
  const messages = async () => (await api<{ messages: Message[] }>("GET", `/api/threads/${bot.threadId}/messages`, 200)).messages;
  await expect.poll(async () => (await messages()).some((m) => m.turnTerminal), { timeout: 20_000 }).toBe(true);
  const dump = () => JSON.parse(readFileSync(fixture.fixtureDumpPath, "utf8"));
  const written = dump();
  const socket = new WebSocket(
    `${url.replace("http", "ws")}${botPath}/voice/realtime?threadId=${bot.threadId}&voice=${voice}`,
    { origin: url },
  );
  cleanup.push(() => socket.terminate());
  const frames: string[] = [];
  let audioBytes = 0;
  socket.on("message", (data, binary) => {
    if (binary) audioBytes += (data as Buffer).byteLength;
    else frames.push(JSON.parse(String(data)).type);
  });
  await expect.poll(() => frames, { timeout: 8_000 }).toContain("ready");
  const say = () => {
    socket.send(voiced());
    for (let i = 0; i < 3; i++) socket.send(silent());
  };
  say();
  await expect.poll(() => xai.spoken, { timeout: 20_000 }).toEqual([answer]);
  await expect.poll(() => audioBytes).toBeGreaterThan(0);
  const call = dump();
  for (const text of [soul, rule]) {
    expect(written.systemPrompt.includes(text), `Written turn is missing: ${text}`).toBe(true);
    expect(call.systemPrompt.includes(text), `Spoken turn is missing: ${text}`).toBe(true);
  }
  expect(written.systemPrompt.includes(earlierMemory)).toBe(true);
  expect(call.cwd).toBe(written.cwd);
  const model = (turn: { argv: string[] }) => turn.argv[turn.argv.indexOf("--model") + 1];
  expect(model(call)).toBe(model(written));
  expect(`${call.systemPrompt} ${JSON.stringify(call.prompt)}`.includes("You are on a live phone call")).toBe(true);
  expect(call.mcpConfig?.mcpServers?.agents).toBeDefined();
  expect(xai.sessions[0]?.voice).toBe(voice);
  expect(JSON.stringify(xai.sessions)).not.toContain(rule);
  const line = (await messages()).find((m) => m.role === "user" && m.text === transcript);
  expect(line).toMatchObject({ via: "call", callId: expect.any(String), voiceCall: { callId: expect.any(String) } });
  await api("PUT", `${botPath}/memory`, 200, { text: memory });
  say();
  await expect.poll(() => xai.spoken, { timeout: 20_000 }).toEqual([answer, answer]);
  const updated = dump();
  expect(`${updated.systemPrompt} ${JSON.stringify(updated.prompt)}`.includes(memory)).toBe(true);
}, 90_000);
