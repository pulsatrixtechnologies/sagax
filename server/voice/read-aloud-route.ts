import { createHmac, randomBytes } from "node:crypto";
import type { ServerResponse } from "node:http";
import type { Audio } from "../tts/elevenlabs.ts";
import { candidateProvider, type VoiceKeyCandidate, type VoiceKeyRefusals } from "./voice-keys.ts";

const bindingKey = randomBytes(32);

function bindingFor(who: string, botId: string, candidate: VoiceKeyCandidate, voice: string | undefined): string {
  return createHmac("sha256", bindingKey)
    .update(JSON.stringify([who, botId, candidateProvider(candidate), candidate.source, candidate.key, voice]))
    .digest("base64url");
}

/** Keep every clip on the original voice credential. A removed credential
 * or an organization API key can't cause a switch to a different payer. */
export function bindReadAloud(who: string, botId: string, candidates: VoiceKeyCandidate[], refusals: VoiceKeyRefusals, binding: unknown, voiceFor: (provider: ReturnType<typeof candidateProvider>) => string | undefined) {
  const identify = (entry: VoiceKeyCandidate) => bindingFor(who, botId, entry, voiceFor(candidateProvider(entry)));
  const candidate = typeof binding === "string"
    ? candidates.find((entry) => identify(entry) === binding)
    : refusals.order(who, candidates)[0]?.candidate;
  if (!candidate || candidate.source === "org-key") return undefined;
  return { candidate, binding: identify(candidate) };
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
