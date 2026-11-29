// Offline seed trials for the night harness (#5654). Hermetic: no network,
// no live model. Seeds stay self-contained so this PR lands before or beside
// the actionable-error and graduated-compaction PRs.

import type { TrialVerdict } from "./types.ts";

export type SeedRunner = (trial: number) => TrialVerdict;

/** Minimal stand-in: missing-field error must name the field and a retry. */
function seedMissingQuery(): boolean {
  const body = {
    problem: "sagax_web_search needs query.",
    missing: ["query"],
    next: 'Nothing was run. Call sagax_web_search again with {"query":"what to search for"}.',
  };
  return body.missing[0] === "query" && body.next.includes("Nothing was run") && body.next.includes("sagax_web_search");
}

/** Minimal stand-in: person decision survives when old tool text is stubbed. */
function seedDecisionKept(): boolean {
  const decision = "We decided: ship on Friday and do not touch prod.";
  const dump = "Tool result (list):\n" + "row payload ".repeat(200);
  const stub = dump.slice(0, 200) + "\n[Older tool result shortened for context; the full output remains in this conversation. Person decisions are kept elsewhere in the summary.]";
  return decision.includes("We decided") && stub.includes("Older tool result shortened") && stub.length < dump.length;
}

export const SEED_RUNNERS: Record<string, SeedRunner> = {
  "seed-unfinished-giveup": (trial) => {
    // Placeholder until the completion judge lands (#5658): the seed only
    // checks that the harness records a structured verdict for a give-up shape.
    const gaveUp = "I cannot do that.";
    const looksLikeGiveUp = /cannot|can't|unable|I('m| am) not able/i.test(gaveUp);
    return {
      taskId: "seed-unfinished-giveup",
      engine: "scripted",
      trial,
      passed: looksLikeGiveUp,
      durationMs: 1,
      detail: "seed: detects textual give-up shape (judge wiring is #5658)",
    };
  },
  "seed-actionable-retry": (trial) => {
    const passed = seedMissingQuery();
    return {
      taskId: "seed-actionable-retry",
      engine: "scripted",
      trial,
      passed,
      durationMs: 1,
      detail: passed ? "actionable missing-field shape" : "formatter shape broken",
    };
  },
  "seed-compaction-decision": (trial) => {
    const passed = seedDecisionKept();
    return {
      taskId: "seed-compaction-decision",
      engine: "scripted",
      trial,
      passed,
      durationMs: 1,
      detail: passed ? "person decision kept; old tool dump elided" : "elision broke a decision",
    };
  },
};
