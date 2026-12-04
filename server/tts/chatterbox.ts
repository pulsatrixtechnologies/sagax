// Chatterbox, the local voice engine.
//
// Speaks through any OpenAI-compatible server that runs Chatterbox behind
// POST /v1/audio/speech — LocalAI with a Chatterbox model installed, or
// one of the small wrapper services around `pip install chatterbox-tts`.
import type { Audio, Voice } from "./elevenlabs.ts";
import { DEFAULT_LOCAL_SPEECH_MODEL, listLocalSpeechVoices, localSpeechApiRoot, readLocalSpeechModels, speechCatalogRequest } from "./local-speech-catalog.ts";

async function safeJson(res: Response): Promise<any> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

/** Prefer the server's own words over anything we can invent — wrapper
 * services vary, and their "model not loaded" says more than a 500. */
function message(status: number, what: string, body: any): string {
  const theirs =
    (typeof body?.error === "string" && body.error.trim()) ||
    (typeof body?.detail === "string" && body.detail.trim()) ||
    (typeof body?.message === "string" && body.message.trim()) ||
    "";
  return theirs ? `${what} failed: ${theirs}` : `${what} failed (${status})`;
}

/** Give connectivity failures the name of the server the person configured. */
async function request(url: string, init: RequestInit, what: string, baseUrl: string): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (e) {
    if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) {
      throw new Error(`${what} timed out — the Chatterbox server at ${baseUrl.trim()} did not answer`);
    }
    throw new Error(`couldn't reach the Chatterbox server at ${baseUrl.trim()} — check that it is running`);
  }
}

export async function listChatterboxVoices(baseUrl: string): Promise<Voice[]> {
  const api = localSpeechApiRoot(baseUrl);
  return listLocalSpeechVoices((path) => fetch(`${api}${path}`, speechCatalogRequest()).catch(() => undefined));
}

/** Ask for wav because every browser plays it and every OpenAI-compatible
 * server can produce it; the server's own content-type wins when it says
 * something else, so returned bytes are never mislabeled. */
export async function synthesizeChatterbox(
  text: string,
  voiceId: string | undefined,
  baseUrl: string,
  model?: string,
): Promise<Audio> {
  const api = localSpeechApiRoot(baseUrl);
  const models = await readLocalSpeechModels(api);
  const preferred = model?.trim();
  const speechModel = preferred && (!models.length || models.includes(preferred))
    ? preferred
    : models[0] ?? DEFAULT_LOCAL_SPEECH_MODEL;
  // Older pickers saved "default" as a voice id. Keep it only when the server actually lists it.
  const voice = voiceId === "default" && !(await listChatterboxVoices(baseUrl)).some(({ id }) => id === voiceId) ? undefined : voiceId || undefined;
  const res = await request(
    `${api}/audio/speech`,
    {
      method: "POST",
      headers: { "content-type": "application/json", accept: "audio/wav" },
      body: JSON.stringify({ model: speechModel, input: text, voice, response_format: "wav" }),
      signal: AbortSignal.timeout(60_000),
    },
    "speaking",
    baseUrl,
  );
  if (!res.ok) throw new Error(message(res.status, "speaking", await safeJson(res)));
  const header = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  const mime =
    header === "audio/mpeg" || header === "audio/mp3"
      ? "audio/mpeg"
      : header === "audio/x-wav"
        ? "audio/wav"
        : header.startsWith("audio/")
          ? header
          : "audio/wav";
  return { bytes: new Uint8Array(await res.arrayBuffer()), mime };
}
