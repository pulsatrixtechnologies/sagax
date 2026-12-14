import { announcedModels, localModelStreams, type LocalModelStream } from "../../shared/local-model-engines.ts";
import { displayVoiceName } from "../../shared/voice-name.ts";
import { isProviderVoiceId } from "../../shared/voice-providers.ts";
import type { Voice } from "./elevenlabs.ts";

export const DEFAULT_LOCAL_SPEECH_MODEL = "tts-1";

export function localSpeechApiRoot(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  return /\/v1$/i.test(trimmed) ? trimmed : `${trimmed}/v1`;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function firstString(...values: unknown[]): string | undefined {
  return values.find((value): value is string => typeof value === "string" && value.trim().length > 0);
}

export function speechCatalogRequest(key?: string, signal?: AbortSignal): RequestInit {
  const timeout = AbortSignal.timeout(8_000);
  return {
    headers: { accept: "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) },
    redirect: "error",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  };
}

/** The ready records of a server's model list (none when it does not answer). */
async function readyModelRows(api: string, key?: string, doFetch = fetch, signal?: AbortSignal): Promise<unknown[]> {
  try {
    const response = await doFetch(`${api}/models`, speechCatalogRequest(key, signal));
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return [];
    }
    const body: unknown = await response.json();
    const rows = Array.isArray(body) ? body : record(body)?.data;
    return Array.isArray(rows) ? rows.filter((row) => record(row)?.ready !== false) : [];
  } catch {
    signal?.throwIfAborted();
    return [];
  }
}

export async function readLocalSpeechModels(
  api: string, key?: string, doFetch = fetch, signal?: AbortSignal,
): Promise<string[]> {
  return announcedModels(await readyModelRows(api, key, doFetch, signal)).speech ?? [];
}

/** A server's speaking model and the stream it announces for it, if any
 * (shared/local-model-engines.ts LOCAL_MODEL_STREAMS). */
export async function readLocalSpeech(api: string, key?: string, doFetch = fetch, signal?: AbortSignal): Promise<{ model: string; streams?: LocalModelStream[] } | undefined> {
  const rows = await readyModelRows(api, key, doFetch, signal);
  const model = announcedModels(rows).speech?.[0];
  if (!model) return undefined;
  const streams = localModelStreams(rows.find((row) => record(row)?.id === model), "speech");
  return { model, ...(streams.length ? { streams } : {}) };
}

function voiceRows(body: unknown): Voice[] | undefined {
  const envelope = record(body);
  const rows = Array.isArray(body) ? body : envelope?.voices ?? envelope?.data;
  if (!Array.isArray(rows)) return undefined;
  const seen = new Set<string>();
  return rows.flatMap((row): Voice[] => {
    const entry = record(row);
    const id = firstString(row, entry?.filename, entry?.id, entry?.voice_id);
    if (!id || !isProviderVoiceId("chatterbox", id) || seen.has(id)) return [];
    seen.add(id);
    const label = displayVoiceName(firstString(entry?.display_name, entry?.label, entry?.name) ?? id);
    return [{ id, label, ...(id === envelope?.default ? { isDefault: true } : {}) }];
  });
}

/** No listing and a listing with zero voices carry different information. */
export async function discoverLocalSpeechVoices(get: (path: string) => Promise<Response | undefined>): Promise<Voice[] | undefined> {
  let failure: unknown;
  let emptyCatalog: Voice[] | undefined;
  for (const path of ["/voices", "/audio/voices"]) {
    try {
      const response = await get(path);
      if (!response?.ok) {
        await response?.body?.cancel().catch(() => {});
        continue;
      }
      const voices = voiceRows(await response.json().catch(() => null));
      if (voices?.length) return voices;
      emptyCatalog ??= voices;
    } catch (error) {
      failure ??= error;
    }
  }
  if (emptyCatalog) return emptyCatalog;
  if (failure) throw failure;
  return undefined;
}

/** The empty id delegates selection to the server. */
export async function listLocalSpeechVoices(get: (path: string) => Promise<Response | undefined>): Promise<Voice[]> {
  const voices = await discoverLocalSpeechVoices(get);
  return voices?.length ? voices : [{ id: "", label: "Default" }];
}
