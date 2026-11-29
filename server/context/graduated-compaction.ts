// Softest compaction step (#5653): shrink old tool-heavy assistant text
// before a summary fold. Never touches user (person) entries: decisions,
// approvals and goals stay word for word. The full transcript remains in
// the app; this only changes what the next engine session is handed.

import type { ReplayEntry } from "./context-rebuild.ts";
import { boundedContextText } from "./context-rebuild.ts";

/** Characters kept of an old assistant / tool dump after elision. */
export const ELIDED_TOOL_CHARS = 400;
/** Assistant text shorter than this is left alone (already cheap). */
export const ELIDE_MIN_CHARS = 1_200;

/** Markers that an assistant entry is mostly a tool dump, not a decision. */
const TOOL_HEAVY = /(?:^|\n)\s*(?:Tool(?:\s+result|\s+call)?|Called\s+\w+|Result of|<<<UNTRUSTED\b|tool_use|function_call|mcp__|agents__)/i;
const TOOL_JSONISH = /"(?:tool|name|arguments|content|isError|structuredContent)"\s*:/;

export type ElideOptions = {
  /** How many newest exchanges (user turns) stay verbatim. Default 2, same as foldPoint. */
  keepExchanges?: number;
  /** Max characters kept of an elided assistant entry. */
  maxChars?: number;
};

/** True when an assistant entry looks like a bulky tool report. */
export function isToolHeavyText(text: string): boolean {
  if (text.length < ELIDE_MIN_CHARS) return false;
  return TOOL_HEAVY.test(text) || (TOOL_JSONISH.test(text) && text.length >= ELIDE_MIN_CHARS * 2);
}

/** Stub for an elided tool-heavy assistant entry. Keeps a short head so the
 * summary still sees what tool ran; the full text stays in the conversation. */
export function elideToolHeavyText(text: string, maxChars = ELIDED_TOOL_CHARS): string {
  const budget = Math.max(120, Math.floor(maxChars));
  const head = boundedContextText(text, budget);
  return `${head}\n[Older tool result shortened for context; the full output remains in this conversation. Person decisions are kept elsewhere in the summary.]`;
}

/**
 * Softest graduated step: leave the newest `keepExchanges` user turns and
 * everything after them untouched; for older assistant entries that look
 * like tool dumps, replace the body with a short stub. User entries are
 * never changed.
 */
export function elideOldToolResults(
  history: readonly ReplayEntry[],
  options: ElideOptions = {},
): ReplayEntry[] {
  const keepExchanges = options.keepExchanges ?? 2;
  const maxChars = options.maxChars ?? ELIDED_TOOL_CHARS;
  if (!Number.isSafeInteger(keepExchanges) || keepExchanges < 1) {
    throw new Error("invalid number of exchanges to retain");
  }
  const users = history.flatMap((entry, index) => entry.role === "user" ? [index] : []);
  const cut = users.length <= keepExchanges ? 0 : users[users.length - keepExchanges]!;
  return history.map((entry, index) => {
    if (index >= cut) return entry;
    if (entry.role === "user") return entry;
    if (entry.priorSummary) return entry;
    if (!isToolHeavyText(entry.text)) return entry;
    return { ...entry, text: elideToolHeavyText(entry.text, maxChars) };
  });
}
