/** A voice call must not speak an engine API-error line that recovers.
 * The words stream before the frame that classifies them. Hold or drop
 * that opening. A real sentence that only starts the same way is kept. */

/** Give the watchdog and the first frame of its retry time to arrive. */
export const CALL_FAILURE_GRACE_MS = 6_000;

/** A failed turn can carry text. Its completion metadata, never the
 * wording of a reply, decides whether it may answer a call. */
export interface CallOutcome {
  turnSucceeded?: boolean;
  status?: string;
  tool?: { ok?: boolean } | null;
}

export function failedCallRow(row: CallOutcome): boolean {
  return row.turnSucceeded === false || row.status === "failed" || row.tool?.ok === false;
}

const API_ERROR_LEAD = "api error";

const API_ERROR_REPORT = /^api error\b/i;

/** Timeout, overload, or a dropped connection: the line a call used to read aloud. */
const SPOKEN_FAILURE = /timed?\s*out|\btimeout\b|\b50[0234]\b|\b408\b|\b529\b|overloaded|econn|connection (?:reset|refused|closed)|internal server/i;

/** Server hold. True while `text` is still the opening of an API-error
 * line, or already reads as one. A prefix that becomes another sentence
 * ("A pineapple") is false, and is spoken. */
export function apiErrorSpeechHold(text: string): boolean {
  const trimmed = text.trimStart();
  if (!trimmed) return false;
  const head = trimmed.toLowerCase();
  if (head.length <= API_ERROR_LEAD.length && API_ERROR_LEAD.startsWith(head)) return true;
  return API_ERROR_REPORT.test(trimmed);
}

/** Client belt, for a delta that already left the server. An unfinished
 * lead is dropped. A short one-sentence failure report is dropped. A
 * longer answer, or one that continues after that sentence, is spoken. */
export function withheldApiErrorSpeech(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  const head = trimmed.toLowerCase();
  if (head.length < API_ERROR_LEAD.length && API_ERROR_LEAD.startsWith(head)) return true;
  if (/^api error:?\s*$/i.test(trimmed)) return true;
  if (trimmed.length >= 500) return false;
  if (!API_ERROR_REPORT.test(trimmed) || !SPOKEN_FAILURE.test(trimmed)) return false;
  return trimmed.split(/(?<=[.!?])\s+/).length === 1;
}

/** Ids and milliseconds only. The words of the error stay out of the log. */
export function voiceTimeoutQuietLine(step: string, ms: number | undefined): string {
  const waited = ms === undefined || !Number.isFinite(ms) ? "?" : String(Math.round(ms));
  return `[voice-call] timeout not spoken step=${step} after ${waited}ms`;
}

/** What a call says for a turn behind a line that failed, the one fixed line
 * of the live call (server/voice/realtime-call.ts) and of the call's brain
 * when the usual model cannot take a line handed to it (server/voice/call-brain.ts). */
export const CALL_TURN_FAILED_LINE = { en: "That didn’t work. You can try again.", fr: "Ça n’a pas fonctionné. Tu peux réessayer." } as const;

/** The short line in the call's language (#6679): French for a call whose
 * language is French (any region), English for any other, a call in none,
 * or one in another language. */
export function callTurnFailedLine(language?: string): string {
  return CALL_TURN_FAILED_LINE[language?.split("-")[0] === "fr" ? "fr" : "en"];
}
