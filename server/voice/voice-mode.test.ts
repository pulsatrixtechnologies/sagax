import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { PassThrough, Readable } from "node:stream";

import { afterEach, describe, expect, it, vi } from "vitest";

import { announcedModels } from "../../shared/local-model-engines.ts";
import { createMediaSourcesFor } from "../media/provider-sources.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { PASS, type RouteContext } from "../routes/table.ts";
import type { SessionRecord } from "../auth/sessions.ts";
import { refusal } from "../tts/grok.ts";
import { VOICE_KEY_REFUSAL_TTL_MS } from "./voice-keys.ts";
import { catalogVoiceWord } from "../tts/catalog-voice-words.ts";
import { personWord } from "../people/person-words.ts";
import { inheritedVoicePreference } from "../../shared/voice-mode.ts";
import { audioMime, createVoiceModeRoutes, listenTranscriptFrame, requestedChoice, resolveVoiceKey, resolveVoiceKeys, VOICE_MODE_RATE, type VoiceModeDeps, type VoiceSpeaker, type VoiceUsage } from "./voice-mode.ts";

// Fake keys only. Long and distinct so a fragment would be caught too.
const ORG_KEY = "xai-ORGfake7Lm2Pq9Wz4Rt6Yb";
const OWN_KEY = "xai-OWNfake3Kd8Hs1Vn5Xc0Je";
const MINE_KEY = "xai-MINEfake9Qa2Ws4Ed6Rf8";

const ada: RequestAuth = {
  kind: "session", via: "cookie", scopes: ["client"],
  session: { id: "s-ada", label: "web", scopes: ["client"], createdAt: 1, lastSeenAt: 1, principalId: "p-ada" } as SessionRecord,
};
const service: RequestAuth = { kind: "loopback", trust: "service", scopes: ["admin", "client"] } as RequestAuth;

const WAV = (() => {
  const bytes = new Uint8Array(64);
  bytes.set([..."RIFF"].map((c) => c.charCodeAt(0)), 0);
  bytes.set([..."WAVE"].map((c) => c.charCodeAt(0)), 8);
  return bytes;
})();

interface Options extends Partial<VoiceModeDeps> {
  people?: Record<string, VoiceSpeaker>;
  ownKeys?: Record<string, string>;
}

function harness(options: Options = {}) {
  const { people = { "p-ada": { principalId: "p-ada", sub: "sub-ada" } }, ownKeys = {}, ...overrides } = options;
  const usage: VoiceUsage[] = [];
  const xai = {
    listVoices: vi.fn(async (_key: string) => [{ id: "ara", label: "Ara" }, { id: "eve", label: "Eve" }]),
    synthesize: vi.fn(async (_text: string, _voice: string | undefined, _key: string, _options: { speed?: number; language?: string }) => ({ bytes: new Uint8Array([1, 2, 3]), mime: "audio/mpeg" as const })),
    synthesizeStream: vi.fn(async (_text: string, _voice: string | undefined, _key: string, _options: { speed?: number; language?: string }) => ({
      body: new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new Uint8Array([1])); controller.close(); } }),
      sampleRate: 24_000,
    })),
    transcribe: vi.fn(async (_audio: Uint8Array, _mime: string, _key: string, _language?: string) => ({ text: "  hello bot  " })),
  };
  let clock = 1_000_000;
  const route = createVoiceModeRoutes({
    organization: true,
    speaker: (auth) => (auth.kind === "session" ? people[auth.session.principalId ?? ""] ?? { principalId: "" } : auth.kind === "loopback" && auth.trust === "service" ? null : { principalId: "p-op" }),
    target: (_auth, botId, threadId) => (botId === "b-quasar" ? { botId, botName: "Quasar", threadId: threadId ?? "t-ada", ownerPrincipalId: "p-owner" } : { status: 404, error: "no such bot" }),
    serverKey: () => ORG_KEY,
    hasOwnKey: (sub) => sub in ownKeys,
    resolveOwnKey: async (sub) => (ownKeys[sub] ? { ok: true, key: ownKeys[sub]!, fingerprint: "fp" } : { ok: false, error: "no_key" }),
    keysUrl: () => "https://perspicax.example.test/console/keys",
    xai,
    utterances: (text) => (text ? [text] : []),
    recordUsage: (entry) => { usage.push(entry); },
    now: () => clock,
    ...overrides,
  });
  const call = async (input: { method: string; path: string; auth?: RequestAuth; body?: unknown; raw?: Uint8Array; contentType?: string }) => {
    const out: { status?: number; body?: any; headers?: Record<string, string>; bytes?: Buffer } = {};
    const req = Object.assign(Readable.from(input.raw ? [Buffer.from(input.raw)] : []), {
      headers: { "content-type": input.contentType ?? "application/json", ...(input.raw ? { "content-length": String(input.raw.byteLength) } : {}) },
    });
    const res = {
      setHeader: () => {},
      headersSent: false,
      writableEnded: false,
      destroyed: false,
      writeHead(status: number, headers: Record<string, string>) { out.status = status; out.headers = headers; },
      write() {},
      flushHeaders() {},
      once() {},
      end(bytes: Buffer) { out.bytes = bytes; },
    };
    const url = new URL(`http://localhost${input.path}`);
    const ctx = {
      req, res, url, path: url.pathname, method: input.method, auth: input.auth ?? ada,
      json: (_res: unknown, status: number, body: unknown) => { out.status = status; out.body = body; },
      readBody: async () => input.body ?? {},
    } as unknown as RouteContext;
    const result = await route(ctx);
    return { ...out, passed: result === PASS };
  };
  return { call, usage, xai, route, advance: (ms: number) => { clock += ms; } };
}

function leaks(value: unknown): boolean {
  const text = JSON.stringify(value ?? "");
  for (const key of [ORG_KEY, OWN_KEY, MINE_KEY]) {
    for (let i = 4; i + 6 <= key.length; i++) if (text.includes(key.slice(i, i + 6))) return true;
  }
  return false;
}

describe("voice mode key order", () => {
  const base = { organization: true, orgMeansForMembers: () => true, serverKey: () => ORG_KEY, hasOwnKey: () => false, resolveOwnKey: async () => ({ ok: false as const, error: "no_key" as const }) };

  it("uses the speaker's own xAI key first, then the organization's", async () => {
    const own = await resolveVoiceKey({ ...base, hasOwnKey: () => true, resolveOwnKey: async () => ({ ok: true, key: OWN_KEY, fingerprint: "fp" }) }, { principalId: "p-ada", sub: "sub-ada" });
    expect(own).toEqual({ ok: true, key: OWN_KEY, via: "speaker-key", payerPrincipalId: "p-ada" });
    expect(await resolveVoiceKey(base, { principalId: "p-ada", sub: "sub-ada" })).toEqual({ ok: true, key: ORG_KEY, via: "org-key" });
  });

  it("gives the organization's key only to a person it was given to (2026-10-16)", async () => {
    const allowed = (speaker: VoiceSpeaker) => speaker.principalId === "p-ada";
    expect(await resolveVoiceKey({ ...base, serverKeyAllowed: allowed }, { principalId: "p-ada", sub: "sub-ada" })).toEqual({ ok: true, key: ORG_KEY, via: "org-key" });
    expect(await resolveVoiceKey({ ...base, serverKeyAllowed: allowed }, { principalId: "p-bob", sub: "sub-bob" })).toEqual({ ok: false, cause: "server_engine_not_allowed" });
    // their own key still serves them
    const own = await resolveVoiceKey({ ...base, serverKeyAllowed: allowed, hasOwnKey: () => true, resolveOwnKey: async () => ({ ok: true, key: OWN_KEY, fingerprint: "fp" }) }, { principalId: "p-bob", sub: "sub-bob" });
    expect(own).toMatchObject({ ok: true, via: "speaker-key" });
  });

  it("falls through to the organization when Perspicax no longer has the key", async () => {
    const out = await resolveVoiceKey({ ...base, hasOwnKey: () => true }, { principalId: "p-ada", sub: "sub-ada" });
    expect(out).toMatchObject({ ok: true, via: "org-key" });
  });

  it("refuses a disabled person and never falls back on the organization", async () => {
    expect(await resolveVoiceKey(base, { principalId: "p-ada", sub: "sub-ada", disabled: true })).toEqual({ ok: false, cause: "payer_disabled" });
    const inactive = await resolveVoiceKey({ ...base, hasOwnKey: () => true, resolveOwnKey: async () => ({ ok: false as const, error: "user_inactive" as const }) }, { principalId: "p-ada", sub: "sub-ada" });
    expect(inactive).toEqual({ ok: false, cause: "payer_disabled" });
  });

  it("refuses without any key", async () => {
    expect(await resolveVoiceKey({ ...base, serverKey: () => undefined }, { principalId: "p-ada" })).toEqual({ ok: false, cause: "no_credentials" });
    expect(await resolveVoiceKey({ ...base, organization: false, serverKey: () => " " }, { principalId: "" })).toEqual({ ok: false, cause: "no_credentials" });
  });

  it("uses the server's key on a solo server", async () => {
    expect(await resolveVoiceKey({ ...base, organization: false }, { principalId: "" })).toEqual({ ok: true, key: ORG_KEY, via: "server" });
  });
});

describe("voice mode with the person's own voice key (My voice keys)", () => {
  const base = { organization: true, orgMeansForMembers: () => true, serverKey: () => ORG_KEY, hasOwnKey: () => true, resolveOwnKey: async () => ({ ok: true as const, key: OWN_KEY, fingerprint: "fp" }) };

  it("uses the xAI key the person saved in Sagax before Perspicax's and the organization's", async () => {
    const out = await resolveVoiceKey({ ...base, personalKey: (speaker) => (speaker.principalId === "p-ada" ? ` ${MINE_KEY} ` : undefined) }, { principalId: "p-ada", sub: "sub-ada" });
    expect(out).toEqual({ ok: true, key: MINE_KEY, via: "speaker-key", payerPrincipalId: "p-ada" });
    // another person's call never takes it
    const bob = await resolveVoiceKey({ ...base, personalKey: (speaker) => (speaker.principalId === "p-ada" ? MINE_KEY : undefined) }, { principalId: "p-bob", sub: "sub-bob" });
    expect(bob).toEqual({ ok: true, key: OWN_KEY, via: "speaker-key", payerPrincipalId: "p-bob" });
  });

  it("needs no grant of the organization's voice for it, and a disabled person is still refused", async () => {
    const refused = () => false;
    const own = await resolveVoiceKey({ ...base, hasOwnKey: () => false, serverKeyAllowed: refused, personalKey: () => MINE_KEY }, { principalId: "p-ada" });
    expect(own).toEqual({ ok: true, key: MINE_KEY, via: "speaker-key", payerPrincipalId: "p-ada" });
    expect(await resolveVoiceKey({ ...base, personalKey: () => MINE_KEY }, { principalId: "p-ada", disabled: true })).toEqual({ ok: false, cause: "payer_disabled" });
  });

  it("speaks a live call's sentence with it", async () => {
    const { call, xai, usage } = harness({ personalKey: () => MINE_KEY });
    const out = await call({ method: "POST", path: "/api/bots/b-quasar/voice/stream", body: { text: "Bonjour." } });
    expect(out.status).toBe(200);
    expect(xai.synthesizeStream.mock.calls[0]![2]).toBe(MINE_KEY);
    expect(usage[0]).toMatchObject({ via: "speaker-key", payerPrincipalId: "p-ada", model: "grok-tts" });
  });
});

describe("voice mode when xAI fails", () => {
  it("answers the reason and its kind, logs it without the key, and never says it vaguely", async () => {
    const lines: string[] = [];
    const { call } = harness({
      orgMeansForMembers: () => true,
      log: (line) => lines.push(line),
      xai: {
        listVoices: async () => [],
        synthesize: async () => { throw new Error("xAI rejected the key or its TTS permissions. Check the xAI key in Settings."); },
        synthesizeStream: async () => { throw new Error("xAI is rate-limiting speech. Wait a moment and try again."); },
        transcribe: async () => { throw new Error("The xAI account needs credits to generate speech."); },
      },
    });
    const stream = await call({ method: "POST", path: "/api/bots/b-quasar/voice/stream", body: { text: "Bonjour." } });
    expect(stream.status).toBe(502);
    expect(stream.body).toEqual({ error: "xAI is rate-limiting speech. Wait a moment and try again.", code: "voice_provider", failure: "busy", key: { source: "org-key", last4: "t6Yb" } });
    const speak = await call({ method: "POST", path: "/api/bots/b-quasar/voice/speak", body: { text: "Bonjour." } });
    expect(speak.body).toMatchObject({ code: "voice_provider", failure: "key" });
    const heard = await call({ method: "POST", path: "/api/bots/b-quasar/voice/transcribe", raw: WAV, contentType: "audio/wav" });
    expect(heard.body).toMatchObject({ code: "out_of_credits", failure: "quota", out_of_credits: true });
    expect(lines.some((line) => line.includes("xAI stream failed (org-key, organization's key ···t6Yb)"))).toBe(true);
    expect(leaks(lines)).toBe(false);
  });
});

