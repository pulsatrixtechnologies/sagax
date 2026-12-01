/** #5910: after a mid-turn compact_boundary, Claude Code may settle with
 * "No response requested." (its own resume text) or nothing. That is not a
 * finished turn: the driver steers one continuation (at most two) telling
 * the engine to carry on from the compacted summary. */

export const CLAUDE_NO_RESPONSE = "No response requested.";

/** Bound: never loop a silent post-compaction settle. */
export const MAX_COMPACT_CONTINUATIONS = 2;

/** Steer text for the existing writeUser / pendingSteers continuation path. */
export const COMPACT_CONTINUE_PROMPT =
  "[Sagax note, not from the person: the session was just condensed. Continue the work in progress from the compacted summary. Do not stop with an empty reply; finish what you were doing.]";

/** Plain line the person reads when both continuations also end empty.
 * Same Retry surface as a context-full stop (server/context/context-renewal.ts). */
export function compactContinueStoppedMessage(engine = "Claude"): string {
  return `${engine} stopped after the context was condensed. Press Retry to continue.`;
}

/** Exact CLI sentence (trimmed), or empty. */
export function isClaudeNoResponseText(text: string | null | undefined): boolean {
  const trimmed = typeof text === "string" ? text.trim() : "";
  return trimmed === "" || trimmed === CLAUDE_NO_RESPONSE;
}

/** A turn that just compacted and has not yet given a real post-compact reply. */
export function needsCompactContinuation(turn: {
  sawCompaction?: boolean;
  answeredAfterCompact?: boolean;
  compactContinuations?: number;
} | null | undefined): boolean {
  if (!turn?.sawCompaction || turn.answeredAfterCompact) return false;
  return (turn.compactContinuations ?? 0) < MAX_COMPACT_CONTINUATIONS;
}

/** True when both continuation slots were used and there is still no reply. */
export function compactContinuationExhausted(turn: {
  sawCompaction?: boolean;
  answeredAfterCompact?: boolean;
  compactContinuations?: number;
} | null | undefined): boolean {
  if (!turn?.sawCompaction || turn.answeredAfterCompact) return false;
  return (turn.compactContinuations ?? 0) >= MAX_COMPACT_CONTINUATIONS;
}
