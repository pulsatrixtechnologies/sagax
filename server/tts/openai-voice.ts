// OpenAI as a voice of voice mode (2026-10-29): text to speech
// (POST /v1/audio/speech, gpt-4o-mini-tts, raw 24 kHz PCM for a live call,
// MP3 for a reply read aloud). Runs on the server with the person's OpenAI
// key, which never reaches a page. The bot stays the brain: this file only
// turns the bot's own words into audio.
// https://developers.openai.com/api/docs/guides/text-to-speech
//
// Messages are this file's own words, sorted like xAI's
// (server/tts/grok.ts grokVoiceFailure: key, quota, busy, down, voice),
// never OpenAI's body: a remote error can echo the request.
import { pcmWav } from "../../shared/pcm-wav.ts";
import { OPENAI_DEFAULT_VOICE, OPENAI_TTS_VOICES } from "../../shared/voice-providers.ts";
import { wavPcmStream24 } from "./installed-voice.ts";
import { catalogVoiceWord } from "./catalog-voice-words.ts";
import type { Audio, Voice } from "./elevenlabs.ts";
import { DEFAULT_LOCAL_SPEECH_MODEL, discoverLocalSpeechVoices, listLocalSpeechVoices, readLocalSpeechModels, speechCatalogRequest } from "./local-speech-catalog.ts";
import type { LocalModelStream } from "../../shared/local-model-engines.ts";
import { openSpeechStream, type HeaderWebSocket, type SpeechStream, type SpeechStreamHandlers, type SynthesizeOptions } from "./grok.ts";

export const OPENAI_VOICE_API = "https://api.openai.com/v1";
/** The PCM rate OpenAI answers with `response_format: "pcm"`. */
export const OPENAI_PCM_RATE = 24_000;
const BODY_MAX = 2_048;
const SPEECH_VOICE_LOOKUP_MS = 250;
/** M-20261207-025: a call checks its voice on a compatible server's list
 * once, not before each sentence (a request through the person's computer
 * every time). A voice found there is taken from this memory while the
 * server is in use, and for this long after; a voice not found is looked up
 * again, so a voice added meanwhile is still found. By API base, at most
 * LISTED_VOICES_MAX of them. */
const LISTED_VOICES_MS = 10 * 60_000;
const LISTED_VOICES_MAX = 64;
const listedVoices = new Map<string, { ids: ReadonlySet<string>; at: number }>();

function rememberListedVoices(api: string, ids: ReadonlySet<string>): void {
  listedVoices.delete(api);
  listedVoices.set(api, { ids, at: Date.now() });
  for (const oldest of listedVoices.keys()) {
    if (listedVoices.size <= LISTED_VOICES_MAX) break;
    listedVoices.delete(oldest);
  }
}

/** The voice is on the list this server gave lately: the call goes on without asking again. */
function listedLately(api: string, voice: string): boolean {
  const known = listedVoices.get(api);
  if (!known || Date.now() - known.at >= LISTED_VOICES_MS || !known.ids.has(voice)) return false;
  known.at = Date.now();
  return true;
}

export interface OpenAiVoiceOptions {
  /** the API base (tests: a fake server on loopback) */
  api?: string;
  ttsModel?: string;
  /** Compatible media servers advertise their voices at /voices and choose their own default. */
  catalog?: boolean;
  /** A compatible server: the streaming shape its speaking model announces
   * (shared/local-model-engines.ts LOCAL_MODEL_STREAMS), for `openSpeech`. */
  stream?: LocalModelStream;
  fetch?: typeof fetch;
  /** the socket of `openSpeech` (tests) */
  Socket?: HeaderWebSocket;
}

export function openAiVoiceApi(env: NodeJS.ProcessEnv = process.env): string {
  return (env.SAGAX_OPENAI_VOICE_API?.trim() || OPENAI_VOICE_API).replace(/\/+$/, "");
}

/** OpenAI's reason, read only to sort the refusal. */
function detail(body: string): { code?: string; type?: string; param?: string } {
  try {
    const parsed = JSON.parse(body.slice(0, BODY_MAX)) as { error?: Record<string, unknown> };
    const error = parsed.error ?? {};
    return {
      ...(typeof error.code === "string" ? { code: error.code } : {}),
      ...(typeof error.type === "string" ? { type: error.type } : {}),
      ...(typeof error.param === "string" ? { param: error.param } : {}),
    };
  } catch {
    return {};
  }
}