describe("catalog speech routes", () => {
  afterEach(() => vi.unstubAllGlobals());
  const server = { id: "server:studio", label: "Studio", payer: "me" as const, baseUrl: "https://studio.test/v1", model: "studio-reader" };
  const computer = { id: "computer", label: "This computer", payer: "computer" as const, baseUrl: "https://desktop.test/v1", model: "desktop-reader", key: "fixture-grant" };

  it("offers an organization member's saved server and computer from a fake speech server", async () => {
    const model = { id: "nimbus-reader", capabilities: ["audio.speech"] };
    const chat = { id: "nimbus-chat", capabilities: ["chat.completions"] };
    const bodies: unknown[] = [];
    let listedVoices = ["ada", "sage"];
    const notice = vi.fn();
    const gateway = createServer(async (req, res) => {
      const path = req.url;
      if (path === "/v1/models") return res.end(JSON.stringify({ data: [chat, model] }));
      if (path === "/v1/voices") return res.end(JSON.stringify({ voices: listedVoices, default: "sage", languages: { sage: ["fr-CA"] } }));
      if (path !== "/v1/audio/speech") return res.writeHead(404).end();
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      bodies.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      res.writeHead(200, { "content-type": "audio/wav" }).end(WAV);
    });
    await new Promise<void>((done) => gateway.listen(0, "127.0.0.1", done));
    try {
      const baseUrl = `http://127.0.0.1:${(gateway.address() as AddressInfo).port}/v1`;
      const { data } = await (await fetch(`${baseUrl}/models`)).json() as { data: unknown[] };
      const id = "sx-0123456789";
      const provider = `server:${id}` as const;
      const member = (person: string | null) => person === "p-ada";
      const mediaSourcesFor = createMediaSourcesFor({
        organization: true, orgMeansForMembers: () => false, instances: () => [], server: () => null,
        computer: (person) => member(person) ? [{ baseUrl, uses: announcedModels(data) }] : [],
        ownSpeechServers: (person) => member(person) ? [{ id, name: "Nimbus", url: baseUrl, models: [] }] : [],
      });
      const { call } = harness({
        serverKey: () => undefined, orgMeansForMembers: () => false, mediaSourcesFor, notice,
        preference: () => ({ tts: provider, voices: { [provider]: "ada" } }),
      });
      const status = await call({ method: "GET", path: "/api/voice/status?tts=auto&stt=auto" });
      expect(status.body.providers).toMatchObject({ tts: ["computer", provider], labels: { [provider]: "Nimbus" } });
      for (const choice of [provider, "computer"]) {
        const voices = await call({ method: "GET", path: `/api/voice/voices?provider=${encodeURIComponent(choice)}` });
        expect(voices.body.voices).toEqual([{ id: "ada", label: "Ada" }, { id: "sage", label: "Sage", isDefault: true }]);
      }
      const spoken = await call({ method: "POST", path: "/api/bots/b-quasar/voice/speak", body: { text: "Bonjour" } });
      expect(spoken.status).toBe(200);
      const request = { model: model.id, input: "Bonjour", response_format: "wav" };
      expect(bodies).toEqual([{ ...request, voice: "ada" }]);
      listedVoices = ["sage"];
      // a call keeps the list it read (M-20261207-025): the change is seen once that memory lapses
      vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 11 * 60_000 });
      for (let i = 0; i < 2; i++) {
        const next = await call({ method: "POST", path: "/api/bots/b-quasar/voice/speak", body: { text: "Bonjour" } });
        expect(next.status).toBe(200);
      }
      expect(bodies.slice(1)).toEqual([request, request]);
      expect(notice.mock.calls).toEqual([["t-ada", personWord("en", "voiceProviders.defaulted")]]);
      expect(await mediaSourcesFor("p-sage", "speech", undefined, { list: true })).toEqual([]);
    } finally {
      vi.useRealTimers();
      gateway.closeAllConnections();
      await new Promise<void>((done) => gateway.close(() => done()));
    }
  });

  it("offers the permitted sources before selection, then speaks from the person's and bot's own choices", async () => {
    const { call, usage } = harness({
      orgMeansForMembers: () => true,
      mediaSourcesFor: async (person, use) => person === "p-ada" && use === "speech" ? [server, computer] : [],
      preference: () => ({ tts: "server:studio", voices: { "server:studio": "reader:fr" }, bots: { "b-quasar": { tts: "computer", voices: { computer: "warm" } } } }),
    });
    const remote = vi.fn(async (input: string, init: RequestInit) => {
      if (input.endsWith("/voices")) return Response.json({ voices: [input.startsWith(computer.baseUrl) ? "warm" : "reader:fr"] });
      const onComputer = input.startsWith(computer.baseUrl);
      expect(JSON.parse(String(init.body))).toMatchObject({ voice: onComputer ? "warm" : "reader:fr", model: onComputer ? computer.model : server.model });
      expect(new Headers(init.headers).get("authorization")).toBe(onComputer ? "Bearer fixture-grant" : null);
      return new Response(new Uint8Array([4, 5]), { headers: { "content-type": "audio/wav" } });
    });
    vi.stubGlobal("fetch", remote);
    const auto = await call({ method: "GET", path: "/api/voice/status?tts=auto&stt=auto" });
    expect(auto.body).toMatchObject({ tts: "xai", stt: "xai", providers: { tts: ["xai", "server:studio", "computer"], stt: ["xai"], labels: { "server:studio": "Studio" } } });
    expect(JSON.stringify(auto.body)).not.toContain("fixture-grant");
    expect(JSON.stringify(auto.body)).not.toContain(computer.baseUrl);
    expect(remote).not.toHaveBeenCalled();
    const voices = await call({ method: "GET", path: "/api/voice/voices?provider=server%3Astudio" });
    expect(voices.body.voices).toEqual([{ id: "reader:fr", label: "Reader:fr" }]);
    for (const path of ["/api/voice/speak", "/api/bots/b-quasar/voice/speak"]) {
      const spoken = await call({ method: "POST", path, body: { text: "Bonjour" } });
      expect(spoken.status).toBe(200);
      expect(spoken.bytes).toEqual(Buffer.from([4, 5]));
      expect(spoken.headers?.["content-type"]).toBe("audio/wav");
    }
    expect(usage.map((row) => row.model)).toEqual(["server-tts", "computer-tts"]);
    expect(remote.mock.calls.map(([url]) => url)).toEqual([server.baseUrl + "/voices", server.baseUrl + "/voices", server.baseUrl + "/audio/speech", computer.baseUrl + "/voices", computer.baseUrl + "/audio/speech"]);
  });

  it("reports the person's and bot's catalog choices independently of live-call availability", async () => {
    let liveKey = "";
    const computer = { id: "computer", label: "This computer", baseUrl: "https://desktop.test/v1", model: "demo-speech", payer: "computer" as const };
    const studio = { id: "server:studio", label: "Studio", baseUrl: "https://studio.test/v1", model: "demo-speech", payer: "me" as const };
    const realtime = { openUpstream: vi.fn(), session: vi.fn() };
    const { call } = harness({
      orgMeansForMembers: () => true,
      serverKey: () => liveKey,
      mediaSourcesFor: async () => [computer, studio],
      preference: () => ({ tts: studio.id, stt: "computer", bots: { "b-quasar": { tts: "computer", stt: studio.id } } }),
      realtime,
    } as Options);
    for (const [path, tts, stt] of [
      ["/api/voice/status", studio.id, computer.id],
      ["/api/bots/b-quasar/voice/status", computer.id, studio.id],
    ] as const) {
      const { body } = await call({ method: "GET", path });
      expect(body).toMatchObject({ available: true, realtime: false, tts, stt, providers: { tts: [computer.id, studio.id], stt: [computer.id, studio.id], labels: { [studio.id]: "Studio" } } });
    }
    liveKey = ORG_KEY;
    const { body } = await call({ method: "GET", path: "/api/bots/b-quasar/voice/status" });
    expect(body).toMatchObject({ realtime: true, tts: computer.id, stt: studio.id });
    expect(realtime.openUpstream).not.toHaveBeenCalled();
  });

  // #10208: the iPhone and iPad follow this verdict instead of a rule of their own
  it("answers how a call runs with the person's and the bot's choice", async () => {
    const vendor = { listVoices: async () => [], synthesizeStream: vi.fn() };
    const { call } = harness({
      orgMeansForMembers: () => true, serverKey: () => ORG_KEY, realtime: { openUpstream: vi.fn(), session: vi.fn() },
      mediaSourcesFor: async () => [computer], elevenlabs: vendor,
      providerKeys: (provider: string) => provider === "elevenlabs" ? [{ key: OWN_KEY, via: "speaker-key", source: "voice-key", last4: "c0Je", provider, payerPrincipalId: "p-ada" }] : [],
      preference: () => ({ tts: "computer", bots: { "b-quasar": { tts: "elevenlabs" } } }),
    } as unknown as Options);
    const status = async (query = "") => (await call({ method: "GET", path: `/api/bots/b-quasar/voice/status${query}` })).body;
    // the bot's own choice, then what this request asks for
    expect(await status()).toMatchObject({ chosen: { tts: "elevenlabs", stt: "auto" }, call: { kind: "local", tts: "elevenlabs", stt: "xai", canFallback: true } });
    expect(await status("?tts=computer&stt=computer")).toMatchObject({ chosen: { tts: "computer", stt: "computer" }, call: { kind: "local", tts: "computer", stt: "computer", canFallback: true } });
    expect((await status("?tts=auto&stt=auto")).call).toEqual({ kind: "realtime", localUnavailable: false });
    expect((await status("?tts=auto&stt=auto&ttsBackup=computer&sttBackup=computer")).call).toMatchObject({ kind: "realtime", backup: { tts: "computer", stt: "computer" } });
    // a server that is not listed any more: the realtime voice, and the client names the choice that could not serve
    expect(await status("?tts=server:gone&stt=auto")).toMatchObject({ chosen: { tts: "server:gone" }, call: { kind: "realtime", localUnavailable: true } });
  });

  it("answers no call when the chosen computer is away and nothing else serves the person", async () => {
    const { call } = harness({ serverKey: () => undefined, mediaSourcesFor: async () => [], preference: () => ({ tts: "computer", stt: "computer" }) });
    const { body } = await call({ method: "GET", path: "/api/bots/b-quasar/voice/status" });
    expect(body).toMatchObject({ available: false, chosen: { tts: "computer", stt: "computer" } });
    expect(body).not.toHaveProperty("call");
  });

  it.each(["computer", "server:studio"])("serves both call roles through %s without a cloud key", async (provider) => {
    const source = { ...computer, id: provider, payer: "me" as const, key: undefined };
    const { call, xai, usage } = harness({ serverKey: () => undefined, mediaSourcesFor: async () => [source] });
    const remote = vi.fn(async (url: string, init: RequestInit) => {
      expect(new Headers(init.headers).has("authorization")).toBe(false);
      if (url.endsWith("/audio/transcriptions")) return Response.json({ text: "Say hello" });
      if (url.endsWith("/voices")) return Response.json({ voices: ["Lumen", "Silva"] });
      expect(JSON.parse(String(init.body))).toMatchObject({ input: "Hello", voice: "Silva" });
      return new Response(new Uint8Array([4, 5]), { headers: { "content-type": "audio/pcm" } });
    });
    vi.stubGlobal("fetch", remote);
    const root = "/api/bots/b-quasar/voice";
    const catalog = await call({ method: "GET", path: root + "/voices?provider=" + provider });
    expect(catalog.body.voices).toEqual([{ id: "Lumen", label: "Lumen" }, { id: "Silva", label: "Silva" }]);
    const heard = await call({ method: "POST", path: root + "/transcribe?stt=" + provider + "&localCall=1", raw: WAV, contentType: "audio/wav" });
    expect(heard.body.text).toBe("Say hello");
    const reply = await call({ method: "POST", path: root + "/stream?localCall=1", body: { text: "Hello", tts: provider, voice: "Silva" } });
    expect(reply.status).toBe(200);
    expect(reply.headers?.["x-voice-provider"]).toBe(provider);
    expect(xai.transcribe).not.toHaveBeenCalled();
    expect(xai.synthesizeStream).not.toHaveBeenCalled();
    expect(usage).toHaveLength(2);
  });

  it.each(["computer", "server:studio"])("returns one localized unreachable line for an unavailable %s catalog", async (provider) => {
    for (const serverKey of [undefined, ORG_KEY]) {
      const { call } = harness({ serverKey: () => serverKey });
      const catalog = await call({ method: "GET", path: "/api/voice/voices?provider=" + provider + "&locale=fr" });
      expect(catalog.status).toBe(404);
      expect(catalog.body).toEqual({ voices: [], provider, code: "local_voice_unavailable", error: personWord("fr", "voiceProviders.error.unreachable") });
    }
  });

  it("reports a disconnected local call source so the call can switch without a cloud speech request", async () => {
    let online = true;
    const { call, xai } = harness({ mediaSourcesFor: async () => online ? [computer] : [] });
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("Disconnected"); }));
    const root = "/api/bots/b-quasar/voice";
    for (const connected of [true, false]) {
      online = connected;
      const heard = await call({ method: "POST", path: root + "/transcribe?stt=computer&localCall=1", raw: WAV, contentType: "audio/wav" });
      const spoken = await call({ method: "POST", path: root + "/stream?localCall=1", body: { text: "Hello", tts: "computer" } });
      for (const result of [heard, spoken]) {
        expect(result.body).toEqual({ code: "local_voice_unavailable", error: catalogVoiceWord("unreachable") });
      }
    }
    expect(xai.transcribe).not.toHaveBeenCalled();
    expect(xai.synthesizeStream).not.toHaveBeenCalled();
  });

  it("uses the paid fallback when the computer goes offline, and gives another person only their own catalog", async () => {
    let online = true;
    const other = { ...ada, session: { ...ada.session, principalId: "p-other" } };
    const { call, xai, usage } = harness({
      orgMeansForMembers: () => true,
      people: { "p-ada": { principalId: "p-ada" }, "p-other": { principalId: "p-other" } },
      mediaSourcesFor: async (person, use) => online && person === "p-ada" && use === "speech" ? [computer] : [],
    });
    const remote = vi.fn(async () => { throw new Error("Disconnected"); });
    vi.stubGlobal("fetch", remote);
    const unavailable = await call({ method: "GET", path: "/api/voice/voices?provider=computer", auth: other });
    expect(unavailable.status).toBe(404);
    expect(remote).not.toHaveBeenCalled();
    await call({ method: "POST", path: "/api/voice/speak", body: { text: "Hello", tts: "computer" } });
    online = false;
    const status = await call({ method: "GET", path: "/api/voice/status?tts=computer" });
    expect(status.body.providers.tts).toEqual(["xai"]);
    expect(status.body.tts).toBe("xai");
    expect(remote).toHaveBeenCalledTimes(1);
    expect(xai.synthesize).toHaveBeenCalledTimes(1);
    expect(usage[0]?.model).toBe("grok-tts");
  });

  it("speaks and hears through the computer chosen as the backup when the primary xAI voice has no credits (D-20261215-007)", async () => {
    const credits = "The xAI account needs credits to generate speech.";
    for (const backup of [true, false]) {
      const { call, xai, usage } = harness({
        orgMeansForMembers: () => true,
        mediaSourcesFor: async () => [computer],
        preference: () => ({ tts: "xai", ...(backup ? { ttsBackup: "computer", sttBackup: "computer" } : {}) }),
      });
      xai.synthesize.mockRejectedValue(new Error(credits));
      xai.transcribe.mockRejectedValue(new Error(credits));
      const remote = vi.fn(async (url: string) => url.endsWith("/audio/transcriptions")
        ? Response.json({ text: "Hello from the computer" })
        : new Response(new Uint8Array([9]), { headers: { "content-type": "audio/wav" } }));
      vi.stubGlobal("fetch", remote);
      const spoken = await call({ method: "POST", path: "/api/bots/b-quasar/voice/speak", body: { text: "Hello" } });
      const heard = await call({ method: "POST", path: "/api/bots/b-quasar/voice/transcribe", raw: WAV, contentType: "audio/wav" });
      expect(xai.synthesize).toHaveBeenCalled();
      if (backup) {
        expect(spoken.status).toBe(200);
        expect(spoken.bytes).toEqual(Buffer.from([9]));
        expect(heard.body.text).toBe("Hello from the computer");
        expect(usage.map((row) => row.model)).toEqual(["computer-tts", "computer-stt"]);
        // the status names the computer once the primary was refused, so a call starts on it
        const status = await call({ method: "GET", path: "/api/bots/b-quasar/voice/status" });
        expect(status.body).toMatchObject({ tts: "computer", stt: "computer" });
      } else {
        // no backup chosen: Auto's order never names a computer by itself
        expect(spoken.status).not.toBe(200);
        expect(remote).not.toHaveBeenCalled();
      }
      vi.unstubAllGlobals();
    }
  });

  it("lets a local call fall to the backup the person chose, and to nothing else (D-20261215-007)", async () => {
    for (const backup of ["xai", undefined]) {
      const { call, xai } = harness({ orgMeansForMembers: () => true, mediaSourcesFor: async () => [], preference: () => ({ tts: "computer", ...(backup ? { ttsBackup: backup } : {}) }) });
      const spoken = await call({ method: "POST", path: "/api/bots/b-quasar/voice/stream?localCall=1", body: { text: "Hello" } });
      if (backup) {
        expect(spoken.status).toBe(200);
        expect(xai.synthesizeStream).toHaveBeenCalledTimes(1);
      } else {
        expect(spoken.body).toEqual({ code: "local_voice_unavailable", error: catalogVoiceWord("unreachable") });
        expect(xai.synthesizeStream).not.toHaveBeenCalled();
      }
    }
  });

  it("tries another advertised computer endpoint before a paid vendor", async () => {
    const second = { ...computer, baseUrl: "https://second.test/v1", model: "second-reader" };
    const { call, xai, usage } = harness({ mediaSourcesFor: async (_person, use) => use === "speech" ? [computer, second] : [] });
    const requests: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      requests.push(url);
      return url.startsWith(computer.baseUrl) ? new Response(null, { status: 503 }) : new Response(new Uint8Array([7]), { headers: { "content-type": "audio/wav" } });
    }));
    const spoken = await call({ method: "POST", path: "/api/voice/speak", body: { text: "Hello", tts: "computer" } });
    expect(spoken.status).toBe(200);
    expect(requests).toEqual([computer.baseUrl + "/audio/speech", second.baseUrl + "/audio/speech"]);
    expect(xai.synthesize).not.toHaveBeenCalled();
    expect(usage[0]?.model).toBe("computer-tts");
  });

  it("has no computer charge at the spend cap and cannot send a paid fallback", async () => {
    const { call, xai, usage } = harness({
      assertWithinBudget: () => { throw new Error("Spend limit reached"); },
      mediaSourcesFor: async (_person, use) => use === "speech" ? [computer] : [],
    });
    const remote = vi.fn().mockResolvedValueOnce(new Response(new Uint8Array([8]), { headers: { "content-type": "audio/mpeg" } })).mockRejectedValueOnce(new Error("Offline"));
    vi.stubGlobal("fetch", remote);
    const speak = () => call({ method: "POST", path: "/api/voice/speak", body: { text: "Hello", tts: "computer" } });
    expect((await speak()).status).toBe(200);
    expect((await speak()).status).toBe(502);
    expect(xai.synthesize).not.toHaveBeenCalled();
    expect(usage.map((row) => row.model)).toEqual(["computer-tts"]);
  });

  it.each([
    ["the person's own computer", computer],
    ["a computer shared with them", { ...computer, baseUrl: "https://shared-desktop.test/v1" }],
  ])("keeps speech and dictation through %s at the spending cap (D-20261203-023)", async (_, localSource) => {
    const capped = () => { throw Object.assign(new Error("Spend limit reached"), { status: 409, code: "spend_cap" }); };
    const remote = vi.fn(async (input: string) => input.endsWith("/audio/transcriptions")
      ? Response.json({ text: "bonjour" })
      : new Response(new Uint8Array([6]), { headers: { "content-type": "audio/wav" } }));
    vi.stubGlobal("fetch", remote);
    const { call, xai, usage } = harness({ orgMeansForMembers: () => true, assertWithinBudget: capped, mediaSourcesFor: async () => [server, localSource], preference: () => ({ stt: "computer" }) });
    const spoken = await call({ method: "POST", path: "/api/voice/speak", body: { text: "Hello", tts: "computer" } });
    expect(spoken.status).toBe(200);
    const heard = await call({ method: "POST", path: "/api/bots/b-quasar/voice/transcribe", raw: WAV, contentType: "audio/wav" });
    expect(heard.status).toBe(200);
    expect(remote.mock.calls.map(([url]) => url)).toEqual([localSource.baseUrl + "/audio/speech", localSource.baseUrl + "/audio/transcriptions"]);
    expect(usage.map((row) => row.model)).toEqual(["computer-tts", "computer-stt"]);
    // a paid voice (a compatible server the person pays, the vendor under Auto): refused before any call
    remote.mockClear();
    for (const body of [{ text: "Hello", tts: "server:studio" }, { text: "Hello" }]) {
      const refused = await call({ method: "POST", path: "/api/voice/speak", body });
      expect(refused.status).toBe(409);
      expect(refused.body).toMatchObject({ code: "spend_cap" });
    }
    expect(remote).not.toHaveBeenCalled();
    expect(xai.synthesize).not.toHaveBeenCalled();
    expect(usage).toHaveLength(2);
  });

  it("names the catalog's sources on a status read without issuing a computer grant", async () => {
    const sources = vi.fn(async () => [computer]);
    const { call } = harness({ mediaSourcesFor: sources });
    expect((await call({ method: "GET", path: "/api/voice/status" })).status).toBe(200);
    expect(sources.mock.calls.length).toBeGreaterThan(0);
    for (const args of sources.mock.calls as unknown[][]) expect(args[3]).toEqual({ list: true });
    sources.mockClear();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([6]), { headers: { "content-type": "audio/wav" } })));
    expect((await call({ method: "POST", path: "/api/voice/speak", body: { text: "Hello", tts: "computer" } })).status).toBe(200);
    for (const args of sources.mock.calls as unknown[][]) expect(args[3]).toEqual({ list: false, provider: "computer" });
  });

  it("says a catalog provider's failure in the reader's language (#6101)", async () => {
    const { call } = harness({ serverKey: () => undefined, mediaSourcesFor: async (_person, use) => use === "speech" ? [computer] : [] });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("slow down", { status: 429 })));
    const french = await call({ method: "POST", path: "/api/voice/speak", body: { text: "Bonjour", tts: "computer", locale: "fr-CA" } });
    expect(french.status).toBeGreaterThanOrEqual(400);
    expect(french.body.error).toBe(personWord("fr", "voiceProviders.error.busy"));
    expect(french.body.failure).toBe("busy");
    const english = await call({ method: "POST", path: "/api/voice/speak", body: { text: "Hello", tts: "computer", locale: "en-CA" } });
    expect(english.body.error).toBe(catalogVoiceWord("busy"));
  });
});

