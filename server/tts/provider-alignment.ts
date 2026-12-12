import { speechAlignment } from "../../shared/speech-alignment.ts";
import type { Audio } from "./elevenlabs.ts";

export function timingUnsupported(status: number) {
  return [400, 404, 405, 415, 422, 501].includes(status);
}

/** Providers report Unicode characters. The renderer indexes JavaScript text. */
function characterStarts(text: string, characters: unknown, starts: unknown) {
  const times = speechAlignment(starts);
  if (!times || !Array.isArray(characters) || characters.length !== times.length) return undefined;
  if (!characters.every((part) => typeof part === "string") || characters.join("") !== text) return undefined;
  return characters.flatMap((character: string, index) =>
    Array<number>(character.length).fill(Math.round(times[index]! * 1000) / 1000));
}

function audioFromBase64(raw: unknown, provider: string): Buffer {
  const bytes = Buffer.from(typeof raw === "string" ? raw : "", "base64");
  if (!bytes.byteLength) throw new Error(`${provider} returned empty audio. Try again.`);
  return bytes;
}

export async function alignedElevenLabsAudio(response: Response, text: string): Promise<Audio> {
  const payload = await response.json().catch(() => null) as {
    audio_base64?: string;
    alignment?: { characters?: string[]; character_start_times_seconds?: number[] };
  } | null;
  const bytes = audioFromBase64(payload?.audio_base64, "ElevenLabs");
  const { characters, character_start_times_seconds: starts } = payload?.alignment ?? {};
  return { bytes, mime: "audio/mpeg", alignment: characterStarts(text, characters, starts) };
}

export async function alignedGrokAudio(response: Response, text: string): Promise<Audio> {
  const payload = await response.json().catch(() => null) as {
    audio?: string;
    audio_timestamps?: { graph_chars?: string[]; graph_times?: unknown[] };
  } | null;
  const bytes = audioFromBase64(payload?.audio, "Grok");
  const { graph_chars: characters, graph_times } = payload?.audio_timestamps ?? {};
  const starts = Array.isArray(graph_times) ? graph_times.map((pair) => Array.isArray(pair) ? pair[0] : undefined) : undefined;
  return { bytes, mime: "audio/mpeg", alignment: characterStarts(text, characters, starts) };
}