/** A refusal in this side's words (see grokVoiceFailure for the sorting). */
export function openAiRefusal(status: number, body = "", catalog = false): string {
  const said = detail(body);
  const tag = `${said.code ?? ""} ${said.type ?? ""}`;
  if (/insufficient_quota|billing|credit/i.test(tag) || status === 402) return catalog ? catalogVoiceWord("credits") : "The OpenAI account needs credits to generate speech.";
  if (status === 401 || status === 403 || /invalid_api_key|permission/i.test(tag)) return catalog ? catalogVoiceWord("key") : "OpenAI rejected the key or its permissions. Check the OpenAI key in Settings > Providers > Voice.";
  if (status === 429) return catalog ? catalogVoiceWord("busy") : "OpenAI is rate-limiting speech. Wait a moment and try again.";
  if (status === 404 || (status === 400 && said.param === "voice")) return catalog ? catalogVoiceWord("voice") : "OpenAI could not find that voice. Pick another voice in Settings > Providers > Voice.";
  if (catalog) return catalogVoiceWord(status >= 500 ? "down" : "failed", { status });
  return `OpenAI voice failed (HTTP ${status}). Try again later.`;
}

/** A compatible server's refused socket in this side's words: its status,
 * or null when it did not answer. A 404 there is the route, never a voice. */
export function catalogSocketRefusal(status: number | null, body = ""): string {
  if (status === null) return catalogVoiceWord("unreachable");
  return status === 404 ? catalogVoiceWord("failed", { status }) : openAiRefusal(status, body, true);
}

async function readLimited(response: Response): Promise<string> {
  try {
    const text = await response.text();
    return text.slice(0, BODY_MAX);
  } catch {
    return "";
  }
}

/** A declined device-use card ends the operation. An inaccessible computer uses normal fallback. */
export async function openAiResponseError(response: Response, catalog = false): Promise<Error> {
  if (catalog && response.status === 403 && response.headers.get("x-sagax-computer-denied") === "1") {
    await response.body?.cancel().catch(() => {});
    return new DOMException(catalogVoiceWord("declined"), "NotAllowedError");
  }
  return new Error(openAiRefusal(response.status, await readLimited(response), catalog));
}

const AUDIO_SIGNATURES = [
  ["ID3", "audio/mpeg"], ["OggS", "audio/ogg"], ["fLaC", "audio/flac"], ["\x1a\x45\xdf\xa3", "audio/webm"],
] as const;

/** A short file-type box may span HTTP chunks. Most raw PCM can start
 * playing before all eight bytes of an ISO box header have arrived. */
function partialFileTypeBox(head: string): boolean {
  if (head.length >= 8 || head[0] !== "\0") return false;
  if (head.length < 4) return true;
  const size = Buffer.from(head, "latin1").readUInt32BE(0);
  return (size === 1 || (size >= 16 && size % 4 === 0)) && "ftyp".startsWith(head.slice(4));
}

/** A PCM sample may begin with any MPEG or AAC sync word. Only an identified
 * container overrides raw samples when a compatible server omits the MIME. */
function opaqueSpeechMime(head: string, complete: boolean): string | undefined {
  for (const [signature, mime] of AUDIO_SIGNATURES) if (head.startsWith(signature)) return mime;
  if (head.startsWith("RIFF") && head.slice(8, 12) === "WAVE") return "audio/wav";
  if (head.slice(4, 8) === "ftyp") return "audio/mp4";
  if (!complete && head.length < 12 && (AUDIO_SIGNATURES.some(([signature]) => signature.startsWith(head))
    || "RIFF".startsWith(head) || head.startsWith("RIFF") || partialFileTypeBox(head))) return undefined;
  return "audio/pcm";
}

/** Inspect just enough of an unlabelled stream to recognize the container.
 * The original body retains these bytes and can play before the sender ends. */
async function streamingMime(response: Response): Promise<string> {
  const probe = response.clone().body!.getReader();
  let head = "";
  try {
    for (;;) {
      const { value, done } = await probe.read();
      if (value) head += Buffer.from(value.buffer, value.byteOffset, Math.min(value.byteLength, 12 - head.length)).toString("latin1");
      if (done && !head.length) throw new Error(catalogVoiceWord("emptyAudio"));
      const mime = opaqueSpeechMime(head, done);
      if (mime) return mime;
    }
  } finally {
    // A tee's cancellation finishes when playback ends or cancels its branch.
    void probe.cancel().catch(() => {});
  }
}

