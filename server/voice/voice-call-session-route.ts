import type { ServerResponse } from "node:http";
import { isVoiceModeLanguage } from "../../shared/voice-mode.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import type { VoiceModeDeps, VoiceTarget } from "./voice-mode-types.ts";
import { parseVoiceAudioTiming } from "./voice-timing.ts";

export const VOICE_CALL_KEYTERM_MAX = 100;

const CALL_ID = /^[A-Za-z0-9_-]{8,80}$/;

export function handleVoiceCallSession(
  res: ServerResponse,
  json: (res: ServerResponse, status: number, value: unknown) => void,
  deps: VoiceModeDeps,
  target: VoiceTarget,
  auth: RequestAuth,
  speaker: Parameters<NonNullable<VoiceModeDeps["keyterms"]>>[1],
  record: Record<string, unknown>,
): void {
  const callId = record.callId;
  const state = record.state;
  if (typeof callId !== "string" || !CALL_ID.test(callId)) return json(res, 400, { error: "callId must be a call id" });
  if (state === "confirm") {
    const utteranceId = record.utteranceId;
    if (typeof utteranceId !== "string" || !CALL_ID.test(utteranceId)) return json(res, 400, { error: "utteranceId must be an utterance id" });
    deps.callSession?.confirm?.(target, callId, utteranceId);
    return json(res, 200, { ok: true });
  }
  if (state !== "start" && state !== "alive" && state !== "end" && state !== "heard") return json(res, 400, { error: "state must be start, alive, end, heard or confirm" });
  if (state === "heard") {
    const audio = parseVoiceAudioTiming(record.audio);
    if (!audio) return json(res, 400, { error: "audio must carry the stages in milliseconds" });
    deps.callSession?.heard?.(target, callId, audio);
    return json(res, 200, { ok: true });
  }
  const language = record.language === undefined ? undefined : record.language;
  if (language !== undefined && !isVoiceModeLanguage(language)) return json(res, 400, { error: "unknown language" });
  if (!deps.callSession) return json(res, 404, { error: "call sessions are not available" });
  if (state === "end") deps.callSession.end(target, callId, auth);
  else deps.callSession.start(target, callId, language, auth, state === "alive");
  if (state !== "start") return json(res, 200, { ok: true });
  // the phone recognizes speech itself: the same words the server's
  // speech to text expects, for its own recognizer (target() already
  // checked this person may use this thread)
  let keyterms: string[] = [];
  try { keyterms = (deps.keyterms?.(target, speaker) ?? []).slice(0, VOICE_CALL_KEYTERM_MAX); } catch { keyterms = []; }
  return json(res, 200, { ok: true, keyterms });
}