describe("voice mode routes", () => {
  it("refuses speech and transcription once the spend limit is reached, before any xAI call", async () => {
    const refusal = Object.assign(new Error("spend limit reached"), { status: 409, code: "spend_cap" });
    const { call, xai, usage } = harness({ orgMeansForMembers: () => true, assertWithinBudget: () => { throw refusal; } });
    const speak = await call({ method: "POST", path: "/api/bots/b-quasar/voice/speak", body: { text: "hello" } });
    expect(speak.status).toBe(409);
    expect(speak.body).toMatchObject({ code: "spend_cap" });
    expect(xai.synthesize).not.toHaveBeenCalled();
    expect(xai.transcribe).not.toHaveBeenCalled();
    expect(usage).toEqual([]);
    // status and voice list stay readable
    expect((await call({ method: "GET", path: "/api/bots/b-quasar/voice/status" })).status).toBe(200);
  });

  it("passes other paths", async () => {
    const { call } = harness();
    expect((await call({ method: "GET", path: "/api/something-else" })).passed).toBe(true);
  });

  it("routes legacy read aloud through the selected provider and its own key", async () => {
    const synthesize = vi.fn(async () => ({ bytes: new Uint8Array([7, 8]), mime: "audio/mpeg" }));
    const { call, xai, usage } = harness({
      serverKey: () => undefined,
      fish: { listVoices: async () => [{ id: "lab-voice", label: "Lab" }], synthesize },
      legacyChoice: () => ({ provider: "fish", voice: "lab-voice" }),
      providerKeys: (provider) => provider === "fish" ? [{ key: OWN_KEY, via: "speaker-key", source: "perspicax-key", last4: "c0Je", provider, payerPrincipalId: "p-ada" }] : [],
    });
    expect((await call({ method: "POST", path: "/api/tts/prepare", body: { text: "Bonjour" } })).body).toEqual({ ready: true, utterances: ["Bonjour"] });
    expect((await call({ method: "GET", path: "/api/tts/voices" })).body.voices).toEqual([{ id: "lab-voice", label: "Lab" }]);
    const out = await call({ method: "POST", path: "/api/tts/speak", body: { text: "Bonjour", voiceId: "other-voice" } });
    expect(out.status).toBe(200);
    expect(synthesize).toHaveBeenCalledWith("Bonjour", "other-voice", OWN_KEY, { speed: 1, language: "auto" });
    expect(xai.synthesize).not.toHaveBeenCalled();
    expect(usage[0]).toMatchObject({ provider: "fish", model: "fish-tts", payerPrincipalId: "p-ada" });
    expect(leaks(out)).toBe(false);
  });

  it("legacy prepare says not ready when no provider serves the person", async () => {
    const { call } = harness({ serverKey: () => undefined });
    expect((await call({ method: "POST", path: "/api/tts/prepare", body: { text: "Bonjour" } })).body).toEqual({ ready: false, utterances: ["Bonjour"] });
  });

  it("legacy read aloud follows the person's newer provider choice instead of the installed engine", async () => {
    const synthesize = vi.fn(async () => ({ bytes: new Uint8Array([7, 8]), mime: "audio/mpeg" }));
    const { call } = harness({
      legacyChoice: () => ({ provider: "fish", voice: "oldVoice" }),
      preference: () => ({ tts: "openai", voices: { openai: "cedar" } }),
      openai: { listVoices: async () => [], synthesize },
      providerKeys: (provider) => provider === "openai" ? [{ key: OWN_KEY, via: "speaker-key", source: "perspicax-key", last4: "c0Je", provider, payerPrincipalId: "p-ada" }] : [],
    });
    expect((await call({ method: "POST", path: "/api/tts/speak", body: { text: "Bonjour" } })).status).toBe(200);
    expect(synthesize).toHaveBeenCalledWith("Bonjour", "cedar", OWN_KEY, { speed: 1, language: "auto" });
  });

  it("only serves a signed-in person on an organization server", async () => {
    const { call } = harness();
    const anonymous: RequestAuth = { ...ada, session: { ...(ada as { session: SessionRecord }).session, principalId: "anon:x" } } as RequestAuth;
    expect((await call({ method: "GET", path: "/api/bots/b-quasar/voice/status", auth: anonymous })).status).toBe(403);
    expect((await call({ method: "GET", path: "/api/bots/b-quasar/voice/status", auth: service })).status).toBe(403);
  });

  it("hides a bot the person may not use", async () => {
    const { call } = harness();
    const out = await call({ method: "POST", path: "/api/bots/b-hidden/voice/speak", body: { text: "hi" } });
    expect(out.status).toBe(404);
  });

  // 2026-11-02: a call is a realtime voice session; the status says when it is there
  it("says a call can run on the realtime voice when an xAI key serves the speaker", async () => {
    const realtime = { openUpstream: vi.fn(), session: vi.fn() };
    const { call } = harness({ ownKeys: { "sub-ada": OWN_KEY }, realtime } as Options);
    const out = await call({ method: "GET", path: "/api/bots/b-quasar/voice/status" });
    expect(out.body).toMatchObject({ available: true, realtime: true });
    expect(realtime.openUpstream).not.toHaveBeenCalled();
  });

  it("says the full-duplex call path is on unless the server turns it off", async () => {
    const { call } = harness({ ownKeys: { "sub-ada": OWN_KEY } } as Options);
    const before = process.env.SAGAX_VOICE_FULL_DUPLEX;
    try {
      delete process.env.SAGAX_VOICE_FULL_DUPLEX;
      expect((await call({ method: "GET", path: "/api/bots/b-quasar/voice/status" })).body).toMatchObject({ duplex: true });
      process.env.SAGAX_VOICE_FULL_DUPLEX = "0";
      expect((await call({ method: "GET", path: "/api/bots/b-quasar/voice/status" })).body).not.toHaveProperty("duplex");
      process.env.SAGAX_VOICE_FULL_DUPLEX = "1";
      expect((await call({ method: "GET", path: "/api/bots/b-quasar/voice/status" })).body).toMatchObject({ duplex: true });
    } finally {
      if (before === undefined) delete process.env.SAGAX_VOICE_FULL_DUPLEX;
      else process.env.SAGAX_VOICE_FULL_DUPLEX = before;
    }
  });

  it("reports who pays without the key", async () => {
    const { call } = harness({ orgMeansForMembers: () => true, ownKeys: { "sub-ada": OWN_KEY } });
    const out = await call({ method: "GET", path: "/api/bots/b-quasar/voice/status" });
    // Shared speech keys now advertise reply synthesis as well.
    expect(out.body).toEqual({
      provider: "xai", available: true, readAloud: true, realtime: false, organization: true, via: "speaker-key", duplex: true,
      chosen: { tts: "auto", stt: "auto" },
      key: { source: "perspicax-key", last4: "c0Je" },
      keys: [{ source: "perspicax-key", last4: "c0Je" }, { source: "org-key", last4: "t6Yb" }],
      providers: { tts: ["xai"], stt: ["xai"] }, tts: "xai", stt: "xai",
    });
    expect(leaks(out.body)).toBe(false);
  });

  it("refuses with an access card for that person when no key serves them", async () => {
    const { call, xai } = harness({ serverKey: () => undefined });
    const status = await call({ method: "GET", path: "/api/bots/b-quasar/voice/status" });
    expect(status.body).toEqual({ provider: "xai", available: false, organization: true, duplex: true, chosen: { tts: "auto", stt: "auto" }, refusal: { cause: "no_credentials", keysUrl: "https://perspicax.example.test/console/keys" } });
    const speak = await call({ method: "POST", path: "/api/bots/b-quasar/voice/speak", body: { text: "hello" } });
    expect(speak.status).toBe(403);
    expect(speak.body).toMatchObject({ code: "voice_no_access", cause: "no_credentials", card: { kind: "access", keysUrl: "https://perspicax.example.test/console/keys" } });
    expect(xai.synthesize).not.toHaveBeenCalled();
    // the audience of every access card: the person it is about, the speaker
    expect(speak.body.card.payerPrincipalId).toBe("p-ada");
    expect(speak.body.card.admin).toBeUndefined();
  });

  it("names the organization's key on the card for an admin only, as every access card", async () => {
    const { call } = harness({ serverKey: () => undefined, isAdmin: (auth) => auth.kind === "session" && auth.session.principalId === "p-ada" });
    const speak = await call({ method: "POST", path: "/api/bots/b-quasar/voice/speak", body: { text: "hello" } });
    expect(speak.body.card).toMatchObject({ kind: "access", admin: true, payerPrincipalId: "p-ada" });
    const status = await call({ method: "GET", path: "/api/bots/b-quasar/voice/status" });
    expect(status.body.refusal).toMatchObject({ cause: "no_credentials", admin: true });
  });

  it("speaks with the picked voice, speed and language, on the speaker's key, and books the usage", async () => {
    const { call, xai, usage } = harness({ ownKeys: { "sub-ada": OWN_KEY } });
    const out = await call({ method: "POST", path: "/api/bots/b-quasar/voice/speak", body: { text: "Bonjour", voice: "ara", speed: 1.25, language: "fr", threadId: "t-ada" } });
    expect(out.status).toBe(200);
    expect(out.headers?.["content-type"]).toBe("audio/mpeg");
    expect(xai.synthesize).toHaveBeenCalledWith("Bonjour", "ara", OWN_KEY, { speed: 1.25, language: "fr" });
    expect(usage).toEqual([expect.objectContaining({ via: "speaker-key", payerPrincipalId: "p-ada", model: "grok-tts", input: 7, target: { botId: "b-quasar", botName: "Quasar", threadId: "t-ada", ownerPrincipalId: "p-owner" } })]);
  });

  it("keeps read-aloud clips on the bot's voice and original payer when that account fails", async () => {
    // Quota can prompt for paid fallback, but cannot change the payer mid-reading.
    const account = "personal-sign-in-fixture";
    const { call, xai, usage } = harness({
      orgMeansForMembers: () => true,
      grokAccount: async () => account, personalKey: () => MINE_KEY, orgAccount: async () => "org-sign-in-fixture",
      credentialPolicy: () => ({ aspect: "voice", personalKeysEnabled: true, allowPersonalWhenActingAs: false, paidKeyConfirmed: false }),
    });
    const path = "/api/bots/b-quasar/voice/speak";
    const body = { text: "Bonjour", voice: "ara", readAloud: true };
    expect((await call({ method: "GET", path: "/api/bots/b-quasar/voice/status" })).body.readAloud).toBe(true);
    expect((await call({ method: "POST", path: "/api/bots/b-quasar/voice/prepare", body })).body.ready).toBe(true);
    const first = await call({ method: "POST", path, body });
    expect(first.status).toBe(200);
    expect(first.headers?.["x-read-aloud-binding"]).toEqual(expect.any(String));
    expect(leaks(first.headers)).toBe(false);
    xai.synthesize.mockRejectedValueOnce(new Error("The xAI account needs credits to generate speech."));
    const failed = await call({ method: "POST", path, body: { ...body, readAloudBinding: first.headers?.["x-read-aloud-binding"] } });
    expect(failed.status).toBe(502);
    expect(xai.synthesize.mock.calls.map(([, voice, key]) => [voice, key])).toEqual([["ara", account], ["ara", account]]);
    expect(failed.body.confirm).toMatchObject({ to: "personal-key" });
    expect(usage).toEqual([expect.objectContaining({ payerPrincipalId: "p-ada" })]);
  });

  // Read aloud shares ordinary speech eligibility. Only organization means need the admin switch.
  it.each<[string, Options, string]>([
    ["organization key", { orgMeansForMembers: () => true }, ORG_KEY],
    ["organization account", { orgMeansForMembers: () => true, serverKey: () => undefined, orgAccount: async () => "org-sign-in-fixture" }, "org-sign-in-fixture"],
    ["voice key", { personalKey: () => MINE_KEY }, MINE_KEY],
    ["Perspicax key", { ownKeys: { "sub-ada": OWN_KEY } }, OWN_KEY],
    ["solo server key", { organization: false }, ORG_KEY],
  ])("prepares and reads with a %s on both routes", async (_, options, expected) => {
    const { call, xai, usage } = harness(options);
    const body = { text: "Bonjour", readAloud: true };
    expect((await call({ method: "GET", path: "/api/voice/status" })).body.readAloud).toBe(true);
    for (const base of ["/api/bots/b-quasar/voice", "/api/tts"]) {
      expect((await call({ method: "POST", path: base + "/prepare", body })).body.ready).toBe(true);
      const first = await call({ method: "POST", path: base + "/speak", body });
      expect(first.status).toBe(200);
      expect(first.headers?.["x-read-aloud-binding"]).toEqual(expect.any(String));
    }
    expect(xai.synthesize.mock.calls.map((args) => args[2])).toEqual([expected, expected]);
    expect(usage).toHaveLength(2);
  });

  it.each([undefined, false])("refuses organization speech when admin permission is %s", async (allowed) => {
    const { call, xai, usage } = harness({ orgMeansForMembers: allowed === undefined ? undefined : () => allowed, orgAccount: async () => "org-sign-in-fixture" });
    const body = { text: "Bonjour", readAloud: true };
    const base = "/api/bots/b-quasar/voice";
    const status = await call({ method: "GET", path: base + "/status" });
    expect(status.body.refusal.cause).toBe("server_engine_not_allowed");
    expect(status.body.readAloud).toBeFalsy();
    expect((await call({ method: "POST", path: base + "/prepare", body })).status).toBe(403);
    expect((await call({ method: "POST", path: "/api/tts/prepare", body })).body.ready).toBe(false);
    for (const path of [base + "/speak", "/api/tts/speak"]) {
      expect((await call({ method: "POST", path, body })).status).toBe(403);
    }
    expect(xai.synthesize).not.toHaveBeenCalled();
    expect(usage).toEqual([]);
  });

  it("keeps the original payer when a personal account appears and stops on admin revocation", async () => {
    let allowed = true;
    let account: string | undefined;
    const { call, xai, usage } = harness({ orgMeansForMembers: () => allowed, grokAccount: async () => account });
    const path = "/api/bots/b-quasar/voice/speak";
    const body = { text: "Hello", readAloud: true };
    const first = await call({ method: "POST", path, body });
    const next = { ...body, readAloudBinding: first.headers?.["x-read-aloud-binding"] };
    account = "new-sign-in";
    expect((await call({ method: "POST", path, body: next })).status).toBe(200);
    allowed = false;
    expect((await call({ method: "POST", path, body: next })).status).toBe(403);
    expect(xai.synthesize.mock.calls.map((args) => args[2])).toEqual([ORG_KEY, ORG_KEY]);
    expect(usage.map((entry) => entry.via)).toEqual(["org-key", "org-key"]);
  });

  it("allows a solo sign-in without a principal but stops when it is removed", async () => {
    let account: string | undefined = "solo-sign-in";
    const solo = { organization: false, people: { "p-ada": { principalId: "" } }, grokAccount: async () => account };
    const body = { text: "Hello", readAloud: true };
    const path = "/api/tts/speak";
    const { call, xai, usage } = harness(solo);
    const first = await call({ method: "POST", path, body });
    expect(first.status).toBe(200);
    expect(xai.synthesize.mock.calls[0]?.[2]).toBe(account);
    account = undefined;
    // The server key can start a new reading, never continue this one.
    expect((await call({ method: "GET", path: "/api/voice/status" })).body.readAloud).toBe(true);
    expect((await call({ method: "POST", path: "/api/tts/prepare", body })).body.ready).toBe(true);
    expect((await call({ method: "POST", path, body: { ...body, readAloudBinding: first.headers?.["x-read-aloud-binding"] } })).status).toBe(403);
    expect(xai.synthesize).toHaveBeenCalledTimes(1);
    expect(usage).toHaveLength(1);
  });

  it("honors the preferred speech provider and stops if its key changes", async () => {
    // Provider choice comes from the shared order, including keyed providers.
    let key = OWN_KEY;
    const synthesize = vi.fn(async () => ({ bytes: new Uint8Array([7]), mime: "audio/mpeg" }));
    const { call, xai, usage } = harness({
      grokAccount: async () => "personal-sign-in", fish: { synthesize },
      providerKeys: (provider) => provider === "fish" ? [{ key, via: "speaker-key", source: "voice-key", last4: null }] : [],
    });
    const path = "/api/tts/speak";
    const body = { text: "Hello", tts: "fish", readAloud: true };
    const first = await call({ method: "POST", path, body });
    expect(first.status).toBe(200);
    expect(synthesize).toHaveBeenCalledTimes(1);
    key = MINE_KEY;
    for (const readAloudBinding of [first.headers?.["x-read-aloud-binding"], null]) {
      expect((await call({ method: "POST", path, body: { ...body, readAloudBinding } })).status).toBe(403);
    }
    expect(synthesize).toHaveBeenCalledTimes(1);
    expect(xai.synthesize).not.toHaveBeenCalled();
    expect(usage).toHaveLength(1);
  });

  it("reads a French time and price on the stream, and speaks a note verbatim", async () => {
    const { call, xai } = harness({ orgMeansForMembers: () => true });
    const streamed = await call({ method: "POST", path: "/api/bots/b-quasar/voice/stream", body: { text: "Rendez-vous à 14 h 30, c'est 25 $.", language: "fr" } });
    expect(streamed.status).toBe(200);
    expect(xai.synthesizeStream).toHaveBeenCalledWith("Rendez-vous à 14 heures 30, c'est 25 dollars.", undefined, ORG_KEY, { speed: 1, language: "fr" }, expect.any(AbortSignal));
    const english = await call({ method: "POST", path: "/api/bots/b-quasar/voice/stream", body: { text: "Meet at 14 h 30.", language: "en" } });
    expect(english.status).toBe(200);
    expect(xai.synthesizeStream).toHaveBeenCalledWith("Meet at 14 h 30.", undefined, ORG_KEY, { speed: 1, language: "en" }, expect.any(AbortSignal));
    await call({ method: "POST", path: "/api/bots/b-quasar/voice/speak", body: { text: "Bonjour", language: "fr" } });
    expect(xai.synthesize).toHaveBeenCalledWith("Bonjour", undefined, ORG_KEY, { speed: 1, language: "fr" });
  });

  it("an automatic language reads French when the sentence looks French, never an English one", async () => {
    const { call, xai } = harness({ orgMeansForMembers: () => true });
    await call({ method: "POST", path: "/api/bots/b-quasar/voice/stream", body: { text: "Votre rendez-vous est à 14h30, c'est 25 $.", language: "auto" } });
    expect(xai.synthesizeStream).toHaveBeenCalledWith("Votre rendez-vous est à 14 heures 30, c'est 25 dollars.", undefined, ORG_KEY, { speed: 1, language: "auto" }, expect.any(AbortSignal));
    await call({ method: "POST", path: "/api/bots/b-quasar/voice/stream", body: { text: "Dr Smith will see you at 14h30.", language: "auto" } });
    expect(xai.synthesizeStream).toHaveBeenCalledWith("Dr Smith will see you at 14h30.", undefined, ORG_KEY, { speed: 1, language: "auto" }, expect.any(AbortSignal));
  });

  it("speaks a language xAI TTS lacks as auto, on the organization's key", async () => {
    const { call, xai, usage } = harness({ orgMeansForMembers: () => true });
    await call({ method: "POST", path: "/api/bots/b-quasar/voice/speak", body: { text: "Hola", language: "ca" } });
    expect(xai.synthesize).toHaveBeenCalledWith("Hola", undefined, ORG_KEY, { speed: 1, language: "auto" });
    expect(usage[0]).toMatchObject({ via: "org-key" });
    expect(usage[0]?.payerPrincipalId).toBeUndefined();
  });

  it("validates what it sends to xAI", async () => {
    const { call, xai } = harness({ orgMeansForMembers: () => true });
    const path = "/api/bots/b-quasar/voice/speak";
    expect((await call({ method: "POST", path, body: { text: "x", speed: 3 } })).status).toBe(400);
    expect((await call({ method: "POST", path, body: { text: "x", voice: "../etc" } })).status).toBe(400);
    expect((await call({ method: "POST", path, body: { text: "x", language: "klingon" } })).status).toBe(400);
    expect((await call({ method: "POST", path, body: { text: "x".repeat(501) } })).status).toBe(413);
    expect((await call({ method: "POST", path, body: { text: "x", threadId: "a/b" } })).status).toBe(400);
    expect(xai.synthesize).not.toHaveBeenCalled();
  });

  // A recorded note needs the provider's word boundaries after transport.
  it("returns word times when supplied for a recording", async () => {
    const { call, xai } = harness({ orgMeansForMembers: () => true });
    const words = [{ text: "echo", start: 0, end: 0.35 }];
    const result = { text: "echo", words };
    xai.transcribe.mockResolvedValueOnce(result);
    const out = await call({ method: "POST", path: "/api/bots/b-quasar/voice/transcribe", raw: WAV, contentType: "audio/wav" });
    expect(out.body).toMatchObject(result);
  });

  it("restores compressed speech to mono PCM before transcription and enforces the decoded limit", async () => {
    const { call, xai } = harness({ orgMeansForMembers: () => true });
    const send = (raw: Uint8Array) => call({ method: "POST", path: "/api/bots/b-quasar/voice/transcribe", raw, contentType: "audio/x-ima-adpcm" });
    expect((await send(new Uint8Array([3, 0, 0, 0, 247, 7]))).status).toBe(200);
    const [audio, mime] = xai.transcribe.mock.calls[0]!;
    expect(mime).toBe("audio/wav");
    expect(audio.subarray(44)).toEqual(new Uint8Array([11, 0, 237, 255, 44, 0]));
    expect((await send(new Uint8Array([4, 0, 0, 0, 247]))).status).toBe(400);
    const large = new Uint8Array(524292);
    large[2] = 16;
    expect((await send(large)).status).toBe(413);
    expect(xai.transcribe).toHaveBeenCalledTimes(1);
  });

  it("transcribes a recorded turn with the language hint", async () => {
    const { call, xai, usage } = harness({ orgMeansForMembers: () => true });
    const out = await call({ method: "POST", path: "/api/bots/b-quasar/voice/transcribe?language=pt-BR&threadId=t-ada", raw: WAV, contentType: "audio/wav" });
    expect(out.body).toEqual({ text: "hello bot", key: { source: "org-key", last4: "t6Yb" } });
    expect(xai.transcribe).toHaveBeenCalledWith(expect.any(Uint8Array), "audio/wav", ORG_KEY, "pt", [], { format: false });
    expect(usage[0]).toMatchObject({ model: "grok-stt", input: WAV.byteLength });
  });

  it("puts how long speech to text took in the thread's Events lens, never the words", async () => {
    const notices: Array<[string, string]> = [];
    const { call } = harness({ orgMeansForMembers: () => true, notice: (threadId, message) => notices.push([threadId, message]) });
    await call({ method: "POST", path: "/api/bots/b-quasar/voice/transcribe?threadId=t-ada", raw: WAV, contentType: "audio/wav" });
    expect(notices).toHaveLength(1);
    expect(notices[0]![0]).toBe("t-ada");
    expect(notices[0]![1]).toMatch(/^Voice: speech to text \(whole recording\) took \d+ ms for /);
    expect(notices[0]![1]).not.toContain("hello");
  });

  it("biases speech to text with the call's keyterms, and survives a failing source", async () => {
    const keyterms = vi.fn((target: { botName: string }, speaker: { principalId: string }) => [target.botName, speaker.principalId]);
    const { call, xai } = harness({ orgMeansForMembers: () => true, keyterms });
    await call({ method: "POST", path: "/api/bots/b-quasar/voice/transcribe?threadId=t-ada", raw: WAV, contentType: "audio/wav" });
    expect(xai.transcribe).toHaveBeenLastCalledWith(expect.any(Uint8Array), "audio/wav", ORG_KEY, undefined, ["Quasar", "p-ada"], { format: false });
    const broken = harness({ orgMeansForMembers: () => true, keyterms: () => { throw new Error("store down"); } });
    const out = await broken.call({ method: "POST", path: "/api/bots/b-quasar/voice/transcribe", raw: WAV, contentType: "audio/wav" });
    expect(out.status).toBe(200);
    expect(broken.xai.transcribe).toHaveBeenLastCalledWith(expect.any(Uint8Array), "audio/wav", ORG_KEY, undefined, [], { format: false });
  });

  it("hands the call's keyterms to the phone with the call's start, only to a person allowed on that thread", async () => {
    const callSession = { start: vi.fn(), end: vi.fn() };
    const many = Array.from({ length: 150 }, (_, i) => `Term${i}`);
    const keyterms = vi.fn((target: { botName: string; threadId?: string }) => (target.threadId === "t-big" ? many : [target.botName, "ServiceNow"]));
    const { call } = harness({ keyterms, callSession });
    const started = await call({ method: "POST", path: "/api/bots/b-quasar/voice/call", body: { callId: "call-12345678", state: "start", threadId: "t-ada" } });
    expect(started).toMatchObject({ status: 200, body: { ok: true, keyterms: ["Quasar", "ServiceNow"] } });
    expect(keyterms).toHaveBeenLastCalledWith(expect.objectContaining({ botId: "b-quasar", threadId: "t-ada" }), expect.objectContaining({ principalId: "p-ada" }));
    const capped = await call({ method: "POST", path: "/api/bots/b-quasar/voice/call", body: { callId: "call-12345678", state: "start", threadId: "t-big" } });
    expect(capped.body.keyterms).toHaveLength(100);
    // alive and end say nothing more
    keyterms.mockClear();
    const alive = await call({ method: "POST", path: "/api/bots/b-quasar/voice/call", body: { callId: "call-12345678", state: "alive", threadId: "t-ada" } });
    expect(alive.body).toEqual({ ok: true });
    const ended = await call({ method: "POST", path: "/api/bots/b-quasar/voice/call", body: { callId: "call-12345678", state: "end", threadId: "t-ada" } });
    expect(ended.body).toEqual({ ok: true });
    expect(keyterms).not.toHaveBeenCalled();
    // a thread or bot the person may not use: refused before any keyterm
    const refused = await call({ method: "POST", path: "/api/bots/b-other/voice/call", body: { callId: "call-12345678", state: "start", threadId: "t-ada" } });
    expect(refused.status).toBe(404);
    expect(refused.body.keyterms).toBeUndefined();
    expect(keyterms).not.toHaveBeenCalled();
    // a failing source still starts the call, with no keyterms
    const broken = harness({ keyterms: () => { throw new Error("store down"); }, callSession });
    const out = await broken.call({ method: "POST", path: "/api/bots/b-quasar/voice/call", body: { callId: "call-12345678", state: "start" } });
    expect(out).toMatchObject({ status: 200, body: { ok: true, keyterms: [] } });
  });

  it("hands a call turn's audio stages to the Events lens, numbers only", async () => {
    const callSession = { start: vi.fn(), end: vi.fn(), heard: vi.fn() };
    const { call } = harness({ callSession });
    const heard = await call({ method: "POST", path: "/api/bots/b-quasar/voice/call", body: { callId: "call-12345678", state: "heard", threadId: "t-ada", audio: { firstSentenceMs: 120, ttsMs: 310, playbackMs: 70, totalMs: 1_480, words: "never" } } });
    expect(heard).toMatchObject({ status: 200, body: { ok: true } });
    expect(callSession.heard).toHaveBeenCalledWith(expect.objectContaining({ threadId: "t-ada" }), "call-12345678", { firstSentenceMs: 120, ttsMs: 310, playbackMs: 70, totalMs: 1_480 });
    const malformed = await call({ method: "POST", path: "/api/bots/b-quasar/voice/call", body: { callId: "call-12345678", state: "heard", threadId: "t-ada", audio: { totalMs: "slow" } } });
    expect(malformed.status).toBe(400);
  });

  it("confirms a speculative utterance on its own call and rejects an invalid id", async () => {
    const callSession = { start: vi.fn(), end: vi.fn(), confirm: vi.fn() };
    const { call } = harness({ callSession });
    const body = { state: "confirm", callId: "call-12345678", utteranceId: "utt-12345678" };
    const valid = await call({ method: "POST", path: "/api/bots/b-quasar/voice/call", body });
    expect(valid.status).toBe(200);
    expect(callSession.confirm).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ threadId: "t-ada" }), body.callId, body.utteranceId,
    );
    const invalid = await call({ method: "POST", path: "/api/bots/b-quasar/voice/call", body: { ...body, utteranceId: "?" } });
    expect(invalid.status).toBe(400);
    expect(callSession.confirm).toHaveBeenCalledTimes(1);
  });

  it("reads auto on a French computer as French with formatting, ignores a malformed locale, and hands back the words without fillers", async () => {
    const { call, xai } = harness({ orgMeansForMembers: () => true });
    xai.transcribe.mockResolvedValueOnce({ text: "Euh, peux-tu regarder le billet euh de CONTOSO?" });
    const out = await call({ method: "POST", path: "/api/bots/b-quasar/voice/transcribe?language=auto&locale=fr-CA", raw: WAV, contentType: "audio/wav" });
    expect(out.body).toEqual({ text: "Peux-tu regarder le billet de CONTOSO?", key: { source: "org-key", last4: "t6Yb" } });
    expect(xai.transcribe).toHaveBeenLastCalledWith(expect.any(Uint8Array), "audio/wav", ORG_KEY, "fr", [], { format: true });
    await call({ method: "POST", path: "/api/bots/b-quasar/voice/transcribe?language=auto&locale=fr%3Bx", raw: WAV, contentType: "audio/wav" });
    expect(xai.transcribe).toHaveBeenLastCalledWith(expect.any(Uint8Array), "audio/wav", ORG_KEY, undefined, [], { format: false });
    await call({ method: "POST", path: "/api/bots/b-quasar/voice/transcribe?language=en&locale=fr-CA", raw: WAV, contentType: "audio/wav" });
    expect(xai.transcribe).toHaveBeenLastCalledWith(expect.any(Uint8Array), "audio/wav", ORG_KEY, "en", [], { format: true });
  });

  it("keeps the fillers in dictation when the person's voice preference says so, and strips them otherwise", async () => {
    const keeping = harness({ orgMeansForMembers: () => true, preference: () => ({ removeFillers: false }) });
    keeping.xai.transcribe.mockResolvedValueOnce({ text: "Euh, peux-tu regarder le billet euh de CONTOSO?" });
    const kept = await keeping.call({ method: "POST", path: "/api/bots/b-quasar/voice/transcribe?language=fr", raw: WAV, contentType: "audio/wav" });
    expect(kept.body.text).toBe("Euh, peux-tu regarder le billet euh de CONTOSO?");
    keeping.xai.transcribe.mockResolvedValueOnce({ text: "Euh, peux-tu regarder le billet euh de CONTOSO?" });
    const keptAgain = await keeping.call({ method: "POST", path: "/api/bots/b-quasar/voice/transcribe?language=fr", raw: WAV, contentType: "audio/wav" });
    expect(keptAgain.body.text).toBe("Euh, peux-tu regarder le billet euh de CONTOSO?");

    const stripping = harness({ orgMeansForMembers: () => true });
    stripping.xai.transcribe.mockResolvedValueOnce({ text: "Euh, peux-tu regarder le billet euh de CONTOSO?" });
    const stripped = await stripping.call({ method: "POST", path: "/api/bots/b-quasar/voice/transcribe?language=fr", raw: WAV, contentType: "audio/wav" });
    expect(stripped.body.text).toBe("Peux-tu regarder le billet de CONTOSO?");
  });

  it.each([
    { name: "a solo server, switch off", organization: false, query: "&removeFillers=0", kept: true },
    { name: "a solo server, switch on", organization: false, query: "&removeFillers=1", kept: false },
    { name: "a solo server, a client that says nothing", organization: false, query: "", kept: false },
    { name: "an organization, off on this device before the sync", organization: true, query: "&removeFillers=0", saved: {}, kept: true },
    { name: "an organization, on on this device before the sync", organization: true, query: "&removeFillers=1", saved: { removeFillers: false }, kept: false },
  ])("follows the filler choice the request carries: $name", async ({ organization, query, saved, kept }) => {
    const { call, xai } = harness({ organization, orgMeansForMembers: () => true, preference: () => saved });
    xai.transcribe.mockResolvedValueOnce({ text: "Euh, peux-tu regarder le billet euh de CONTOSO?" });
    const out = await call({ method: "POST", path: `/api/bots/b-quasar/voice/transcribe?language=fr${query}`, raw: WAV, contentType: "audio/wav" });
    expect(out.status).toBe(200);
    expect(out.body.text).toBe(kept ? "Euh, peux-tu regarder le billet euh de CONTOSO?" : "Peux-tu regarder le billet de CONTOSO?");
  });

  it.each([
    { language: "auto", announced: "de", heard: "Er kommt um acht Uhr", clean: "Er kommt um acht Uhr" },
    { language: "auto", announced: undefined, heard: "Er kommt um acht Uhr", clean: "Er kommt um acht Uhr" },
    { language: "pt-BR", announced: undefined, heard: "Um casa e um carro", clean: "Um casa e um carro" },
    { language: "auto", announced: undefined, heard: "Um casa e um carro", clean: "Um casa e um carro" },
    { language: "fr", announced: "fr", heard: "Coupe une plaque de 5 mm", clean: "Coupe une plaque de 5 mm" },
    { language: "en", announced: "en", heard: "Take him to the ER now", clean: "Take him to the ER now" },
    { language: "auto", announced: undefined, heard: "Tu viens, euh?", clean: "Tu viens?" },
    // the provider says it heard English: "um" is a sound there
    { language: "auto", announced: "en", heard: "Um, so the uh server is down.", clean: "So the server is down." },
    { language: "auto", announced: undefined, heard: "Um, so the uh server is down.", clean: "Um, so the server is down." },
  ])("an upload keeps the words of its language ($language, announced $announced): $heard", async ({ language, announced, heard, clean }) => {
    const { call, xai } = harness({ orgMeansForMembers: () => true });
    for (const [choice, text] of [["1", clean], ["0", heard]]) {
      xai.transcribe.mockResolvedValueOnce({ text: heard, ...(announced ? { language: announced } : {}) });
      const out = await call({ method: "POST", path: `/api/bots/b-quasar/voice/transcribe?language=${language}&removeFillers=${choice}`, raw: WAV, contentType: "audio/wav" });
      expect(out.body.text).toBe(text);
    }
  });

  it("passes xAI's end of turn confidence to the page", () => {
    expect(listenTranscriptFrame({ text: "euh", final: false, speechFinal: false, endOfTurnConfidence: 0.1 }))
      .toEqual({ type: "transcript", text: "euh", final: false, speechFinal: false, endOfTurnConfidence: 0.1 });
    expect(listenTranscriptFrame({ text: "ok", final: true, speechFinal: true, confidence: 0.9 }))
      .toEqual({ type: "transcript", text: "ok", final: true, speechFinal: true, confidence: 0.9 });
  });

  it("refuses audio it does not recognize", async () => {
    const { call, xai } = harness({ orgMeansForMembers: () => true });
    const out = await call({ method: "POST", path: "/api/bots/b-quasar/voice/transcribe", raw: new Uint8Array([1, 2, 3, 4, 5]), contentType: "audio/wav" });
    expect(out.status).toBe(415);
    expect(xai.transcribe).not.toHaveBeenCalled();
  });

  it("never echoes the key in a provider error", async () => {
    const { call } = harness({
      orgMeansForMembers: () => true,
      xai: {
        listVoices: async () => { throw new Error(`bad key ${ORG_KEY}`); },
        synthesize: async () => { throw new Error(`bad key ${ORG_KEY}`); },
        transcribe: async () => { throw new Error("nope"); },
      },
    });
    const voices = await call({ method: "GET", path: "/api/bots/b-quasar/voice/voices" });
    expect(voices.status).toBe(502);
    expect(leaks(voices.body)).toBe(false);
    const speak = await call({ method: "POST", path: "/api/bots/b-quasar/voice/speak", body: { text: "hi" } });
    expect(leaks(speak.body)).toBe(false);
  });

  it("lists voices with labels only", async () => {
    const { call } = harness({ orgMeansForMembers: () => true });
    const out = await call({ method: "GET", path: "/api/bots/b-quasar/voice/voices" });
    expect(out.body).toEqual({ voices: [{ id: "ara", label: "Ara" }, { id: "eve", label: "Eve" }], provider: "xai", key: { source: "org-key", last4: "t6Yb" } });
  });

  it("rate limits each person", async () => {
    const { call, advance } = harness({ orgMeansForMembers: () => true });
    for (let i = 0; i < VOICE_MODE_RATE.max; i++) await call({ method: "GET", path: "/api/bots/b-quasar/voice/voices" });
    expect((await call({ method: "GET", path: "/api/bots/b-quasar/voice/voices" })).status).toBe(429);
    advance(VOICE_MODE_RATE.windowMs);
    expect((await call({ method: "GET", path: "/api/bots/b-quasar/voice/voices" })).status).toBe(200);
  });

  it("answers the wrong method with 405", async () => {
    const { call } = harness();
    expect((await call({ method: "POST", path: "/api/bots/b-quasar/voice/status" })).status).toBe(405);
  });
});