function responseMime(response: Response): string {
  return (response.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
}

function pcmRate(response: Response, mime: string): number | undefined {
  if (mime !== "audio/pcm" && mime !== "audio/s16le") return undefined;
  const type = response.headers.get("content-type")?.toLowerCase() ?? "";
  const rate = Number(/;\s*rate\s*=\s*"?(\d+)/.exec(type)?.[1] ?? OPENAI_PCM_RATE);
  const channels = Number(/;\s*channels\s*=\s*"?(\d+)/.exec(type)?.[1] ?? 1);
  if (channels !== 1 || rate < 1 || rate > 0x7fffffff) throw new Error(catalogVoiceWord("unsupportedPcm"));
  return rate;
}

/** Complete samples go straight to playback. An HTTP chunk may end between
 * their two bytes, but the response must finish on a 16-bit boundary. */
function nativePcm(body: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  let carry: number | undefined;
  let heard = false;
  return body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      if (!chunk.length) return;
      let bytes = chunk;
      if (carry !== undefined) {
        bytes = new Uint8Array(chunk.length + 1);
        bytes[0] = carry;
        bytes.set(chunk, 1);
      }
      const complete = bytes.length - bytes.length % 2;
      carry = complete < bytes.length ? bytes[complete] : undefined;
      if (complete) {
        heard = true;
        controller.enqueue(bytes.subarray(0, complete));
      }
    },
    flush() {
      if (carry !== undefined) throw new Error(catalogVoiceWord("incompletePcm"));
      if (!heard) throw new Error(catalogVoiceWord("emptyAudio"));
    },
  }));
}

/** Ordinary playback needs a WAV container for raw little-endian samples. */
async function catalogSpeechAudio(response: Response, mime = responseMime(response)): Promise<Audio> {
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length) throw new Error(catalogVoiceWord("emptyAudio"));
  if (!mime || mime === "application/octet-stream") mime = opaqueSpeechMime(bytes.toString("latin1", 0, 12), true)!;
  const rate = pcmRate(response, mime);
  if (rate) {
    if (bytes.length % 2) throw new Error(catalogVoiceWord("incompletePcm"));
    return { bytes: pcmWav(bytes, rate), mime: "audio/wav" };
  }
  if (!mime.startsWith("audio/")) throw new Error(catalogVoiceWord("unexpectedAudio"));
  return { bytes, mime };
}

