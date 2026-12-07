// A call's voice made on the person's computer, end to end over real
// sockets (M-20261207-025): the page's POST /voice/stream on the server, the
// server's desktop-model proxy, the desktop bridge's job and its chunk
// route, the desktop's relay (electron/local-models.mjs), and a loopback
// speech server that makes its audio slowly, one block every 100 ms. The
// call hears the first block while the rest is still being made; a desktop
// app from before the relay, or a server that does not ask for it, keeps
// the whole answer in one body; a person who speaks over the voice stops
// the relay and the computer's request.
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { executeLocalModel } from "../../electron/local-models.mjs";
import { json, readBody } from "../harness/http.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import type { SessionRecord } from "../auth/sessions.ts";
import { PASS, type RouteContext } from "../routes/table.ts";
import { createVoiceModeRoutes } from "../voice/voice-mode.ts";
import { DesktopBridges } from "./desktop-bridge.ts";
import { DesktopLocalModels } from "./desktop-local-models.ts";
import { desktopModelApiKey, withDesktopModelPerson } from "./desktop-model-grant.ts";

const PERSON = "pr_owner";
const SESSION = "fixture-session";
const SECRET = "b".repeat(64);
const ENDPOINT = "desk8002";
/** 100 ms of 24 kHz 16-bit mono audio per block, a block every 100 ms */
const BLOCK = 4_800;
const BLOCKS = 6;
const BLOCK_MS = 100;

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise<void>((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); }));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** The person's local speech server: its voice list, and audio made one block every 100 ms. */
async function slowSpeechServer() {
  const seen = { voices: 0, speech: [] as Array<{ blocksAt: number[]; closedEarly: boolean; closedAt?: number }> };
  const origin = await listen(createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      if (req.url === "/v1/voices") {
        seen.voices += 1;
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ voices: ["warm"], default: "warm" }));
        return;
      }
      if (req.url !== "/v1/audio/speech") { res.writeHead(404).end(); return; }
      const row = { blocksAt: [] as number[], closedEarly: false, closedAt: undefined as number | undefined };
      seen.speech.push(row);
      res.on("close", () => {
        if (res.writableFinished) return;
        row.closedEarly = true;
        row.closedAt = performance.now();
      });
      res.writeHead(200, { "content-type": "audio/pcm" });
      const block = (index: number) => {
        if (res.destroyed) return;
        row.blocksAt.push(performance.now());
        const samples = Buffer.alloc(BLOCK);
        samples.fill(index + 1);
        if (index + 1 < BLOCKS) {
          res.write(samples);
          setTimeout(() => block(index + 1), BLOCK_MS);
        } else res.end(samples);
      };
      setTimeout(() => block(0), 20);
    });
  }));
  return { seen, base: `${origin}/v1` };
}

/**
 * The organization server (bridge, desktop-model proxy, voice routes) and
 * the person's desktop app, which takes each job as the bridge loop does
 * (electron/desktop-bridge-local-tasks.mjs: a lease every 2 s, chunks over
 * the progress route). `relays: false` is an app from before the speech
 * relay: it ignores the server's ask and answers whole.
 */
async function call(speechBase: string, relays: boolean) {
  const dir = mkdtempSync(join(tmpdir(), "desktop-speech-stream-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const bridge = new DesktopBridges((session) => (session === SESSION ? PERSON : null));
  cleanups.push(() => bridge.close());
  const id = randomUUID();
  bridge.register({ id, name: "Test desktop", platform: "darwin", attachmentsDir: "/tmp",
    capabilities: { shell: false, browser: false, files: false, fetch: false, computer: false, localVm: false, localModels: true, localMedia: true, localChatStream: true } }, SESSION, SECRET);
  const proxy = new DesktopLocalModels(dir, bridge);
  cleanups.push(() => proxy.close());
  await proxy.listen();
  expect(proxy.publish(PERSON, { endpoints: [{ id: ENDPOINT, label: "Speech", models: ["speech-1"], details: [{ id: "speech-1", capabilities: ["audio.speech"] }] }] }, id).ok).toBe(true);
  const computer = proxy.mediaEndpoints(PERSON)[0]!.baseUrl;

  // the desktop app's loop
  const jobs: Array<{ operation: Record<string, unknown>; result?: unknown }> = [];
  let stopped = false;
  cleanups.push(() => { stopped = true; });
  void (async () => {
    while (!stopped) {
      const job = await bridge.poll(id, SESSION, SECRET, 200).catch(() => null);
      if (!job) continue;
      const row: (typeof jobs)[number] = { operation: job.operation as Record<string, unknown> };
      jobs.push(row);
      void (async () => {
        const abort = new AbortController();
        const lease = setInterval(() => { if (!bridge.liveJob(id, SESSION, SECRET, job.id)) abort.abort(); }, 2_000);
        const operation = relays ? job.operation : { ...job.operation, arguments: undefined };
        const postChunk = async (chunk: { offset: number; status: number; data: string }) => {
          abort.signal.throwIfAborted();
          if (!await bridge.localModelChunk(id, SESSION, SECRET, job.id, chunk)) throw new Error("The local chat stream is no longer active.");
        };
        try {
          row.result = await executeLocalModel(operation, () => speechBase, fetch, abort.signal, () => false, () => null, postChunk);
        } catch (error) {
          row.result = { isError: true, content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }] };
        } finally {
          clearInterval(lease);
        }
        try { bridge.complete(id, SESSION, SECRET, job.id, row.result); } catch { /* the job ended first */ }
      })();
    }
  })();

  // the voice routes, with the person's computer as the call's voice
  const auth: RequestAuth = {
    kind: "session", via: "cookie", scopes: ["client"],
    session: { id: "s-owner", label: "web", scopes: ["client"], createdAt: 1, lastSeenAt: 1, principalId: PERSON } as SessionRecord,
  };
  const notices: string[] = [];
  const route = createVoiceModeRoutes({
    organization: false,
    speaker: () => ({ principalId: PERSON }),
    target: (_auth, botId, threadId) => ({ botId, botName: "Quasar", threadId: threadId ?? "t-1" }),
    serverKey: () => undefined,
    hasOwnKey: () => false,
    resolveOwnKey: async () => ({ ok: false, error: "no_key" }),
    // no xAI key here: the computer is the call's only voice
    xai: { listVoices: async () => [], synthesize: async () => { throw new Error("no xAI"); }, transcribe: async () => { throw new Error("no xAI"); } },
    mediaSourcesFor: async (_person, use) => (use === "speech"
      ? [{ id: "computer", label: "This computer", baseUrl: computer, model: "speech-1", payer: "computer" as const, key: grant() }]
      : []),
    utterances: (text) => [text],
    recordUsage: () => {},
    log: () => {},
    notice: (_thread, line) => { notices.push(line); },
  });
  const origin = await listen(createServer((req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const ctx = { req, res, url, path: url.pathname, method: req.method ?? "GET", auth, json, readBody } as RouteContext;
    void Promise.resolve(route(ctx)).then((answered) => { if (answered === PASS && !res.headersSent) json(res, 404, { error: "not found" }); });
  }));
  const speak = (text: string, signal?: AbortSignal) => fetch(`${origin}/api/bots/b-quasar/voice/stream`, {
    method: "POST", headers: { "content-type": "application/json" }, signal,
    body: JSON.stringify({ text, tts: "computer", voice: "warm", language: "en", threadId: "t-1" }),
  });
  return { bridge, jobs, notices, speak, busy: () => bridge.status(PERSON)[0]?.busy === true };
}