describe("audioMime", () => {
  it("knows WAV, Ogg and WebM by their bytes", () => {
    expect(audioMime(WAV, "")).toBe("audio/wav");
    expect(audioMime(new Uint8Array([0x4f, 0x67, 0x67, 0x53]), "audio/ogg")).toBe("audio/ogg");
    expect(audioMime(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]), "audio/webm")).toBe("audio/webm");
    expect(audioMime(new Uint8Array([0, 1, 2, 3]), "audio/wav")).toBeNull();
  });
});

describe("voice mode uses the key that has funds (2026-10-28)", () => {
  const CREDITS = "The xAI account needs credits to generate speech.";
  const REJECTED = "xAI rejected the key or its TTS permissions. Check the xAI key in Settings.";

  it("lists every key in order, the person's voice key first", async () => {
    const out = await resolveVoiceKeys({
      organization: true, orgMeansForMembers: () => true, serverKey: () => ORG_KEY, hasOwnKey: () => true,
      resolveOwnKey: async () => ({ ok: true, key: OWN_KEY, fingerprint: "fp" }), personalKey: () => MINE_KEY,
    }, { principalId: "p-ada", sub: "sub-ada" });
    expect(out).toEqual({ ok: true, keys: [
      { key: MINE_KEY, via: "speaker-key", source: "voice-key", last4: "6Rf8", payerPrincipalId: "p-ada" },
      { key: OWN_KEY, via: "speaker-key", source: "perspicax-key", last4: "c0Je", payerPrincipalId: "p-ada" },
      { key: ORG_KEY, via: "org-key", source: "org-key", last4: "t6Yb" },
    ] });
  });

  it("serves a connected account and an API key, and asks before a paid fallback under a policy", async () => {
    const account = "grok-account-token-fixture";
    const policy = { aspect: "voice" as const, personalKeysEnabled: true, allowPersonalWhenActingAs: false, paidKeyConfirmed: false };
    const withAccount = await resolveVoiceKeys({
      organization: true, orgMeansForMembers: () => true, serverKey: () => ORG_KEY, hasOwnKey: () => false, resolveOwnKey: async () => ({ ok: false as const, error: "no_key" as const }),
      grokAccount: async () => account, credentialPolicy: () => policy,
    }, { principalId: "p-ada" });
    expect(withAccount).toMatchObject({ ok: true, keys: [{ source: "grok-account" }] });
    const withKey = await resolveVoiceKeys({
      organization: true, orgMeansForMembers: () => true, serverKey: () => undefined, hasOwnKey: () => false, resolveOwnKey: async () => ({ ok: false as const, error: "no_key" as const }),
      personalKey: () => MINE_KEY, credentialPolicy: () => policy,
    }, { principalId: "p-ada" });
    expect(withKey).toMatchObject({ ok: true, keys: [{ source: "voice-key" }] });
    const asked = await resolveVoiceKeys({
      organization: true, orgMeansForMembers: () => true, serverKey: () => ORG_KEY, hasOwnKey: () => true,
      resolveOwnKey: async () => ({ ok: true, key: OWN_KEY, fingerprint: "fp" }),
      credentialPolicy: () => policy,
    }, { principalId: "p-ada", sub: "sub-ada" });
    // no account, so the personal key is the first form, not a fallback
    expect(asked).toMatchObject({ ok: true, keys: [{ source: "perspicax-key" }] });
    const acting = await resolveVoiceKeys({
      organization: true, orgMeansForMembers: () => true, serverKey: () => ORG_KEY, hasOwnKey: () => true,
      resolveOwnKey: async () => ({ ok: true, key: OWN_KEY, fingerprint: "fp" }),
      personalKey: () => MINE_KEY,
      credentialPolicy: () => ({ ...policy, actingAs: "service-desk" }),
    }, { principalId: "p-ada", sub: "sub-ada" });
    expect(acting).toMatchObject({ ok: true, keys: [{ source: "org-key" }] });
    const blocked = await resolveVoiceKeys({
      organization: true, orgMeansForMembers: () => true, serverKey: () => undefined, hasOwnKey: () => false, resolveOwnKey: async () => ({ ok: false as const, error: "no_key" as const }),
      personalKey: () => MINE_KEY,
      credentialPolicy: () => ({ ...policy, actingAs: "service-desk" }),
    }, { principalId: "p-ada" });
    expect(blocked).toMatchObject({ ok: false, cause: "act_as_personal_refused" });
  });

  it("still serves with the person's voice key when Perspicax cannot be reached", async () => {
    const deps = { organization: true, orgMeansForMembers: () => true, serverKey: () => undefined, hasOwnKey: () => true, resolveOwnKey: async () => ({ ok: false as const, error: "unreachable" as const }) };
    expect(await resolveVoiceKeys({ ...deps, personalKey: () => MINE_KEY }, { principalId: "p-ada", sub: "sub-ada" })).toMatchObject({ ok: true, keys: [{ source: "voice-key" }] });
    expect(await resolveVoiceKeys(deps, { principalId: "p-ada", sub: "sub-ada" })).toEqual({ ok: false, cause: "perspicax_unreachable" });
  });

  it("speaks on the next key when the first has no credits, names both, and remembers it for the next sentences", async () => {
    const lines: string[] = [];
    const { call, xai, usage, advance } = harness({
      orgMeansForMembers: () => true,
      log: (line) => lines.push(line),
      ownKeys: { "sub-ada": OWN_KEY },
      personalKey: () => MINE_KEY,
    });
    xai.synthesizeStream.mockImplementation(async (_text, _voice, key) => {
      if (key === MINE_KEY) throw new Error(CREDITS);
      return { body: new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new Uint8Array([1])); controller.close(); } }), sampleRate: 24_000 };
    });
    const first = await call({ method: "POST", path: "/api/bots/b-quasar/voice/stream", body: { text: "Bonjour." } });
    expect(first.status).toBe(200);
    expect(first.headers).toMatchObject({ "x-voice-key": "perspicax-key:c0Je", "x-voice-key-skipped": "voice-key:6Rf8:quota" });
    expect(xai.synthesizeStream.mock.calls.map((args) => args[2])).toEqual([MINE_KEY, OWN_KEY]);
    expect(usage[0]).toMatchObject({ via: "speaker-key", payerPrincipalId: "p-ada", model: "grok-tts" });
    expect(lines).toContain("[voice-mode] xAI stream refused the person's voice key ···6Rf8 (quota): trying the person's Perspicax key ···c0Je");
    expect(leaks(lines)).toBe(false);
    // the next sentence goes straight to the key that works: no 402 round trip
    const second = await call({ method: "POST", path: "/api/bots/b-quasar/voice/stream", body: { text: "Encore." } });
    expect(second.status).toBe(200);
    expect(xai.synthesizeStream.mock.calls.map((args) => args[2])).toEqual([MINE_KEY, OWN_KEY, OWN_KEY]);
    // the status says which key serves now and why the first is set aside
    const status = await call({ method: "GET", path: "/api/bots/b-quasar/voice/status" });
    expect(status.body).toMatchObject({
      available: true, via: "speaker-key", key: { source: "perspicax-key", last4: "c0Je" },
      keys: [{ source: "perspicax-key", last4: "c0Je" }, { source: "org-key", last4: "t6Yb" }, { source: "voice-key", last4: "6Rf8", refused: "quota" }],
    });
    // once the refusal is forgotten (credits may be back) the voice key is tried first again
    advance(VOICE_KEY_REFUSAL_TTL_MS);
    xai.synthesizeStream.mockClear();
    xai.synthesizeStream.mockResolvedValue({ body: new ReadableStream<Uint8Array>({ start(controller) { controller.close(); } }), sampleRate: 24_000 });
    await call({ method: "POST", path: "/api/bots/b-quasar/voice/stream", body: { text: "Refait." } });
    expect(xai.synthesizeStream.mock.calls[0]![2]).toBe(MINE_KEY);
  });

  it("transcribes on the organization's key when both of the person's keys are refused, and the answer names them", async () => {
    const { call, xai } = harness({ orgMeansForMembers: () => true, ownKeys: { "sub-ada": OWN_KEY }, personalKey: () => MINE_KEY });
    xai.transcribe.mockImplementation(async (_audio, _mime, key) => {
      if (key === MINE_KEY) throw new Error(CREDITS);
      if (key === OWN_KEY) throw new Error(REJECTED);
      return { text: "allo" };
    });
    const out = await call({ method: "POST", path: "/api/bots/b-quasar/voice/transcribe", raw: WAV, contentType: "audio/wav" });
    expect(out.status).toBe(200);
    expect(out.body).toEqual({ text: "allo", key: { source: "org-key", last4: "t6Yb" }, skipped: [
      { source: "voice-key", last4: "6Rf8", failure: "quota" }, { source: "perspicax-key", last4: "c0Je", failure: "key" },
    ] });
    expect(leaks(out.body)).toBe(false);
  });

  it("names the first cause when every key is out of funds, with the org key behind it", async () => {
    const lines: string[] = [];
    const { call, xai } = harness({ orgMeansForMembers: () => true, log: (line) => lines.push(line), ownKeys: { "sub-ada": OWN_KEY } });
    xai.synthesize.mockRejectedValue(new Error(CREDITS));
    const out = await call({ method: "POST", path: "/api/bots/b-quasar/voice/speak?locale=en", body: { text: "Bonjour." } });
    expect(out.status).toBe(502);
    expect(out.body).toEqual({
      error: "No call was placed: your xAI key in Perspicax is out of credits. Add credits to that xAI account, or change the key in Perspicax (Providers > Grok), then call back. Your organization's xAI key is out of credits.",
      code: "out_of_credits", failure: "quota", out_of_credits: true, key: { source: "perspicax-key", last4: "c0Je" },
      tried: [{ source: "perspicax-key", last4: "c0Je", failure: "quota" }, { source: "org-key", last4: "t6Yb", failure: "quota" }],
    });
    expect(xai.synthesize).toHaveBeenCalledTimes(2);
    expect(lines.some((line) => line.includes("xAI speak failed (org-key, organization's key ···t6Yb)"))).toBe(true);
    expect(leaks(out.body) || leaks(lines)).toBe(false);
  });

  it("stays on the key that is rate limited or down: another key would not help", async () => {
    const { call, xai } = harness({ ownKeys: { "sub-ada": OWN_KEY } });
    xai.synthesize.mockRejectedValue(new Error("xAI is rate-limiting speech. Wait a moment and try again."));
    const out = await call({ method: "POST", path: "/api/bots/b-quasar/voice/speak", body: { text: "Bonjour." } });
    expect(out.status).toBe(502);
    expect(out.body).toMatchObject({ failure: "busy", key: { source: "perspicax-key", last4: "c0Je" } });
    expect(out.body.tried).toBeUndefined();
    expect(xai.synthesize).toHaveBeenCalledTimes(1);
  });

  it("only ever has one key on a solo server, named as the server's", async () => {
    const { call } = harness({ organization: false, speaker: () => ({ principalId: "" }) });
    const out = await call({ method: "GET", path: "/api/bots/b-quasar/voice/status" });
    // Shared speech keys now advertise reply synthesis as well.
    expect(out.body).toEqual({ provider: "xai", available: true, readAloud: true, realtime: false, via: "server", duplex: true, chosen: { tts: "auto", stt: "auto" }, key: { source: "server", last4: "t6Yb" }, keys: [{ source: "server", last4: "t6Yb" }], providers: { tts: ["xai"], stt: ["xai"] }, tts: "xai", stt: "xai" });
  });

  const ACCOUNT = "grk-ACCOUNTfake1Aa2Bb3Cc4Dd";

  it("tries the connected Grok account before any API key", async () => {
    const out = await resolveVoiceKeys({
      organization: true, orgMeansForMembers: () => true, serverKey: () => ORG_KEY, hasOwnKey: () => true,
      resolveOwnKey: async () => ({ ok: true, key: OWN_KEY, fingerprint: "fp" }), personalKey: () => MINE_KEY,
      grokAccount: async () => ACCOUNT,
    }, { principalId: "p-ada", sub: "sub-ada" });
    expect(out.ok && out.keys.map((key) => key.source)).toEqual(["grok-account", "voice-key", "perspicax-key", "org-key"]);
    expect(out.ok && out.keys[0]).toMatchObject({ via: "speaker-key", source: "grok-account", last4: "c4Dd", payerPrincipalId: "p-ada" });
  });

  const ORG_ACCOUNT = "grk-ORGACCOUNTfake5Ee6Ff7Gg8Hh";

  describe.each(["/api/bots/b-quasar/voice/speak", "/api/tts/speak"])("read-aloud binding on %s", (path) => {
    it("binds the account that served after a credit refusal, even after the refusal expires", async () => {
      const { call, xai, usage, advance } = harness({
        grokAccount: async () => ACCOUNT, orgAccount: async () => ORG_ACCOUNT,
        orgMeansForMembers: () => true, serverKey: () => undefined,
      });
      xai.synthesize.mockRejectedValueOnce(new Error("The xAI account needs credits to generate speech."));
      const body = { text: "First.", readAloud: true };
      const first = await call({ method: "POST", path, body });
      expect(first.status).toBe(200);
      const readAloudBinding = first.headers?.["x-read-aloud-binding"];
      expect(readAloudBinding).toEqual(expect.any(String));
      advance(VOICE_KEY_REFUSAL_TTL_MS);
      const next = await call({ method: "POST", path, body: { ...body, text: "Next.", readAloudBinding } });
      expect(next.status).toBe(200);
      expect(next.headers?.["x-read-aloud-binding"]).toBe(readAloudBinding);
      expect(xai.synthesize.mock.calls.map((args) => args[2])).toEqual([ACCOUNT, ORG_ACCOUNT, ORG_ACCOUNT]);
      expect(usage.map((entry) => entry.via)).toEqual(["org-key", "org-key"]);
    });

    it("retries a newly refused voice on the same bound account", async () => {
      const { call, xai } = harness({ grokAccount: async () => ACCOUNT, personalKey: () => MINE_KEY });
      const body = { text: "First.", voice: "eve", readAloud: true };
      const first = await call({ method: "POST", path, body });
      expect(first.status).toBe(200);
      const readAloudBinding = first.headers?.["x-read-aloud-binding"];
      expect(readAloudBinding).toEqual(expect.any(String));
      xai.synthesize.mockRejectedValueOnce(new Error(refusal(404, {}, { voice: true })));
      const next = await call({ method: "POST", path, body: { ...body, text: "Next.", readAloudBinding } });
      expect(next.status).toBe(200);
      expect(next.headers?.["x-read-aloud-binding"]).toBe(readAloudBinding);
      expect(xai.synthesize.mock.calls.map(([, voice, key]) => [voice, key])).toEqual([["eve", ACCOUNT], ["eve", ACCOUNT], [undefined, ACCOUNT]]);
    });

    it("keeps the default voice after an unknown saved voice even when the refusal expires", async () => {
      const { call, xai, advance } = harness({ grokAccount: async () => ACCOUNT, legacyChoice: () => ({ provider: "xai", voice: "eve" }) });
      xai.synthesize.mockRejectedValueOnce(new Error(refusal(404, {}, { voice: true })));
      const body = { text: "First.", readAloud: true, ...(path.startsWith("/api/bots") ? { voice: "eve" } : {}) };
      const first = await call({ method: "POST", path, body });
      expect(first.status).toBe(200);
      const readAloudBinding = first.headers?.["x-read-aloud-binding"];
      expect(readAloudBinding).toEqual(expect.any(String));
      advance(VOICE_KEY_REFUSAL_TTL_MS);
      const next = await call({ method: "POST", path, body: { ...body, text: "Next.", readAloudBinding } });
      expect(next.status).toBe(200);
      expect(next.headers?.["x-read-aloud-binding"]).toBe(readAloudBinding);
      expect(xai.synthesize.mock.calls.map(([, voice, key]) => [voice, key])).toEqual([["eve", ACCOUNT], [undefined, ACCOUNT], [undefined, ACCOUNT]]);
    });
  });

  it("places the organization's Grok account after the person's own forms and before the organization's key (#5200)", async () => {
    const out = await resolveVoiceKeys({
      organization: true, orgMeansForMembers: () => true, serverKey: () => ORG_KEY, hasOwnKey: () => true,
      resolveOwnKey: async () => ({ ok: true, key: OWN_KEY, fingerprint: "fp" }), personalKey: () => MINE_KEY,
      grokAccount: async () => ACCOUNT, orgAccount: async () => ORG_ACCOUNT,
    }, { principalId: "p-ada", sub: "sub-ada" });
    expect(out.ok && out.keys.map((key) => key.source)).toEqual(["grok-account", "voice-key", "perspicax-key", "org-account", "org-key"]);
    // the organization pays, and a sign-in that renews has no last four to show
    expect(out.ok && out.keys[3]).toEqual({ key: ORG_ACCOUNT, via: "org-key", source: "org-account", last4: null });
  });

  it("serves a person who has nothing of their own on the organization's Grok account, with no API key at all (#5200)", async () => {
    const { call, xai } = harness({ orgMeansForMembers: () => true, serverKey: () => undefined, orgAccount: async () => ORG_ACCOUNT });
    const status = await call({ method: "GET", path: "/api/bots/b-quasar/voice/status" });
    expect(status.body).toMatchObject({ available: true, via: "org-key", key: { source: "org-account", last4: null }, keys: [{ source: "org-account", last4: null }] });
    const out = await call({ method: "POST", path: "/api/bots/b-quasar/voice/speak", body: { text: "Bonjour." } });
    expect(out.status).toBe(200);
    expect(xai.synthesize.mock.calls.map((args) => args[2])).toEqual([ORG_ACCOUNT]);
    expect(JSON.stringify([status.body, out.body ?? null])).not.toContain(ORG_ACCOUNT);
  });

  it("gives the organization's Grok account only to the people the organization's voice was given to, like its key (#5200)", async () => {
    const base = { organization: true, orgMeansForMembers: () => true, serverKey: () => ORG_KEY, hasOwnKey: () => false, resolveOwnKey: async () => ({ ok: false as const, error: "no_key" as const }), orgAccount: async () => ORG_ACCOUNT };
    const refused = await resolveVoiceKeys({ ...base, serverKeyAllowed: () => false }, { principalId: "p-ada" });
    expect(refused).toEqual({ ok: false, cause: "server_engine_not_allowed" });
    // the account alone, refused the same way: never "no credentials" when one exists
    const accountOnly = await resolveVoiceKeys({ ...base, serverKey: () => undefined, serverKeyAllowed: () => false }, { principalId: "p-ada" });
    expect(accountOnly).toEqual({ ok: false, cause: "server_engine_not_allowed" });
    const given = await resolveVoiceKeys({ ...base, serverKeyAllowed: () => true }, { principalId: "p-ada" });
    expect(given.ok && given.keys.map((key) => key.source)).toEqual(["org-account", "org-key"]);
  });

  it("never lists the same sign-in twice when the person's own account is the organization's (#5200)", async () => {
    const out = await resolveVoiceKeys({
      organization: true, orgMeansForMembers: () => true, serverKey: () => ORG_KEY, hasOwnKey: () => false, resolveOwnKey: async () => ({ ok: false as const, error: "no_key" as const }),
      grokAccount: async () => ACCOUNT, orgAccount: async () => ACCOUNT,
    }, { principalId: "p-ada" });
    expect(out.ok && out.keys.map((key) => key.source)).toEqual(["grok-account", "org-key"]);
  });

  it("reads the organization's Grok account once per resolution, given or refused (#5200)", async () => {
    const base = { organization: true, orgMeansForMembers: () => true, hasOwnKey: () => false, resolveOwnKey: async () => ({ ok: false as const, error: "no_key" as const }) };
    for (const serverKey of [() => ORG_KEY, () => undefined]) {
      for (const allowed of [true, false]) {
        for (const value of [ORG_ACCOUNT, undefined]) {
          const orgAccount = vi.fn(async () => value);
          await resolveVoiceKeys({ ...base, serverKey, serverKeyAllowed: () => allowed, orgAccount }, { principalId: "p-ada" });
          expect([allowed, value, orgAccount.mock.calls.length <= 1]).toEqual([allowed, value, true]);
        }
      }
    }
  });

  it("a disabled person and a solo server get no organization account (#5200)", async () => {
    const base = { serverKey: () => ORG_KEY, hasOwnKey: () => false, resolveOwnKey: async () => ({ ok: false as const, error: "no_key" as const }), orgAccount: vi.fn(async () => ORG_ACCOUNT) };
    expect(await resolveVoiceKeys({ ...base, organization: true, orgMeansForMembers: () => true }, { principalId: "p-ada", disabled: true })).toEqual({ ok: false, cause: "payer_disabled" });
    const solo = await resolveVoiceKeys({ ...base, organization: false }, { principalId: "" });
    expect(solo.ok && solo.keys.map((key) => key.source)).toEqual(["server"]);
    expect(base.orgAccount).not.toHaveBeenCalled();
  });

  it("under a policy, moves from the person's account to the organization's account without asking, and asks only before the paid key (#5200)", async () => {
    const policy = { aspect: "voice" as const, personalKeysEnabled: true, allowPersonalWhenActingAs: false, paidKeyConfirmed: false };
    const base = { organization: true, orgMeansForMembers: () => true, serverKey: () => ORG_KEY, hasOwnKey: () => false, resolveOwnKey: async () => ({ ok: false as const, error: "no_key" as const }), orgAccount: async () => ORG_ACCOUNT };
    const both = await resolveVoiceKeys({ ...base, grokAccount: async () => ACCOUNT, credentialPolicy: () => policy }, { principalId: "p-ada" });
    expect(both.ok && both.keys.map((key) => key.source)).toEqual(["grok-account", "org-account"]);
    expect(both).toMatchObject({ confirm: { from: "personal-account", to: "org-key", form: "org-key", via: "org-key", aspect: "voice" } });
    const alone = await resolveVoiceKeys({ ...base, credentialPolicy: () => policy }, { principalId: "p-ada" });
    expect(alone.ok && alone.keys.map((key) => key.source)).toEqual(["org-account"]);
    expect(alone).toMatchObject({ confirm: { from: "org-account", to: "org-key" } });
    // Act as may not use the person's own account: the organization's still serves
    const acting = await resolveVoiceKeys({ ...base, grokAccount: async () => ACCOUNT, credentialPolicy: () => ({ ...policy, actingAs: "service-desk" }) }, { principalId: "p-ada" });
    expect(acting.ok && acting.keys.map((key) => key.source)).toEqual(["org-account"]);
  });

  // A phone line keeps this person's accounts. A paid key enters the list
  // only when paidKeyConfirmed is set (same setting as the in-app voice).
  // Never another person's token.
  it("a phone line keeps this person's accounts and paid keys only when permitted (#5180)", async () => {
    const policy = { aspect: "voice" as const, personalKeysEnabled: true, allowPersonalWhenActingAs: false, paidKeyConfirmed: false };
    const BEN = "grk-BEN-other-person-99998888";
    const deps = {
      organization: true, orgMeansForMembers: () => true, serverKey: () => ORG_KEY, hasOwnKey: (sub: string) => sub === "sub-ada",
      resolveOwnKey: async (sub: string) => (sub === "sub-ada" ? { ok: true as const, key: OWN_KEY, fingerprint: "fp" } : { ok: false as const, error: "no_key" as const }),
      personalKey: (speaker: { principalId: string }) => (speaker.principalId === "p-ada" ? MINE_KEY : undefined),
      grokAccount: async (speaker: { principalId: string }) => (speaker.principalId === "p-ada" ? ACCOUNT : BEN),
      orgAccount: async () => ORG_ACCOUNT,
      credentialPolicy: () => policy,
    };
    const line = await resolveVoiceKeys(deps, { principalId: "p-ada", sub: "sub-ada" }, undefined, { phoneLine: true });
    expect(line.ok && line.keys.map((key) => key.source)).toEqual(["grok-account", "org-account"]);
    expect(line).toMatchObject({ confirm: { from: "personal-account", to: "personal-key", form: "personal-key", via: "voice-key", aspect: "voice" } });
    expect(JSON.stringify(line)).not.toContain(BEN);
    expect(JSON.stringify(line)).not.toContain(MINE_KEY);
    const permitted = await resolveVoiceKeys({ ...deps, credentialPolicy: () => ({ ...policy, paidKeyConfirmed: true }) }, { principalId: "p-ada", sub: "sub-ada" }, undefined, { phoneLine: true });
    expect(permitted.ok && permitted.keys.map((key) => key.source)).toEqual(["grok-account", "voice-key", "perspicax-key", "org-account", "org-key"]);
    expect(permitted.ok && permitted.keys.map((key) => key.key)).toEqual([ACCOUNT, MINE_KEY, OWN_KEY, ORG_ACCOUNT, ORG_KEY]);
    const app = await resolveVoiceKeys(deps, { principalId: "p-ada", sub: "sub-ada" });
    expect(app.ok && app.keys.map((key) => key.source)).toEqual(["grok-account", "org-account"]);
    const acting = await resolveVoiceKeys({ ...deps, credentialPolicy: () => ({ ...policy, actingAs: "service-desk" }) }, { principalId: "p-ada", sub: "sub-ada" }, undefined, { phoneLine: true });
    expect(acting.ok && acting.keys.map((key) => key.source)).toEqual(["org-account"]);
    expect(acting).toMatchObject({ confirm: { from: "org-account", to: "org-key" } });
    const keysOff = await resolveVoiceKeys({ ...deps, credentialPolicy: () => ({ ...policy, personalKeysEnabled: false }) }, { principalId: "p-ada", sub: "sub-ada" }, undefined, { phoneLine: true });
    expect(keysOff.ok && keysOff.keys.map((key) => key.source)).toEqual(["grok-account", "org-account"]);
    expect(keysOff).toMatchObject({ confirm: { to: "org-key" } });
  });

  // M-20261126-145: the failure now names the first cause (the person's account
  // refused); the organization's account behind it ran dry, so the offer to go
  // on with the paid key still comes with it
  it("still offers the paid key when the first cause is a refusal and an account behind it is dry", async () => {
    const policy = { aspect: "voice" as const, personalKeysEnabled: true, allowPersonalWhenActingAs: false, paidKeyConfirmed: false };
    const { call, xai } = harness({ orgMeansForMembers: () => true, grokAccount: async () => ACCOUNT, orgAccount: async () => ORG_ACCOUNT, credentialPolicy: () => policy });
    xai.synthesize.mockImplementation(async (_text, _voice, key) => {
      throw new Error(key === ACCOUNT ? refusal(401) : CREDITS);
    });
    const out = await call({ method: "POST", path: "/api/bots/b-quasar/voice/speak?locale=en", body: { text: "Hello." } });
    expect(out.status).toBe(502);
    expect(out.body).toMatchObject({ failure: "key", key: { source: "grok-account", last4: "c4Dd" }, confirm: { to: "org-key", aspect: "voice" } });
    expect(out.body.error).toMatch(/^No call was placed: your connected Grok account was refused\. /);
  });

  it("speaks on the API key when the connected account is out of credits", async () => {
    const { call, xai } = harness({ grokAccount: async () => ACCOUNT, ownKeys: { "sub-ada": OWN_KEY } });
    xai.synthesize.mockImplementation(async (_text, _voice, key) => {
      if (key === ACCOUNT) throw new Error(CREDITS);
      return { bytes: new Uint8Array([1]), mime: "audio/mpeg" as const };
    });
    const out = await call({ method: "POST", path: "/api/bots/b-quasar/voice/speak", body: { text: "Bonjour." } });
    expect(out.status).toBe(200);
    expect(xai.synthesize.mock.calls.map((args) => args[2])).toEqual([ACCOUNT, OWN_KEY]);
    expect(JSON.stringify(out)).not.toContain(ACCOUNT);
  });

  it("says why in one line when the account and every API key are out of credits, and places no call", async () => {
    const { call, xai } = harness({ orgMeansForMembers: () => true, grokAccount: async () => ACCOUNT, ownKeys: { "sub-ada": OWN_KEY } });
    xai.synthesize.mockRejectedValue(new Error(CREDITS));
    const out = await call({ method: "POST", path: "/api/bots/b-quasar/voice/speak?locale=en", body: { text: "Bonjour." } });
    expect(out.status).toBe(502);
    expect(out.body.error).toBe("No call was placed: your connected Grok account is out of credits. Add credits on the connected Grok account, then call back. Your xAI key in Perspicax and your organization's xAI key are out of credits.");
    expect(out.body.failure).toBe("quota");
    expect(xai.synthesize).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(out.body)).not.toContain(ACCOUNT);
    expect(leaks(out.body)).toBe(false);
    const french = await call({ method: "POST", path: "/api/bots/b-quasar/voice/speak?locale=fr-CA", body: { text: "Bonjour.", language: "fr" } });
    expect(french.body.error).toBe("Aucun appel : ton compte Grok connecté n'a plus de crédits. Ajoute du crédit au compte Grok connecté, puis rappelle. Ta clé xAI dans Perspicax et la clé xAI de ton organisation n'ont plus de crédits.");
  });

  it("a solo server tries the connected account, then its own key", async () => {
    const { call } = harness({ organization: false, speaker: () => ({ principalId: "" }), grokAccount: async () => ACCOUNT });
    const out = await call({ method: "GET", path: "/api/bots/b-quasar/voice/status" });
    expect(out.body).toMatchObject({
      available: true, via: "speaker-key",
      key: { source: "grok-account", last4: "c4Dd" },
      keys: [{ source: "grok-account", last4: "c4Dd" }, { source: "server", last4: "t6Yb" }],
    });
    expect(JSON.stringify(out.body)).not.toContain(ACCOUNT);
  });

  // M-20261126-145: a saved voice the account does not know is the name, never
  // the credential. Speech asks the same account back on its own default
  // voice, as a call already does (#5179), and the next sentence goes there
  // at once instead of paying a refusal per sentence.
  it.each(["speak", "stream"] as const)("asks the connected account back on its own default voice when it does not know the saved one (%s)", async (action) => {
    const lines: string[] = [];
    const { call, xai } = harness({ grokAccount: async () => ACCOUNT, log: (line) => lines.push(line) });
    const unknown = () => new Error(refusal(404, {}, { voice: true }));
    xai.synthesize.mockImplementation(async (_text, voice, key) => {
      if (key === ACCOUNT && voice) throw unknown();
      return { bytes: new Uint8Array([1]), mime: "audio/mpeg" as const };
    });
    const pcm = () => ({ body: new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new Uint8Array([1])); controller.close(); } }), sampleRate: 24_000 });
    xai.synthesizeStream.mockImplementation(async (_text, voice, key) => {
      if (key === ACCOUNT && voice) throw unknown();
      return pcm();
    });
    const spoken = action === "speak" ? xai.synthesize : xai.synthesizeStream;
    const out = await call({ method: "POST", path: `/api/bots/b-quasar/voice/${action}`, body: { text: "Bonjour.", voice: "eve" } });
    expect(out.status).toBe(200);
    expect(spoken.mock.calls.map((args) => [args[1], args[2]])).toEqual([["eve", ACCOUNT], [undefined, ACCOUNT]]);
    // the account served: the organization's key was never asked
    expect(spoken.mock.calls.some((args) => args[2] === ORG_KEY)).toBe(false);
    expect(out.headers?.["x-voice-key"]).toBe("grok-account:c4Dd");
    expect(lines.some((line) => line.includes(`connected Grok account ···c4Dd does not know the voice "eve"`) && line.includes("its own default voice"))).toBe(true);
    expect(lines.some((line) => line.includes("refused"))).toBe(false);
    const again = await call({ method: "POST", path: `/api/bots/b-quasar/voice/${action}`, body: { text: "Ensuite.", voice: "eve" } });
    expect(again.status).toBe(200);
    expect(spoken.mock.calls.slice(2).map((args) => [args[1], args[2]])).toEqual([[undefined, ACCOUNT]]);
    expect(leaks(lines) || JSON.stringify(lines).includes(ACCOUNT)).toBe(false);
  });

  // M-20261126-145, as an organization server logged it: the connected account
  // was refused first, the organization's xAI and OpenAI keys were out of
  // credits and its ElevenLabs key was refused. The person read only the last
  // refusal ("no credits"). They now read the first real cause (the credential
  // closest to them), then one line for the organization's keys, on every
  // request, even when the refusal memory tried the account last.
  it("names the first real cause, then the organization's keys in one line, whatever order the memory tried them in", async () => {
    const OPENAI_ORG = "sk-OPENORGfake2Ab3Cd4Ef5Wa8A";
    const ELEVEN_ORG = "el-ELEVENORGfake6Gh7Ij8Kl702e";
    const lines: string[] = [];
    const openai = {
      listVoices: vi.fn(async () => []),
      synthesize: vi.fn(async (): Promise<{ bytes: Uint8Array; mime: string }> => { throw new Error("The OpenAI account needs credits to generate speech."); }),
    };
    const elevenlabs = {
      listVoices: vi.fn(async () => []),
      synthesize: vi.fn(async (): Promise<{ bytes: Uint8Array; mime: string }> => { throw new Error("ElevenLabs rejected the key or its permissions (Voices and Text to Speech). Check the ElevenLabs key in Settings > Voice."); }),
    };
    const { call, xai } = harness({
      orgMeansForMembers: () => true,
      grokAccount: async () => ACCOUNT,
      openai, elevenlabs,
      providerKeys: (provider) => provider === "openai"
        ? [{ key: OPENAI_ORG, via: "org-key", source: "org-key", last4: "Wa8A" }]
        : [{ key: ELEVEN_ORG, via: "org-key", source: "org-key", last4: "702e" }],
      log: (line) => lines.push(line),
    });
    let orgHasCredits = true;
    xai.synthesize.mockImplementation(async (_text, _voice, key) => {
      if (key === ACCOUNT) throw new Error(refusal(404));
      if (key === ORG_KEY && !orgHasCredits) throw new Error(CREDITS);
      return { bytes: new Uint8Array([1]), mime: "audio/mpeg" as const };
    });
    // the account is refused once and remembered; the organization's xAI key serves
    const first = await call({ method: "POST", path: "/api/bots/b-quasar/voice/speak?locale=fr-CA", body: { text: "Bonjour." } });
    expect(first.status).toBe(200);
    expect(first.headers?.["x-voice-key"]).toBe("org-key:t6Yb");
    // then that key runs dry: the memory now tries it before the account
    orgHasCredits = false;
    const out = await call({ method: "POST", path: "/api/bots/b-quasar/voice/speak?locale=fr-CA", body: { text: "Bonjour." } });
    expect(xai.synthesize.mock.calls.slice(2).map((args) => args[2])).toEqual([ORG_KEY, ACCOUNT]);
    expect(out.status).toBe(502);
    expect(out.body.error).toBe(
      "Aucun appel : ton compte Grok connecté a été refusé. Vérifie ton compte Grok dans Réglages > Fournisseurs. Les clés xAI et OpenAI de ton organisation n'ont plus de crédits, et la clé ElevenLabs de ton organisation a été refusée.",
    );
    // the card and the bar are about the first cause, never the last refusal
    expect(out.body).toMatchObject({ code: "voice_provider", failure: "key", key: { source: "grok-account", last4: "c4Dd" } });
    expect(out.body.out_of_credits).toBeUndefined();
    expect(out.body.tried.map((entry: { source: string; failure: string; provider?: string }) => [entry.source, entry.provider ?? "xai", entry.failure])).toEqual([
      ["grok-account", "xai", "key"], ["org-key", "xai", "quota"], ["org-key", "openai", "quota"], ["org-key", "elevenlabs", "key"],
    ]);
    const english = await call({ method: "POST", path: "/api/bots/b-quasar/voice/speak?locale=en", body: { text: "Hello." } });
    expect(english.body.error).toBe(
      "No call was placed: your connected Grok account was refused. Check your Grok account in Settings > Providers. Your organization's xAI and OpenAI keys are out of credits, and your organization's ElevenLabs key was refused.",
    );
    expect(leaks(out.body) || leaks(english.body) || leaks(lines)).toBe(false);
    for (const secret of [ACCOUNT, OPENAI_ORG, ELEVEN_ORG]) expect(JSON.stringify([out.body, english.body, lines])).not.toContain(secret.slice(4, 14));
  });

  // #5675 / M-20261128-331: a person's voice uses their Grok account first;
  // org means only when Perspicax admin allowed (default off).
  it("with grok-account, org means stay out when orgMeansForMembers is off or absent (#5675)", async () => {
    const orgAccount = vi.fn(async () => ORG_ACCOUNT);
    const base = {
      organization: true, serverKey: () => ORG_KEY, hasOwnKey: () => false,
      resolveOwnKey: async () => ({ ok: false as const, error: "no_key" as const }),
      grokAccount: async () => ACCOUNT, orgAccount, serverKeyAllowed: () => true,
    };
    for (const orgMeans of [undefined, () => false] as const) {
      const deps = orgMeans ? { ...base, orgMeansForMembers: orgMeans } : base;
      const out = await resolveVoiceKeys(deps, { principalId: "p-ada", sub: "sub-ada" });
      expect(out.ok && out.keys.map((key) => key.source)).toEqual(["grok-account"]);
      const line = await resolveVoiceKeys(deps, { principalId: "p-ada", sub: "sub-ada" }, undefined, { phoneLine: true });
      expect(line.ok && line.keys.map((key) => key.source)).toEqual(["grok-account"]);
    }
    expect(orgAccount).not.toHaveBeenCalled();
  });

  it("paidKeyConfirmed adds the personal voice key after grok-account, still without org (#5675)", async () => {
    const policy = { aspect: "voice" as const, personalKeysEnabled: true, allowPersonalWhenActingAs: false, paidKeyConfirmed: true };
    const out = await resolveVoiceKeys({
      organization: true, serverKey: () => ORG_KEY, hasOwnKey: () => false,
      resolveOwnKey: async () => ({ ok: false as const, error: "no_key" as const }),
      grokAccount: async () => ACCOUNT, personalKey: () => MINE_KEY, orgAccount: async () => ORG_ACCOUNT,
      orgMeansForMembers: () => false, credentialPolicy: () => policy,
    }, { principalId: "p-ada", sub: "sub-ada" }, undefined, { phoneLine: true });
    expect(out.ok && out.keys.map((key) => key.source)).toEqual(["grok-account", "voice-key"]);
  });

  it("when admin allows org means, org comes after the person's own (#5675)", async () => {
    const out = await resolveVoiceKeys({
      organization: true, orgMeansForMembers: () => true, serverKey: () => ORG_KEY, hasOwnKey: () => false,
      resolveOwnKey: async () => ({ ok: false as const, error: "no_key" as const }),
      grokAccount: async () => ACCOUNT, orgAccount: async () => ORG_ACCOUNT, serverKeyAllowed: () => true,
    }, { principalId: "p-ada", sub: "sub-ada" });
    expect(out.ok && out.keys.map((key) => key.source)).toEqual(["grok-account", "org-account", "org-key"]);
  });

  it("with grok-account and org means off, a dry org key is never tried and no org credits message (#5675)", async () => {
    const { call, xai } = harness({
      grokAccount: async () => ACCOUNT,
      orgMeansForMembers: () => false,
      orgAccount: async () => ORG_ACCOUNT,
    });
    xai.synthesize.mockImplementation(async (_text, _voice, key) => {
      if (key === ACCOUNT) throw new Error(CREDITS);
      if (key === ORG_KEY || key === ORG_ACCOUNT) throw new Error(CREDITS);
      return { bytes: new Uint8Array([1]), mime: "audio/mpeg" as const };
    });
    const out = await call({ method: "POST", path: "/api/bots/b-quasar/voice/speak?locale=en", body: { text: "Hello." } });
    expect(out.status).toBe(502);
    expect(xai.synthesize.mock.calls.map((args) => args[2])).toEqual([ACCOUNT]);
    // one credential only: tried stays off the body (length > 1), key names the account
    expect(out.body.tried).toBeUndefined();
    expect(out.body.key).toEqual({ source: "grok-account", last4: "c4Dd" });
    expect(String(out.body.error)).not.toMatch(/organization|organisation/i);
    expect(String(out.body.error)).toMatch(/connected Grok account is out of credits/i);
    const status = await call({ method: "GET", path: "/api/bots/b-quasar/voice/status" });
    expect(status.body.keys?.map((entry: { source: string }) => entry.source)).toEqual(["grok-account"]);
    expect(JSON.stringify(status.body)).not.toMatch(/org-key|org-account/);
  });
});