export function createOpenAiVoice(options: OpenAiVoiceOptions = {}) {
  const api = () => (options.api ?? openAiVoiceApi()).replace(/\/+$/, "");
  const doFetch = options.fetch ?? fetch;
  const ttsModel = () => options.ttsModel ?? (process.env.SAGAX_OPENAI_TTS_MODEL?.trim() || "gpt-4o-mini-tts");

  async function speechModel(key: string, signal?: AbortSignal): Promise<string> {
    if (!options.catalog || options.ttsModel) return ttsModel();
    return (await readLocalSpeechModels(api(), key, doFetch, signal))[0] ?? DEFAULT_LOCAL_SPEECH_MODEL;
  }

  async function request(path: string, init: RequestInit, listing = false): Promise<Response> {
    let response: Response;
    try {
      response = await doFetch(`${api()}${path}`, { ...init, redirect: "error" });
    } catch (error) {
      const reason = (init.signal as AbortSignal | undefined)?.reason as { name?: string } | undefined;
      if (error instanceof Error && (error.name === "TimeoutError" || (error.name === "AbortError" && reason?.name === "TimeoutError"))) {
        throw new Error(options.catalog ? catalogVoiceWord("timedOut") : "OpenAI voice timed out. Try again.");
      }
      // the person interrupted: the caller's own abort
      if (error instanceof Error && error.name === "AbortError") throw error;
      throw new Error(options.catalog ? catalogVoiceWord("unreachable") : "Could not reach OpenAI voice. Check your connection.");
    }
    if (!response.ok && !(listing && [404, 405, 501].includes(response.status))) throw await openAiResponseError(response, options.catalog);
    return response;
  }

  async function verifyListedVoice(voice: string | undefined, key: string, signal?: AbortSignal): Promise<void> {
    if (!options.catalog || !voice || listedLately(api(), voice)) return;
    // Both catalog paths share a short budget before playback starts.
    const timeout = AbortSignal.timeout(SPEECH_VOICE_LOOKUP_MS);
    const lookup = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const listed = await discoverLocalSpeechVoices((path) => {
      lookup.throwIfAborted();
      return request(path, speechCatalogRequest(key, lookup), true);
    }).catch(() => undefined);
    signal?.throwIfAborted();
    if (timeout.aborted || !listed) return;
    if (listed.length) rememberListedVoices(api(), new Set(listed.map(({ id }) => id)));
    if (!listed.some(({ id }) => id === voice)) throw new Error(catalogVoiceWord("voice"));
  }

  function speechBody(model: string, text: string, voice: string | undefined, format: "mp3" | "pcm" | "wav", speed?: number): string {
    return JSON.stringify({
      model,
      input: text,
      voice: voice || (options.catalog ? undefined : OPENAI_DEFAULT_VOICE),
      response_format: format,
      ...(typeof speed === "number" && speed !== 1 ? { speed } : {}),
    });
  }

  return {
    /** OpenAI's built-in voices: a fixed list, no request. */
    async listVoices(key: string): Promise<Voice[]> {
      if (options.catalog) return listLocalSpeechVoices((path) => request(path, speechCatalogRequest(key), true));
      return OPENAI_TTS_VOICES.map((id) => ({ id, label: id[0]!.toUpperCase() + id.slice(1) }));
    },

    /** The key works (GET /v1/models/<tts model>): a cheap check before a
     * live call's voice says ready. */
    async verify(key: string): Promise<void> {
      await request(`/models/${encodeURIComponent(ttsModel())}`, {
        headers: { authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(8_000),
      }).then((response) => response.body?.cancel().catch(() => {}));
    },

    async synthesize(text: string, voice: string | undefined, key: string, opts: SynthesizeOptions = {}): Promise<Audio> {
      await verifyListedVoice(voice, key);
      const response = await request("/audio/speech", {
        method: "POST",
        headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), "content-type": "application/json", accept: options.catalog ? "audio/wav, audio/mpeg, audio/pcm, audio/s16le, application/octet-stream" : "audio/mpeg" },
        body: speechBody(await speechModel(key), text, voice, options.catalog ? "wav" : "mp3", opts.speed),
        signal: AbortSignal.timeout(60_000),
      });
      if (options.catalog) return catalogSpeechAudio(response);
      const bytes = new Uint8Array(await response.arrayBuffer().catch(() => new ArrayBuffer(0)));
      if (!bytes.byteLength) throw new Error("OpenAI returned empty audio. Try again.");
      return { bytes, mime: "audio/mpeg" };
    },

    /** A live call's voice on the socket a compatible server announces
     * (`tts.stream`): the shape of xAI's streaming voice, the same client,
     * on that server, with its model and its key when it has one. The text
     * goes as it is written and the voice starts on its first words. */
    openSpeech(key: string, opts: { voice?: string; speed?: number; language?: string }, handlers: SpeechStreamHandlers): SpeechStream {
      return openSpeechStream(key, opts, handlers, options.Socket, { api: api(), model: ttsModel(), refused: catalogSocketRefusal, failed: catalogVoiceWord("emptyAudio") });
    },

    /** Raw 16-bit PCM at 24 kHz, streamed as OpenAI makes it. */
    async synthesizeStream(text: string, voice: string | undefined, key: string, opts: SynthesizeOptions = {}, signal?: AbortSignal): Promise<{ body: ReadableStream<Uint8Array>; sampleRate: number }> {
      await verifyListedVoice(voice, key, signal);
      const timeout = AbortSignal.timeout(60_000);
      const response = await request("/audio/speech", {
        method: "POST",
        headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), "content-type": "application/json", accept: options.catalog ? "audio/pcm, audio/s16le, audio/wav, application/octet-stream" : "application/octet-stream" },
        body: speechBody(await speechModel(key, signal), text, voice, "pcm", opts.speed),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      const mime = responseMime(response);
      if (options.catalog) {
        if (!response.body) throw new Error(catalogVoiceWord("emptyAudio"));
        try {
          const format = !mime || mime === "application/octet-stream" ? await streamingMime(response) : mime;
          const rate = pcmRate(response, format);
          if (rate === OPENAI_PCM_RATE) return { body: nativePcm(response.body), sampleRate: rate };
          if (!rate && !["audio/wav", "audio/x-wav", "audio/wave"].includes(format)) throw new Error(catalogVoiceWord("notPcm"));
          return wavPcmStream24((await catalogSpeechAudio(response, format)).bytes);
        } catch (error) {
          void response.body.cancel().catch(() => {});
          throw error;
        }
      }
      if (!response.body || mime === "application/json" || mime.startsWith("text/")) {
        await response.body?.cancel().catch(() => {});
        throw new Error("OpenAI returned an unexpected audio format. Try again later.");
      }
      return { body: response.body, sampleRate: OPENAI_PCM_RATE };
    },
  };
}

export type OpenAiVoice = ReturnType<typeof createOpenAiVoice>;
