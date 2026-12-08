// OpenAI and ElevenLabs as voices of voice mode, against fake servers on
// loopback: no real (paid) request is ever made.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, it } from "vitest";

import { pcmWav } from "../../shared/pcm-wav.ts";
import { listChatterboxVoices, synthesizeChatterbox } from "./chatterbox.ts";
import { grokVoiceFailure } from "./grok.ts";
import { createElevenLabsVoice, elevenLabsLanguage, elevenLabsRefusal, elevenLabsSpeed } from "./elevenlabs-voice.ts";
import { createOpenAiVoice, openAiRefusal } from "./openai-voice.ts";
import { createFishVoice } from "./fish-voice.ts";
import { wavPcm24, wavPcmStream24 } from "./installed-voice.ts";

const KEY = "sk-FAKEtest1Zx2Cv3Bn4Mm8Qq";

interface Seen { method?: string; url?: string; headers: IncomingMessage["headers"]; body: string }
const servers: Array<{ close(): void }> = [];

async function fake(handler: (req: IncomingMessage, res: ServerResponse, seen: Seen) => void): Promise<{ api: string; seen: Seen[] }> {
  const seen: Seen[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += String(chunk); });
    req.on("end", () => {
      const entry = { method: req.method, url: req.url, headers: req.headers, body };
      seen.push(entry);
      handler(req, res, entry);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  return { api: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, seen };
}

afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

async function readAll(body: ReadableStream<Uint8Array>): Promise<number[]> {
  const out: number[] = [];
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) out.push(...chunk);
  return out;
}

describe("local speech discovery", () => {
  const chat = { id: "nimbus-chat", capabilities: ["chat.completions"] };
  const image = { id: "nimbus-canvas", capabilities: ["images.generations"] };
  const dictation = { id: "nimbus-dictation", capabilities: ["audio.transcriptions"] };
  const speech = { id: "nimbus-reader", capabilities: ["audio.speech"] };
  const defaultVoice = [{ id: "", label: "Default" }];

  it.each([
    {
      name: "voice lists take precedence and carry the server default",
      routes: {
        "/v1/voices": { voices: ["ada", { id: "sage", name: "Sage" }, "ada"], default: "sage", languages: { sage: ["fr-CA"] } },
        "/v1/audio/voices": { voices: ["unused"] },
        "/v1/models": { data: [chat, image, dictation, speech] },
      },
      expected: [{ id: "ada", label: "Ada" }, { id: "sage", label: "Sage", isDefault: true }],
      model: "nimbus-reader", voice: "sage",
    },
    {
      name: "legacy voice filename strings",
      routes: { "/v1/audio/voices": { voices: ["Ada.wav"] }, "/v1/models": { data: [chat, speech] } },
      expected: [{ id: "Ada.wav", label: "Ada.wav" }], model: "nimbus-reader", voice: "Ada.wav",
    },
    {
      name: "legacy plain array of voice objects",
      routes: { "/v1/voices": { voices: [] }, "/v1/audio/voices": [{ filename: "Ada.wav", display_name: "Ada" }, { voice_id: "sage", label: "Sage" }], "/v1/models": { data: [speech] } },
      expected: [{ id: "Ada.wav", label: "Ada" }, { id: "sage", label: "Sage" }], model: "nimbus-reader", voice: "Ada.wav",
    },
    {
      name: "text models only",
      routes: { "/v1/models": { data: [chat, { id: "nimbus-text" }] } },
      expected: defaultVoice, model: "tts-1", voice: undefined,
    },
    {
      name: "a speech model without named voices",
      routes: { "/v1/models": { data: [chat, speech] } },
      expected: defaultVoice, model: "nimbus-reader", voice: undefined,
    },
    {
      name: "no listing",
      routes: {},
      expected: defaultVoice, model: "tts-1", voice: undefined,
    },
  ])("$name", async ({ routes, expected, model, voice }) => {
    const { api, seen } = await fake((req, res) => {
      if (req.url === "/v1/audio/speech") {
        res.setHeader("content-type", "audio/wav");
        return res.end(Buffer.from([82, 73]));
      }
      const payload = (routes as Record<string, unknown>)[req.url ?? ""];
      res.writeHead(payload === undefined ? 404 : 200, { "content-type": "application/json" });
      res.end(JSON.stringify(payload ?? {}));
    });
    const adapter = createOpenAiVoice({ api, catalog: true });
    expect(await listChatterboxVoices(api)).toEqual(expected);
    expect(await adapter.listVoices(KEY)).toEqual(expected);
    await synthesizeChatterbox("Bonjour", voice ?? "default", api);
    await adapter.synthesize("Bonjour", voice, KEY);
    const spoken = seen.filter(({ method }) => method === "POST");
    expect(spoken.map(({ body }) => JSON.parse(body))).toEqual(
      Array.from({ length: 2 }, () => ({ model, input: "Bonjour", ...(voice ? { voice } : {}), response_format: "wav" })),
    );
    expect(spoken[0]?.headers.authorization).toBeUndefined();
    expect(spoken[1]?.headers.authorization).toBe(`Bearer ${KEY}`);
    if ("/v1/voices" in routes && expected[0]?.id === "ada") {
      expect(seen.some(({ url }) => url === "/v1/audio/voices")).toBe(false);
    }
  });

  it.each([
    { name: "missing", listing: undefined },
    { name: "present without speech capabilities", listing: { data: [chat, { id: "nimbus-narrator" }] } },
  ])("keeps the configured model when the model list is $name", async ({ listing }) => {
    const { api, seen } = await fake((req, res) => {
      if (req.url === "/v1/models" && listing) {
        res.setHeader("content-type", "application/json");
        return res.end(JSON.stringify(listing));
      }
      if (req.url !== "/v1/audio/speech") return res.writeHead(404).end();
      res.setHeader("content-type", "audio/wav");
      res.end(Buffer.from([82, 73]));
    });
    const configured = "nimbus-narrator";
    const adapter = createOpenAiVoice({ api, catalog: true, ttsModel: configured });
    await synthesizeChatterbox("Bonjour", undefined, api, configured);
    await adapter.synthesize("Bonjour", undefined, KEY);
    expect(seen.filter(({ method }) => method === "POST").map(({ body }) => JSON.parse(body).model))
      .toEqual([configured, configured]);
  });
});