describe("voice mode with OpenAI and ElevenLabs (2026-10-29)", () => {
  const OPENAI_KEY = "sk-OPENfake1Zx2Cv3Bn4Mm8Qq";
  const ELEVEN_KEY = "el-ELEVENfake5Lk6Jh7Gf8Dd";
  function providers(options: { eleven?: () => Promise<{ bytes: Uint8Array; mime: string }>; preference?: unknown; noXai?: boolean; noOpenai?: boolean } = {}) {
    const notices: string[] = [];
    const openai = {
      listVoices: vi.fn(async (_key: string) => [{ id: "marin", label: "Marin" }]),
      synthesize: vi.fn(async (_text: string, _voice: string | undefined, _key: string, _options: { speed?: number; language?: string }) => ({ bytes: new Uint8Array([7]), mime: "audio/mpeg" })),
    };
    const elevenlabs = {
      listVoices: vi.fn(async (_key: string) => [{ id: "myClonedVoice01", label: "Me", own: true }]),
      synthesize: vi.fn(async (_text: string, _voice: string | undefined, _key: string, _options: { speed?: number; language?: string }) => (options.eleven ? options.eleven() : { bytes: new Uint8Array([9]), mime: "audio/mpeg" })),
    };
    const h = harness({
      orgMeansForMembers: () => true,
      ...(options.noXai ? { serverKey: () => undefined } : {}),
      openai,
      elevenlabs,
      providerKeys: (provider) => {
        if (provider === "openai") return options.noOpenai ? [] : [{ key: OPENAI_KEY, via: "speaker-key", source: "voice-key", last4: "8Qq", payerPrincipalId: "p-ada" }];
        return [{ key: ELEVEN_KEY, via: "speaker-key", source: "voice-key", last4: "f8Dd", payerPrincipalId: "p-ada" }];
      },
      preference: () => options.preference,
      notice: (_threadId, message) => { notices.push(message); },
    });
    return { ...h, openai, elevenlabs, notices };
  }

  it("lists only the providers the person has a key for, the chosen one first", async () => {
    const { call } = providers({ preference: { tts: "elevenlabs", stt: "openai" } });
    const out = await call({ method: "GET", path: "/api/bots/b-quasar/voice/status" });
    expect(out.body).toMatchObject({ available: true, providers: { tts: ["xai", "openai", "elevenlabs"], stt: ["xai"] }, tts: "elevenlabs", stt: "xai" });
    expect(out.body.key).toEqual({ source: "voice-key", last4: "f8Dd", provider: "elevenlabs" });
    expect(leaks(out.body)).toBe(false);
    expect(JSON.stringify(out.body)).not.toContain(ELEVEN_KEY.slice(4, 14));
  });

  it("resolves the current status choice ahead of a stale synced preference without saving it", async () => {
    const preference = { voice: "ara", speed: 1, language: "auto", tts: "openai", stt: "openai", voices: { openai: "cedar" } };
    const before = structuredClone(preference);
    const { call, xai, openai } = providers({ preference });
    expect((await call({ method: "GET", path: "/api/bots/b-quasar/voice/status" })).body.tts).toBe("openai");
    expect((await call({ method: "GET", path: "/api/bots/b-quasar/voice/status?tts=auto&stt=auto" })).body).toMatchObject({ tts: "xai", stt: "xai" });
    expect((await call({ method: "GET", path: "/api/voice/status?tts=elevenlabs&stt=auto" })).body.tts).toBe("elevenlabs");
    expect(preference).toEqual(before);
    expect((await call({ method: "GET", path: "/api/bots/b-quasar/voice/status" })).body.tts).toBe("openai");
    expect(xai.synthesize).not.toHaveBeenCalled();
    expect(openai.synthesize).not.toHaveBeenCalled();
  });

  it("speaks with the current Auto choice ahead of a stale synced OpenAI preference", async () => {
    const { call, xai, openai } = providers({ preference: { tts: "openai", voice: "ara" } });
    const out = await call({ method: "POST", path: "/api/bots/b-quasar/voice/speak", body: { text: "Bonjour", tts: "auto", voice: "eve", voices: { xai: "eve" } } });
    expect(out.status).toBe(200);
    expect(xai.synthesize.mock.calls[0]?.[1]).toBe("eve");
    expect(openai.synthesize).not.toHaveBeenCalled();
  });

  it("speaks with the provider and voice asked for, and books it under that provider", async () => {
    const { call, elevenlabs, xai, usage } = providers();
    const out = await call({ method: "POST", path: "/api/bots/b-quasar/voice/speak", body: { text: "Bonjour", tts: "elevenlabs", voice: "myClonedVoice01", speed: 1, language: "fr" } });
    expect(out.status).toBe(200);
    expect(out.headers?.["x-voice-provider"]).toBe("elevenlabs");
    expect(elevenlabs.synthesize).toHaveBeenCalledWith("Bonjour", "myClonedVoice01", ELEVEN_KEY, { speed: 1, language: "fr" });
    expect(xai.synthesize).not.toHaveBeenCalled();
    expect(usage.at(-1)).toMatchObject({ model: "elevenlabs-tts", provider: "elevenlabs", via: "speaker-key", payerPrincipalId: "p-ada", input: 7 });
  });

  it("follows the person's synced choice for this bot when the client names no provider (the iPhone)", async () => {
    const { call, openai } = providers({ preference: { voice: "eve", speed: 1, language: "auto", bots: { "b-quasar": { tts: "openai", voices: { openai: "cedar" } } } } });
    const out = await call({ method: "POST", path: "/api/bots/b-quasar/voice/speak", body: { text: "Hi" } });
    expect(out.status).toBe(200);
    expect(openai.synthesize).toHaveBeenCalledWith("Hi", "cedar", OPENAI_KEY, expect.anything());
  });

  it("falls back to another provider silently when one fails, with a line in Events", async () => {
    const { call, xai, notices } = providers({ eleven: async () => { throw new Error("ElevenLabs is rate-limiting speech. Wait a moment and try again."); } });
    const out = await call({ method: "POST", path: "/api/bots/b-quasar/voice/speak", body: { text: "Hi", tts: "elevenlabs", voice: "myClonedVoice01" } });
    expect(out.status).toBe(200);
    expect(out.headers?.["x-voice-provider"]).toBe("xai");
    // no key skipped on the page's side: the switch is silent there
    expect(out.headers?.["x-voice-key-skipped"]).toBeUndefined();
    expect(xai.synthesize).toHaveBeenCalled();
    expect(notices).toEqual(["Voice: voice went on with xAI after ElevenLabs (rate limit)"]);
    // the next sentence goes straight to the provider that works
    xai.synthesize.mockClear();
    await call({ method: "POST", path: "/api/bots/b-quasar/voice/speak", body: { text: "Again", tts: "elevenlabs" } });
    expect(xai.synthesize).toHaveBeenCalledTimes(1);
    expect(notices).toHaveLength(1);
  });

  it("lists one provider's voices, the person's own ElevenLabs voices included", async () => {
    const { call } = providers();
    const out = await call({ method: "GET", path: "/api/bots/b-quasar/voice/voices?provider=elevenlabs" });
    expect(out.body).toEqual({ voices: [{ id: "myClonedVoice01", label: "Me", own: true }], provider: "elevenlabs", key: { source: "voice-key", last4: "f8Dd", provider: "elevenlabs" } });
  });

  it("reads aloud with a voice alone, but offers no call without ears", async () => {
    const { call, elevenlabs } = providers({ noXai: true, noOpenai: true });
    const status = await call({ method: "GET", path: "/api/bots/b-quasar/voice/status" });
    expect(status.body).toMatchObject({ available: false, refusal: { cause: "no_credentials" }, providers: { tts: ["elevenlabs"], stt: [] } });
    const spoken = await call({ method: "POST", path: "/api/bots/b-quasar/voice/speak", body: { text: "Hi" } });
    expect(spoken.status).toBe(200);
    expect(elevenlabs.synthesize).toHaveBeenCalled();
    const heard = await call({ method: "POST", path: "/api/bots/b-quasar/voice/transcribe", raw: WAV, contentType: "audio/wav" });
    expect(heard.status).toBe(403);
  });

  it("refuses a voice id that is not one", async () => {
    const { call } = providers();
    const out = await call({ method: "POST", path: "/api/bots/b-quasar/voice/speak", body: { text: "Hi", tts: "openai", voice: "../etc" } });
    expect(out.status).toBe(400);
  });

  it("hears with OpenAI when the person picks it, and falls back on xAI when it fails", async () => {
    const transcribe = vi.fn(async (_audio: Uint8Array, _mime: string, _key: string) => ({ text: "Bonjour Nimbus" }));
    const notices: string[] = [];
    const { call, xai, usage } = harness({
      orgMeansForMembers: () => true,
      openai: { transcribe, synthesize: async () => ({ bytes: new Uint8Array([1]), mime: "audio/mpeg" }) },
      providerKeys: (provider) => (provider === "openai" ? [{ key: OPENAI_KEY, via: "speaker-key", source: "voice-key", last4: "8Qq", payerPrincipalId: "p-ada" }] : []),
      preference: () => ({ voice: "", speed: 1, language: "auto", stt: "openai" }),
      notice: (_thread, message) => { notices.push(message); },
    });
    const status = await call({ method: "GET", path: "/api/bots/b-quasar/voice/status" });
    expect(status.body).toMatchObject({ providers: { stt: ["xai", "openai"] }, stt: "openai" });
    const heard = await call({ method: "POST", path: "/api/bots/b-quasar/voice/transcribe?language=fr", raw: WAV, contentType: "audio/wav" });
    expect(heard.body.text).toBe("Bonjour Nimbus");
    expect(xai.transcribe).not.toHaveBeenCalled();
    expect(usage.at(-1)).toMatchObject({ model: "openai-stt", provider: "openai" });
    expect(notices.at(-1)).toContain("speech to text (whole recording, OpenAI)");
    transcribe.mockRejectedValueOnce(new Error("Could not reach OpenAI voice. Check your connection."));
    const fallback = await call({ method: "POST", path: "/api/bots/b-quasar/voice/transcribe?language=fr", raw: WAV, contentType: "audio/wav" });
    expect(fallback.body.text).toBe("hello bot");
    expect(notices).toContain("Voice: speech to text went on with xAI after OpenAI (not reachable)");
  });
});

