/** Text streamed for one Claude text_delta, or null while it is held. */
import { apiErrorSpeechHold } from "../../../shared/api-error-speech.ts";
import { CLAUDE_NO_RESPONSE } from "./compact-continue.ts";
import type { ClaudeSessionTurn } from "./session-types.ts";

/** Compaction's "No response requested." stays back (#5910). An opening
 * that still reads as an API-error line stays back too, so a voice call
 * never speaks it before the assistant frame classifies it. A prefix that
 * becomes a real sentence is released in one piece. Held text is not a
 * first token. */
export function claudeTextDelta(turn: ClaudeSessionTurn, text: string, now: number): string | null {
  if (turn.holdTextDeltas) return null;
  let delta = text;
  if (turn.sawCompaction && !turn.sawStreamDelta) {
    delta = (turn.sentenceOpening ?? "") + delta;
    if (CLAUDE_NO_RESPONSE.startsWith(delta.trimStart())) {
      turn.sentenceOpening = delta;
      return null;
    }
    turn.sentenceOpening = undefined;
  }
  const next = (turn.apiErrorHold ?? "") + delta;
  if (apiErrorSpeechHold(next)) {
    turn.apiErrorHold = next;
    return null;
  }
  turn.apiErrorHold = undefined;
  turn.sawStreamDelta = true;
  const latency = turn.latency;
  if (latency) {
    latency.firstActivityAt ??= now;
    latency.firstTextAt ??= now;
  }
  return next;
}
