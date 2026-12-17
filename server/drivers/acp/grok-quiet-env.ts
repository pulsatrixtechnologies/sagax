import { isLocalModelId } from "../local-inject.ts";

/** Grok makes its own model calls beside the turn: a session title and an
 * ultra-short dashboard line after each turn (measured on grok 1.0.112,
 * 2026-12-17: a two-turn run on a computer's model sent both; the title
 * re-read the whole conversation). On a computer's model each is model time
 * spent on a title Sagax never shows, and the next message of the
 * conversation waits behind the ones still reading. A local-model turn
 * switches both off in its child: `GROK_TITLE_REFRESH` and
 * `GROK_TURN_SUMMARY` are Grok's own switches for exactly these calls (its
 * config reference, `features.title_refresh` / `features.turn_summary`),
 * read on the agent-stdio route, and an environment variable outranks every
 * config file, so only this turn's child changes, never the person's own
 * Grok. Empty for every other turn. */
export function grokQuietEnv(requestedModel: string | undefined): Record<string, string> {
  if (!isLocalModelId(requestedModel)) return {};
  return { GROK_TITLE_REFRESH: "0", GROK_TURN_SUMMARY: "0" };
}