describe("OpenAI voice (server/tts/openai-voice.ts)", () => {
  it("lists advertised voices and speaks on a keyless compatible server with its own model and default", async () => {
    const { api, seen } = await fake((req, res) => {
      if (req.url === "/v1/voices") {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ voices: ["warm", { id: "reader:fr", name: "Reader" }] }));
      } else {
        res.setHeader("content-type", "audio/wav");
        res.end(Buffer.from([82, 73]));
      }
    });
    const voice = createOpenAiVoice({ api, ttsModel: "studio-speech", catalog: true });
    expect(await voice.listVoices("")).toEqual([{ id: "warm", label: "Warm" }, { id: "reader:fr", label: "Reader" }]);
    const audio = await voice.synthesize("Bonjour", undefined, "");
    expect(audio.mime).toBe("audio/wav");
    expect(seen.map((row) => row.url)).toEqual(["/v1/voices", "/v1/audio/speech"]);
    expect(seen.every((row) => !row.headers.authorization)).toBe(true);
    expect(JSON.parse(seen[1]!.body)).toEqual({ model: "studio-speech", input: "Bonjour", response_format: "wav" });
  });

  it.each([
    { format: "wav", stalledPath: "/v1/voices" },
    { format: "pcm", stalledPath: "/v1/audio/voices" },
  ])("keeps the selected voice for $format when $stalledPath stalls", async ({ format, stalledPath }) => {
    const samples = Buffer.from([1, 0, 2, 0]);
    const { api, seen } = await fake((req, res) => {
      if (req.url === stalledPath) {
        res.writeHead(200, { "content-type": "application/json" });
        res.write('{"voices":');
        res.setTimeout(1500, () => res.end('["Lumen"]}'));
        return;
      }
      if (req.url !== "/v1/audio/speech") return res.writeHead(404).end();
      res.writeHead(200, { "content-type": "audio/pcm" }).end(samples);
    });
    const voice = createOpenAiVoice({ api, ttsModel: "nimbus-reader", catalog: true });
    if (format === "wav") {
      const audio = await voice.synthesize("Bonjour", "Ada", "");
      expect(Buffer.from(audio.bytes).subarray(44)).toEqual(samples);
    } else {
      const audio = await voice.synthesizeStream("Bonjour", "Ada", "", {}, AbortSignal.timeout(1000));
      expect(await readAll(audio.body)).toEqual([...samples]);
    }
    expect(seen.map(({ url }) => url)).toEqual([
      "/v1/voices", ...(format === "pcm" ? [stalledPath] : []), "/v1/audio/speech",
    ]);
    expect(JSON.parse(seen.at(-1)!.body)).toMatchObject({ voice: "Ada", response_format: format });
  });

  // M-20261207-025: a call's sentences check the voice on the list once,
  // not before each one; a voice the list did not have is looked up again.
  it("checks a compatible server's voice list once for a call's sentences, and again for a voice it lacked", async () => {
    let voices = ["warm"];
    const { api, seen } = await fake((req, res) => {
      if (req.url === "/v1/voices") return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ voices }));
      res.writeHead(200, { "content-type": "audio/pcm" }).end(Buffer.from([1, 0]));
    });
    const lookups = () => seen.filter(({ url }) => url === "/v1/voices").length;
    for (let sentence = 0; sentence < 3; sentence++) {
      // each sentence makes its adapter afresh, as voice-provider-routing.ts does
      const voice = createOpenAiVoice({ api, ttsModel: "nimbus-reader", catalog: true });
      await readAll((await voice.synthesizeStream("Bonjour", "warm", "")).body);
    }
    await createOpenAiVoice({ api, ttsModel: "nimbus-reader", catalog: true }).synthesize("Bonjour", "warm", "");
    expect(lookups()).toBe(1);
    voices = ["warm", "bright"];
    await readAll((await createOpenAiVoice({ api, ttsModel: "nimbus-reader", catalog: true }).synthesizeStream("Bonjour", "bright", "")).body);
    expect(lookups()).toBe(2);
    await expect(createOpenAiVoice({ api, ttsModel: "nimbus-reader", catalog: true }).synthesizeStream("Bonjour", "missing", "")).rejects.toThrow();
    expect(lookups()).toBe(3);
  });

  it("normalizes a compatible server's WAV to mono 24 kHz and refuses MP3 on the PCM route", async () => {
    const wav = Buffer.alloc(48);
    wav.write("RIFF", 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write("WAVEfmt ", 8);
    wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(4, 40);
    wav.writeInt16LE(1000, 44); wav.writeInt16LE(4000, 46);
    let response = wav;
    const { api, seen } = await fake((_req, res) => { res.setHeader("content-type", "application/octet-stream"); res.end(response); });
    const voice = createOpenAiVoice({ api, ttsModel: "studio-speech", catalog: true });
    const audio = await voice.synthesizeStream("Bonjour", undefined, "");
    const pcm = Buffer.from(await readAll(audio.body));
    expect(audio.sampleRate).toBe(24_000);
    expect(pcm.length).toBe(12);
    expect(Array.from({ length: 6 }, (_, i) => pcm.readInt16LE(i * 2))).toEqual([1000, 2000, 3000, 4000, 4000, 4000]);
    expect(JSON.parse(seen[0]!.body).response_format).toBe("pcm");
    response = Buffer.from("ID3audio");
    await expect(voice.synthesizeStream("Bonjour", undefined, "")).rejects.toThrow("WAV");
  });

  it("plays catalog PCM as WAV on read aloud and passes its 24 kHz samples to the PCM player", async () => {
    const samples = Buffer.from([255, 255, 254, 255, 3, 0]);
    let mime = "audio/pcm; rate=24000; channels=1";
    const { api } = await fake((_req, res) => { res.setHeader("content-type", mime); res.end(samples); });
    const voice = createOpenAiVoice({ api, catalog: true });
    const spoken = await voice.synthesize("Hi", undefined, "");
    expect(spoken.mime).toBe("audio/wav");
    expect(Buffer.from(spoken.bytes).toString("ascii", 8, 12)).toBe("WAVE");
    expect(Buffer.from(spoken.bytes).readUInt32LE(24)).toBe(24_000);
    expect(Buffer.from(spoken.bytes).subarray(44)).toEqual(samples);
    mime = "application/octet-stream";
    expect((await voice.synthesize("Hi", undefined, "")).bytes).toEqual(spoken.bytes);
    const streamed = await voice.synthesizeStream("Hi", undefined, "");
    expect(streamed.sampleRate).toBe(24_000);
    expect(await readAll(streamed.body)).toEqual([...samples]);
  });

  it.each(["audio/pcm;rate=24000;channels=1", "application/octet-stream"])("streams catalog PCM before the HTTP response ends (%s)", async (mime) => {
    // The first little-endian sample, -3841, also looks like an AAC sync word.
    const first = Buffer.from([0xff, 0xf0, 0x08, 0x00]);
    const last = Buffer.from([0x03, 0x00]);
    let finish: (() => void) | undefined;
    const { api } = await fake((req, res, { body }) => {
      if (req.url !== "/v1/audio/speech") return res.writeHead(404).end();
      res.setHeader("content-type", mime);
      if (JSON.parse(body).response_format === "wav") return res.end(Buffer.concat([first, last]));
      res.write(first);
      finish = () => { if (!res.writableEnded) res.end(last); };
    });
    const voice = createOpenAiVoice({ api, catalog: true });
    const spoken = await voice.synthesize("Hi", undefined, "");
    expect(spoken.mime).toBe("audio/wav");
    expect(Buffer.from(spoken.bytes).subarray(44)).toEqual(Buffer.concat([first, last]));
    try {
      const { body, sampleRate } = await voice.synthesizeStream("Hi", undefined, "", {}, AbortSignal.timeout(3000));
      const reader = body.getReader();
      expect(sampleRate).toBe(24_000);
      expect((await reader.read()).value).toEqual(new Uint8Array(first));
      finish!();
      expect((await reader.read()).value).toEqual(new Uint8Array(last));
      expect((await reader.read()).done).toBe(true);
    } finally {
      finish?.();
    }
  });

  it.each([
    ["audio/ogg", Buffer.from("OggS\x00\x02OpusHead", "latin1")],
    ["audio/flac", Buffer.from("fLaC\x00\x00\x00\x22", "latin1")],
    ["audio/webm", Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81])],
    ["audio/mp4", Buffer.from("\x00\x00\x00\x18ftypM4A \x00\x00\x00\x00isommp42", "latin1")],
    ["audio/mpeg", Buffer.from("ID3\x04\x00\x00\x00\x00\x00\x00", "latin1")],
  ] as const)("recognizes %s in opaque split chunks without forwarding it as PCM", async (mime, bytes) => {
    const voice = createOpenAiVoice({ catalog: true, fetch: async () => new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
        controller.close();
      },
    }), { headers: { "content-type": "application/octet-stream" } }) });
    const spoken = await voice.synthesize("Hi", undefined, "");
    expect(spoken.mime).toBe(mime);
    expect(Buffer.from(spoken.bytes)).toEqual(bytes);
    await expect(voice.synthesizeStream("Hi", undefined, "")).rejects.toThrow("PCM or WAV");
  });

  it("delivers complete PCM samples across HTTP chunks and checks the final boundary", async () => {
    let chunks = [[255], [240, 8], [0]];
    const voice = createOpenAiVoice({ catalog: true, fetch: async () => new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(Uint8Array.from(chunk));
        controller.close();
      },
    }), { headers: { "content-type": "audio/s16le;rate=24000" } }) });
    const opened = () => voice.synthesizeStream("Hi", undefined, "");
    const reader = (await opened()).body.getReader();
    expect((await reader.read()).value).toEqual(Uint8Array.of(255, 240));
    expect((await reader.read()).value).toEqual(Uint8Array.of(8, 0));
    expect((await reader.read()).done).toBe(true);
    chunks = [];
    await expect(readAll((await opened()).body)).rejects.toThrow("empty audio");
    chunks = [[255, 240, 8]];
    const truncated = (await opened()).body.getReader();
    expect((await truncated.read()).value).toEqual(Uint8Array.of(255, 240));
    await expect(truncated.read()).rejects.toThrow("incomplete PCM sample");
  });

  it("streams raw PCM with the voice, model and speed asked, the key only in the header", async () => {
    const { api, seen } = await fake((_req, res) => {
      res.writeHead(200, { "content-type": "application/octet-stream" });
      res.write(Buffer.from([1, 2]));
      setTimeout(() => res.end(Buffer.from([3, 4])), 10);
    });
    const voice = createOpenAiVoice({ api, ttsModel: "gpt-4o-mini-tts" });
    const audio = await voice.synthesizeStream("Bonjour", "cedar", KEY, { speed: 1.25 });
    expect(audio.sampleRate).toBe(24_000);
    expect(await readAll(audio.body)).toEqual([1, 2, 3, 4]);
    expect(seen[0]!.url).toBe("/v1/audio/speech");
    expect(seen[0]!.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(seen[0]!.body)).toEqual({ model: "gpt-4o-mini-tts", input: "Bonjour", voice: "cedar", response_format: "pcm", speed: 1.25 });
  });

  it("uses Marin when no voice is picked, MP3 for a reply read aloud", async () => {
    const { api, seen } = await fake((_req, res) => { res.writeHead(200, { "content-type": "audio/mpeg" }); res.end(Buffer.from([9, 9])); });
    const audio = await createOpenAiVoice({ api }).synthesize("Hi", undefined, KEY);
    expect(audio).toEqual({ bytes: new Uint8Array([9, 9]), mime: "audio/mpeg" });
    expect(JSON.parse(seen[0]!.body)).toMatchObject({ voice: "marin", response_format: "mp3" });
  });

  it("sorts refusals like xAI's, never with OpenAI's own words", async () => {
    const { api } = await fake((_req, res) => {
      res.writeHead(429, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { code: "insufficient_quota", message: `quota for ${KEY}` } }));
    });
    const error = await createOpenAiVoice({ api }).synthesize("Hi", undefined, KEY).then(() => new Error("no refusal"), (caught: Error) => caught);
    expect(grokVoiceFailure(error.message)).toBe("quota");
    expect(error.message).not.toContain(KEY);
    expect(grokVoiceFailure(openAiRefusal(401))).toBe("key");
    expect(grokVoiceFailure(openAiRefusal(429))).toBe("busy");
    expect(grokVoiceFailure(openAiRefusal(400, JSON.stringify({ error: { param: "voice" } })))).toBe("voice");
    expect(grokVoiceFailure(openAiRefusal(503))).toBe("down");
  });

  it("says a closed port is OpenAI not reachable", async () => {
    const error = await createOpenAiVoice({ api: "http://127.0.0.1:9/v1" }).synthesize("Hi", undefined, KEY).then(() => new Error("no refusal"), (caught: Error) => caught);
    expect(grokVoiceFailure(error.message)).toBe("down");
  });

  it("says a compatible server whose announced speech socket does not answer in the catalog's words", async () => {
    const errors: string[] = [];
    let closed!: () => void;
    const gone = new Promise<void>((resolve) => { closed = resolve; });
    const stream = createOpenAiVoice({ api: "http://127.0.0.1:1/v1", ttsModel: "speech-1", catalog: true, stream: "tts.stream" })
      .openSpeech("", {}, { onAudio: () => {}, onDone: () => {}, onCleared: () => {}, onError: (message) => errors.push(message), onClose: closed });
    await stream.ready.catch(() => {});
    await gone;
    expect(errors).toEqual(["The selected provider is not reachable. Check its connection."]);
    expect(grokVoiceFailure(errors[0]!)).toBe("down");
  });

  it("checks a key on the TTS model, and lists its built-in voices without a request", async () => {
    const { api, seen } = await fake((_req, res) => { res.writeHead(200, { "content-type": "application/json" }); res.end("{}"); });
    const voice = createOpenAiVoice({ api, ttsModel: "gpt-4o-mini-tts" });
    await voice.verify(KEY);
    expect(seen[0]!.url).toBe("/v1/models/gpt-4o-mini-tts");
    expect((await voice.listVoices(KEY)).slice(0, 2)).toEqual([{ id: "marin", label: "Marin" }, { id: "cedar", label: "Cedar" }]);
    expect(seen).toHaveLength(1);
  });
});

