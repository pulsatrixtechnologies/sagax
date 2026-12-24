// What the Context pod may say about the last turn. Only numbers the server
// already measured are kept: the model's own context reading, the byte
// size of the system prompt, and the buckets measured from what the turn
// already held. Nothing is estimated.

import type { TaskUsage } from "../../shared/wire.ts";
import { contextBuckets, type ContextBuckets } from "./context-buckets.ts";

/** #10414: where the conversation folds, banked with the reading. */
export type ContextCompactAt = NonNullable<NonNullable<TaskUsage["context"]>["compactAt"]>;

export interface ContextReading {
  tokens: number;
  window?: number;
  /** Bytes of the assembled system prompt (stable and volatile together). */
  promptBytes?: number;
  /** Measured buckets (messages, tools, memory, skills, agents, prompt). */
  buckets?: ContextBuckets;
  /** The effective compact point of the conversation (#10414). */
  compactAt?: ContextCompactAt;
}

const clean = (n: number | undefined) => (typeof n === "number" && Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0);

/** The next stored reading. A turn that reported no context keeps the
 * previous one. A prompt size is attached only to a real reading: it never
 * stands in for a token total the model did not report. */
export function nextContext(
  prev: ContextReading | undefined,
  turn: { tokens?: number; window?: number; promptBytes?: number; buckets?: ContextBuckets; compactAt?: ContextCompactAt },
): ContextReading | undefined {
  const tokens = clean(turn.tokens);
  const window = clean(turn.window);
  const promptBytes = clean(turn.promptBytes);
  const buckets = contextBuckets(turn.buckets);
  const compactAt = turn.compactAt && Number.isFinite(turn.compactAt.tokens) && turn.compactAt.tokens > 0 ? turn.compactAt : undefined;
  const kept: ContextReading | undefined = tokens > 0
    ? {
        tokens,
        ...(window > 0 ? { window } : {}),
        ...(prev?.promptBytes ? { promptBytes: prev.promptBytes } : {}),
        ...(prev?.buckets ? { buckets: prev.buckets } : {}),
        ...(prev?.compactAt ? { compactAt: prev.compactAt } : {}),
      }
    : prev ? { ...prev } : undefined;
  if (!kept) return undefined;
  if (promptBytes > 0) kept.promptBytes = promptBytes;
  if (buckets) kept.buckets = buckets;
  if (compactAt) kept.compactAt = compactAt;
  return kept;
}