describe("the provider a person's Auto speaks with (#4231)", () => {
  const openai = { listVoices: async () => [], synthesize: vi.fn(), transcribe: vi.fn() };
  const openaiKey = (provider: string) => (provider === "openai" ? [{ key: OWN_KEY, via: "speaker-key" as const, source: "perspicax-key" as const, last4: "c0Je", provider, payerPrincipalId: "p-ada" }] : []);
  const person = { principalId: "p-ada", sub: "sub-ada" };

  it("is what the voice providers route answers as tts: OpenAI when no xAI key serves the person", async () => {
    const { call, route } = harness({ serverKey: () => undefined, openai, providerKeys: openaiKey } as Options);
    const status = await call({ method: "GET", path: "/api/bots/b-quasar/voice/status" });
    expect(status.body.tts).toBe("openai");
    expect(await route.autoSpeakingProvider(person)).toBe("openai");
  });

  it("is xAI when an xAI key serves the person first", async () => {
    const { call, route } = harness({ orgMeansForMembers: () => true, openai, providerKeys: openaiKey } as Options);
    expect((await call({ method: "GET", path: "/api/bots/b-quasar/voice/status" })).body.tts).toBe("xai");
    expect(await route.autoSpeakingProvider(person)).toBe("xai");
  });

  it("is the first provider a key serves when the person cannot use every role, and nothing without a key", async () => {
    const voiceOnly = { listVoices: async () => [], synthesize: vi.fn() };
    const { call, route } = harness({ serverKey: () => undefined, openai: voiceOnly, providerKeys: openaiKey } as Options);
    const status = await call({ method: "GET", path: "/api/bots/b-quasar/voice/status" });
    expect(status.body.available).toBe(false);
    expect(status.body.providers.tts[0]).toBe("openai");
    expect(await route.autoSpeakingProvider(person)).toBe("openai");
    const none = harness({ serverKey: () => undefined });
    expect(await none.route.autoSpeakingProvider(person)).toBeUndefined();
  });
});