describe("ElevenLabs voice (server/tts/elevenlabs-voice.ts)", () => {
  const voices = { voices: [
    { voice_id: "premadeVoice001", name: "Rachel", category: "premade", labels: { accent: "american" } },
    { voice_id: "myClonedVoice01", name: "Moi", category: "cloned", labels: {} },
  ] };

  it("keeps an included token on its relay and sends an own key to its provider", async () => {
    const relay = await fake((_req, res) => { res.writeHead(200, { "content-type": "audio/mpeg" }); res.end(Buffer.from([1])); });
    const provider = await fake((_req, res) => { res.writeHead(200, { "content-type": "audio/mpeg" }); res.end(Buffer.from([2])); });
    const voice = createElevenLabsVoice({ apiForKey: (key) => key === "test-included-token" ? relay.api : provider.api });
    await voice.synthesize("Hi", "premadeVoice001", "test-included-token");
    await voice.synthesize("Hi", "premadeVoice001", KEY);
    expect(relay.seen.map((entry) => entry.headers["xi-api-key"])).toEqual(["test-included-token"]);
    expect(provider.seen.map((entry) => entry.headers["xi-api-key"])).toEqual([KEY]);
  });

  it("lists the person's voices, cloned ones first, and keeps them a while", async () => {
    const { api, seen } = await fake((_req, res) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(voices)); });
    const voice = createElevenLabsVoice({ api });
    const list = await voice.listVoices(KEY);
    expect(list).toEqual([
      { id: "myClonedVoice01", label: "Moi", own: true },
      { id: "premadeVoice001", label: "Rachel", description: "american" },
    ]);
    await voice.listVoices(KEY);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.headers["xi-api-key"]).toBe(KEY);
  });

  it("streams PCM at 24 kHz with the language and a clamped speed, the first own voice by default", async () => {
    const { api, seen } = await fake((req, res) => {
      if (req.url === "/v1/voices") { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(voices)); return; }
      res.writeHead(200, { "content-type": "application/octet-stream" });
      res.end(Buffer.from([5, 6]));
    });
    const audio = await createElevenLabsVoice({ api, model: "eleven_flash_v2_5" }).synthesizeStream("Salut", undefined, KEY, { speed: 1.5, language: "fr" });
    expect(await readAll(audio.body)).toEqual([5, 6]);
    const speak = seen.find((entry) => entry.method === "POST")!;
    expect(speak.url).toBe("/v1/text-to-speech/myClonedVoice01/stream?output_format=pcm_24000");
    expect(JSON.parse(speak.body)).toEqual({ text: "Salut", model_id: "eleven_flash_v2_5", language_code: "fr", voice_settings: { speed: 1.2 } });
  });

  it("sorts its refusals: quota hidden in a 401 is credits, a missing voice is the voice", () => {
    expect(grokVoiceFailure(elevenLabsRefusal(401, JSON.stringify({ detail: { status: "quota_exceeded" } })))).toBe("quota");
    expect(grokVoiceFailure(elevenLabsRefusal(401, JSON.stringify({ detail: { status: "invalid_api_key" } })))).toBe("key");
    expect(grokVoiceFailure(elevenLabsRefusal(400, JSON.stringify({ detail: { status: "voice_not_found" } })))).toBe("voice");
    expect(grokVoiceFailure(elevenLabsRefusal(429))).toBe("busy");
    expect(grokVoiceFailure(elevenLabsRefusal(500))).toBe("down");
  });

  it("maps speed and language to what ElevenLabs takes", () => {
    expect(elevenLabsSpeed(1)).toBeUndefined();
    expect(elevenLabsSpeed(0.5)).toBe(0.7);
    expect(elevenLabsLanguage("auto")).toBeUndefined();
    expect(elevenLabsLanguage("pt-BR")).toBe("pt");
  });
});