function grant(): string {
  let token = "";
  withDesktopModelPerson(PERSON, () => { token = desktopModelApiKey(); });
  return token;
}

/** The sentence's audio as the page reads it: when its first bytes came, and all of them. */
async function hear(response: Response): Promise<{ firstAt: number; bytes: Buffer }> {
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("audio/pcm");
  expect(response.headers.get("x-voice-sample-rate")).toBe("24000");
  const chunks: Buffer[] = [];
  let firstAt = 0;
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    firstAt ||= performance.now();
    chunks.push(Buffer.from(chunk));
  }
  return { firstAt, bytes: Buffer.concat(chunks) };
}

const whole = Buffer.concat(Array.from({ length: BLOCKS }, (_, index) => Buffer.alloc(BLOCK, index + 1)));

async function until(what: string, check: () => boolean, ms = 3_000): Promise<void> {
  for (const end = performance.now() + ms; !check();) {
    if (performance.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe("a call's voice from the person's computer, through the desktop bridge", () => {
  it("is heard from the computer's first block, not after its last one", async () => {
    const speech = await slowSpeechServer();
    const { jobs, notices, speak } = await call(speech.base, true);
    const heard = await hear(await speak("Sure, I can look at that right now."));
    const made = speech.seen.speech[0]!;
    // the server asked the computer to stream it, and the computer did
    const job = jobs.find((row) => row.operation.http_path === "/audio/speech")!;
    expect(job.operation.arguments).toEqual({ streamResponse: true });
    expect(job.result).toEqual({ localModel: { streamBytes: whole.length } });
    expect(heard.bytes.equals(whole)).toBe(true);
    // heard within 150 ms of the first block, while the computer still makes the rest
    expect(heard.firstAt - made.blocksAt[0]!).toBeLessThan(150);
    expect(heard.firstAt).toBeLessThan(made.blocksAt.at(-1)!);
    expect(notices.some((line) => /This computer voice gave the first audio of a sentence/.test(line))).toBe(true);
  });

  it("from a desktop app that predates the relay: the same audio in one body, after the last block", async () => {
    const speech = await slowSpeechServer();
    const { jobs, speak } = await call(speech.base, false);
    const heard = await hear(await speak("Sure, I can look at that right now."));
    const made = speech.seen.speech[0]!;
    const job = jobs.find((row) => row.operation.http_path === "/audio/speech")!;
    expect(job.result).toMatchObject({ localModel: { status: 200, contentType: "audio/pcm", bodyBase64: whole.toString("base64") } });
    expect(heard.bytes.equals(whole)).toBe(true);
    expect(heard.firstAt).toBeGreaterThanOrEqual(made.blocksAt.at(-1)!);
  });

  it("checks the call's voice on the computer's list once, not before each sentence", async () => {
    const speech = await slowSpeechServer();
    const { speak } = await call(speech.base, true);
    for (const text of ["One.", "Two.", "Three."]) await hear(await speak(text));
    expect(speech.seen.speech).toHaveLength(3);
    expect(speech.seen.voices).toBe(1);
  });

  it("stops the relay and the computer's request when the person speaks over the voice", async () => {
    const speech = await slowSpeechServer();
    const { speak, busy } = await call(speech.base, true);
    const cut = new AbortController();
    const response = await speak("A long answer that the person cuts.", cut.signal);
    const reader = response.body!.getReader();
    expect((await reader.read()).value!.byteLength).toBeGreaterThan(0);
    const cutAt = performance.now();
    cut.abort();
    await reader.cancel().catch(() => {});
    const made = speech.seen.speech[0]!;
    // the computer's request closes at its next block, long before the 2 s lease would notice
    await until("the computer's request closed", () => made.closedEarly);
    expect(made.closedAt! - cutAt).toBeLessThan(BLOCK_MS * 3);
    expect(made.blocksAt.length).toBeLessThan(BLOCKS);
    // and the bridge keeps no job for it
    await until("the bridge job ended", () => !busy());
  });
});
