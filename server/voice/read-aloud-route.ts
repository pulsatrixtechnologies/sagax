import { createHmac, randomBytes } from "node:crypto";
import type { ServerResponse } from "node:http";
import type { Audio } from "../tts/elevenlabs.ts";
import { candidateProvider, type VoiceKeyCandidate } from "./voice-keys.ts";

const bindingKey = randomBytes(32);

/** Sign the requested voice and whether the provider actually used its
 * default. A long reading can outlive the cache of unknown voice names. */
export function bindReadAloud(who: string, botId: string, candidates: VoiceKeyCandidate[], binding: unknown, voiceFor: (provider: ReturnType<typeof candidateProvider>) => string | undefined) {
  const identify = (candidate: VoiceKeyCandidate, useDefault: boolean) => {
    const provider = candidateProvider(candidate);
    return createHmac("sha256", bindingKey)
      .update(JSON.stringify([who, botId, provider, candidate.source, candidate.via, candidate.payerPrincipalId, candidate.key, voiceFor(provider), useDefault]))
      .digest("base64url");
  };
  if (binding === undefined) return { candidates, voiceFor, identify };
  for (const candidate of candidates) {
    for (const useDefault of [false, true]) {
      if (identify(candidate, useDefault) === binding) {
        return { candidates: [candidate], voiceFor: useDefault ? () => undefined : voiceFor, identify: () => binding };
      }
    }
  }
  return undefined;
}

export function sendSpeechClip(res: ServerResponse, audio: Audio, headers: Record<string, string>, binding?: string) {
  const timing = binding && audio.alignment ? JSON.stringify(audio.alignment) : undefined;
  res.writeHead(200, {
    "content-type": audio.mime,
    "content-length": String(audio.bytes.byteLength),
    "cache-control": "no-store",
    ...headers,
    ...(binding ? { "x-read-aloud-binding": binding } : {}),
    ...(timing ? { "x-speech-alignment": timing } : {}),
  });
  res.end(Buffer.from(audio.bytes));
}