describe("Fish voice on the shared speech contract", () => {
  it("streams 24 kHz PCM and reads MP3 with the same own key, voice and model", async () => {
    const { api, seen } = await fake((_req, res) => { res.writeHead(200, { "content-type": "application/octet-stream" }); res.end(Buffer.from([4, 5])); });
    const voice = createFishVoice({ api: api.replace(/\/v1$/, ""), model: () => "s2.1-pro" });
    const clip = await voice.synthesizeStream!("Bonjour", "my-fish-voice", KEY, { speed: 1.2, language: "fr" });
    expect(clip.sampleRate).toBe(24_000);
    expect(await readAll(clip.body)).toEqual([4, 5]);
    expect(seen[0]!.url).toBe("/v1/tts");
    expect(seen[0]!.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(seen[0]!.body)).toMatchObject({ reference_id: "my-fish-voice", format: "pcm", sample_rate: 24_000, prosody: { speed: 1.2 }, language: "fr" });
    expect(seen[0]!.body).not.toContain(KEY);
    const mp3 = await voice.synthesize!("Hi", "my-fish-voice", KEY, { language: "auto" });
    expect(mp3.mime).toBe("audio/mpeg");
    expect(JSON.parse(seen[1]!.body)).toMatchObject({ format: "mp3", sample_rate: 44_100, mp3_bitrate: 64 });
    expect(JSON.parse(seen[1]!.body)).not.toHaveProperty("language");
  });

  it("does not expose a provider response containing a key", async () => {
    const { api } = await fake((_req, res) => { res.writeHead(402, { "content-type": "application/json" }); res.end(JSON.stringify({ error: KEY })); });
    const failure = await createFishVoice({ api: api.replace(/\/v1$/, "") }).synthesize!("Hi", "my-fish-voice", KEY, {}).catch((error: Error) => error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain("credits");
    expect((failure as Error).message).not.toContain(KEY);
  });
});

describe("installed voice audio in live calls", () => {
  it("converts 48 kHz stereo WAV to the shared mono 24 kHz PCM", () => {
    const wav = Buffer.alloc(44 + 16);
    wav.write("RIFF", 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write("WAVEfmt ", 8);
    wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(2, 22);
    wav.writeUInt32LE(48_000, 24); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(16, 40);
    [1000, 3000, 4000, 6000, -2000, -4000, -6000, -8000].forEach((sample, i) => wav.writeInt16LE(sample, 44 + i * 2));
    const pcm = Buffer.from(wavPcm24(wav));
    expect([pcm.readInt16LE(0), pcm.readInt16LE(2)]).toEqual([2000, -3000]);
    expect(() => wavPcm24(new Uint8Array([1, 2]))).toThrow("WAV");
  });

  it("resamples a longer WAV on demand and preserves samples across chunk boundaries", async () => {
    const source = Int16Array.from({ length: 3200 }, (_, i) => i * 3);
    const reader = wavPcmStream24(pcmWav(source, 8000)).body.getReader();
    const chunks: Uint8Array[] = [];
    for (let result = await reader.read(); !result.done; result = await reader.read()) chunks.push(result.value);
    const samples = Buffer.concat(chunks);
    expect(chunks.length).toBeGreaterThan(1);
    expect(samples.length).toBe(9600 * 2);
    expect(Array.from({ length: 9600 }, (_, i) => samples.readInt16LE(i * 2)))
      .toEqual(Array.from({ length: 9600 }, (_, i) => Math.min(i, 9597)));
  });
});
