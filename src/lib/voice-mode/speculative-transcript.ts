import { stripFillers } from "../../../shared/voice-mode";
import { isNoiseFragment } from "./call-words";
import { discardSpeculation } from "./speculative";
import { type Heard } from "./stt-stream";
import { completeClause, incompleteClause } from "./turns";

/** A partial the turn may be sent on before speech to text's final words:
 * two words or more, not an unfinished clause, and either closed by the
 * recognizer as a sentence (final punctuation) or recognized after the
 * person's last voiced frame (xAI had heard the end of it). */
export function stablePartial(text: string, partialAt: number, stoppedAt: number): boolean {
  const words = text.trim().split(/\s+/).filter(Boolean);
  return words.length >= 2 && !incompleteClause(text) && (partialAt >= stoppedAt || completeClause(text));
}

/** Return the final words when they require replacing the speculative reply. */
export function speculativeRevision(guess: string, partial: string, heard: Heard): string | null {
  const text = heard.text.trim() || partial;
  const words = stripFillers(text);
  if (!words || isNoiseFragment(text, heard.confidence) || !discardSpeculation(guess, words)) return null;
  return text;
}
