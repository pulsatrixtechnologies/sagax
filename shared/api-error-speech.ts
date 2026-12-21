/** A voice call must not speak an engine API-error line that recovers.
 * The words stream before the frame that classifies them. Hold or drop
 * that opening. A real sentence that only starts the same way is kept. */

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

/** Leave time for the call watchdog (2.5 s) and the retry's first frame. */
export const CALL_FAILURE_GRACE_MS = 6_000;

const VENDOR_FAILURE = "the vendor failed to answer";

/** A complete diagnostic can arrive as ordinary bot text. Only complete
 * reports count as failed turns, never a partial streaming prefix. */
export function callFailureReport(text: string): boolean {
  const line = text.trim();
  if (/^the vendor failed to answer(?:[.!]?$|\s*\()/i.test(line)) return true;
  if (/^\(?HTTP [45]\d\d, upstream_[a-z_]+\)?[.!]?$/i.test(line)) return true;
  return API_ERROR_REPORT.test(line) && SPOKEN_FAILURE.test(line) && line.length < 500 && line.split(/(?<=[.!?])\s+/).length === 1;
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
  return VENDOR_FAILURE.startsWith(head) || callFailureReport(trimmed);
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