describe("a bot speaks with its owner's default voice (#9673)", () => {
  const owner: RequestAuth = { ...ada, session: { id: "s-owner", label: "web", scopes: ["client"], createdAt: 1, lastSeenAt: 1, principalId: "p-owner" } as SessionRecord } as RequestAuth;
  function shared(options: { owner?: unknown; listener?: unknown; botVoice?: string } = {}) {
    const preferences: Record<string, unknown> = { "p-owner": options.owner ?? { voice: "eve" }, "p-ada": options.listener ?? { voice: "rex" } };
    return harness({
      orgMeansForMembers: () => true,
      people: { "p-ada": { principalId: "p-ada", sub: "sub-ada" }, "p-owner": { principalId: "p-owner", sub: "sub-owner" } },
      // b-quasar is the owner's, shared with Ada; b-ada is Ada's own
      target: (_auth, botId, threadId) => ({
        botId, botName: "Quasar", threadId: threadId ?? "t-ada",
        ownerPrincipalId: botId === "b-ada" ? "p-ada" : "p-owner",
        ...(botId === "b-quasar" && options.botVoice ? { ownVoice: { provider: "xai" as const, voice: options.botVoice } } : {}),
      }),
      preference: (speaker) => preferences[speaker.principalId],
    });
  }
  /** What the app sends: the listener's own effective voice for that bot. */
  async function heard(h: ReturnType<typeof shared>, voice: string | undefined, botId = "b-quasar", auth = ada): Promise<string | undefined> {
    const body = { text: "Hi", ...(voice === undefined ? {} : { tts: "auto", voice, voices: voice ? { xai: voice } : {} }) };
    expect((await h.call({ method: "POST", path: `/api/bots/${botId}/voice/speak`, body, auth })).status).toBe(200);
    return h.xai.synthesize.mock.calls.at(-1)?.[1];
  }

  it("lets two accounts each hear their own default on their own bots", async () => {
    const h = shared();
    expect(await heard(h, "eve", "b-quasar", owner)).toBe("eve");
    expect(await heard(h, "rex", "b-ada")).toBe("rex");
  });

  it("speaks a shared bot with its owner's default, not the listener's", async () => {
    const h = shared();
    expect(await heard(h, "rex")).toBe("eve");
    // a phone that names no voice gets the same
    expect(await heard(h, undefined)).toBe("eve");
  });

  it("keeps the owner's default when neither has picked anything", async () => {
    expect(await heard(shared({ listener: {} }), "ara")).toBe("eve");
    // the owner left the voice unset: the listener's default does not take its place
    expect(await heard(shared({ owner: { voice: "" } }), "rex")).toBeUndefined();
  });

  it("lets a voice set on the bot win over the default", async () => {
    expect(await heard(shared({ owner: { voice: "eve", bots: { "b-quasar": { voices: { xai: "leo" } } } } }), "rex")).toBe("leo");
    expect(await heard(shared({ botVoice: "sal" }), "rex")).toBe("sal");
    expect(await heard(shared({ botVoice: "sal" }), "eve", "b-quasar", owner)).toBe("sal");
  });

  it("keeps what the listener picks for that bot", async () => {
    // saved for this bot
    expect(await heard(shared({ listener: { voice: "rex", bots: { "b-quasar": { voices: { xai: "rex" } } } } }), "rex")).toBe("rex");
    // a preview of another voice
    expect(await heard(shared(), "leo")).toBe("leo");
  });

  it("plays the voice previewed when another one is saved for the bot", async () => {
    // the person's own bot, and a shared one: the default previewed over a saved pick
    for (const [botId, auth] of [["b-ada", ada], ["b-quasar", ada]] as const) {
      const h = shared({ listener: { voice: "rex", bots: { [botId]: { voices: { xai: "leo" } } } } });
      const body = { text: "Hi", tts: "auto", voice: "rex", voices: { xai: "leo" } };
      expect((await h.call({ method: "POST", path: `/api/bots/${botId}/voice/speak`, body, auth })).status).toBe(200);
      expect(h.xai.synthesize.mock.calls.at(-1)?.[1]).toBe("rex");
    }
  });

  it("opens the live voice with the owner's default, not the one in the page's address", async () => {
    const sent: Array<{ session?: { voice?: string } }> = [];
    const upstream = { readyState: 1, send: (text: string) => { sent.push(JSON.parse(text)); }, close: () => {}, onopen: null as null | (() => void), onmessage: null, onerror: null, onclose: null };
    const socket = new PassThrough();
    const h = harness({
      orgMeansForMembers: () => true,
      target: (_auth, botId) => ({ botId, botName: "Quasar", threadId: "t-ada", ownerPrincipalId: "p-owner" }),
      preference: (speaker) => ({ voice: speaker.principalId === "p-owner" ? "eve" : "rex" }),
      upgrade: () => ({ socket, head: Buffer.alloc(0), release: () => {} }),
      realtime: {
        openUpstream: () => { queueMicrotask(() => upstream.onopen?.()); return upstream; },
        session: () => ({ work: async () => ({ kind: "answer" as const, text: "" }), respond: async () => true }),
      },
    });
    const req = { headers: { upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==" } };
    const res = { setHeader: () => {}, detachSocket: () => {} };
    const url = new URL("http://localhost/api/bots/b-quasar/voice/realtime?voice=rex");
    const opened = h.route({ req, res, url, path: url.pathname, method: "GET", auth: ada, json: () => {}, readBody: async () => ({}) } as unknown as RouteContext);
    await vi.waitFor(() => expect(sent[0]?.session?.voice).toBe("eve"));
    socket.destroy();
    void opened;
  });

  it("does the same for the live voice", () => {
    const url = new URL("http://localhost/api/bots/b-quasar/voice/realtime?voice=rex");
    const preference = inheritedVoicePreference({ voice: "rex" }, { voice: "eve" }, "b-quasar");
    expect(requestedChoice("realtime", url, null, preference, "b-quasar", () => "rex").voices.xai).toBe("eve");
  });
});
