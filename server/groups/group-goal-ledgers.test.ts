import { describe, expect, it } from "vitest";

import { COORDINATE_MESSAGE_MAX_CHARS } from "../../shared/turn-limits.ts";
import {
  emptyGroupGoalLedgers,
  emptyProgressLedger,
  emptyTaskLedger,
  foldCoordinateBrief,
  formatLedgersForInstructions,
  GROUP_GOAL_MAX_REPLANS,
  GROUP_GOAL_STALL_ROUNDS,
  ledgerLines,
  planHash,
  progressAfterRound,
  TASK_LEDGER_LIMITS,
  updateTaskLedger,
  type ProgressLedger,
  type ReplanVerdict,
} from "./group-goal-ledgers.ts";

describe("task ledger of a goal run (#5656)", () => {
  it("keeps facts as one bounded de-duplicated list and replaces the plan it is given", () => {
    const first = updateTaskLedger(emptyTaskLedger(), {
      facts: ["  Ada proved the draft parses  ", "Ada proved the draft parses", "Nimbus ran the suite"],
      plan: ["Reproduce the failure", "Fix it", "Fix it"],
    });
    expect(first.facts).toEqual(["Ada proved the draft parses", "Nimbus ran the suite"]);
    expect(first.plan).toEqual(["Reproduce the failure", "Fix it"]);
    // A plan not sent leaves the plan alone; a plan sent replaces it.
    const added = updateTaskLedger(first, { facts: ["Deployed to the fixture"] });
    expect(added.plan).toEqual(first.plan);
    const replaced = updateTaskLedger(added, { plan: ["Split the parser"] });
    expect(replaced.plan).toEqual(["Split the parser"]);
    expect(replaced.facts).toEqual([...first.facts, "Deployed to the fixture"]);
  });

  it("cuts an over-long ledger to its bounds and keeps the newest facts", () => {
    const facts = Array.from({ length: TASK_LEDGER_LIMITS.facts + 6 }, (_, at) => `fact ${at + 1}`);
    const plan = Array.from({ length: TASK_LEDGER_LIMITS.plan + 5 }, (_, at) => `step ${at + 1}`);
    const state = updateTaskLedger(emptyTaskLedger(), { facts, plan });
    expect(state.facts).toHaveLength(TASK_LEDGER_LIMITS.facts);
    expect(state.facts[0]).toBe("fact 7");
    expect(state.plan).toHaveLength(TASK_LEDGER_LIMITS.plan);
    const long = updateTaskLedger(emptyTaskLedger(), { facts: ["x".repeat(900)] });
    expect(long.facts[0]).toHaveLength(TASK_LEDGER_LIMITS.fact);
  });

  it("reads ledger lines tolerantly, so an optional field never costs the round", () => {
    expect(ledgerLines([" 1. Reproduce ", "Reproduce", 7, ""], 160, 8)).toEqual(["Reproduce"]);
    expect(ledgerLines("- Reproduce\n2. Fix", 160, 8)).toEqual(["Reproduce", "Fix"]);
    expect(ledgerLines("Reproduce", 160, 8)).toEqual(["Reproduce"]);
    expect(ledgerLines(undefined, 160, 8)).toEqual([]);
    expect(ledgerLines({ not: "a list" }, 160, 8)).toEqual([]);
  });

  it("planHash follows the plan and ignores how it was written", () => {
    expect(planHash(["Reproduce", "Fix"])).toBe(planHash(["Reproduce", "Fix"]));
    expect(planHash(["Reproduce", "Fix"])).not.toBe(planHash(["Reproduce", "Ship"]));
    expect(planHash(["", "   "])).toBe(planHash([]));
    expect(planHash([])).not.toBe(planHash(["Reproduce"]));
  });
});

/** The rounds of one run: `false` is a fresh assignment, `true` one the lead
 * already handed out. Returns where the progress ledger stands and what the
 * harness decided on the last round. */
function playRounds(start: ProgressLedger, rounds: boolean[]): { progress: ProgressLedger; verdict: ReplanVerdict } {
  let progress = start;
  let verdict: ReplanVerdict = "continue";
  for (const repeated of rounds) {
    const round = progressAfterRound(progress, { repeated, speaker: "Ada" });
    progress = round.progress;
    verdict = round.verdict;
  }
  return { progress, verdict };
}

describe("progress ledger of a goal run (#5656)", () => {
  it("counts a repeated assignment as a stall, and the same assignment a third time as a replan", () => {
    const first = playRounds(emptyProgressLedger(), [false]);
    expect(first.verdict).toBe("continue");
    expect(first.progress.stallRounds).toBe(0);

    const second = playRounds(first.progress, [true]);
    expect(second.verdict).toBe("continue");
    expect(second.progress.stallRounds).toBe(1);
    expect(second.progress.inLoop).toBe(true);

    const third = playRounds(second.progress, [true]);
    expect(third.verdict).toBe("replan");
    expect(third.progress.replans).toBe(1);
    expect(third.progress.stallRounds).toBe(0);
    expect(third.progress.lastSpeaker).toBe("Ada");
  });

  it("replans twice, then blocks with its new plans spent", () => {
    let progress = emptyProgressLedger();
    for (let replan = 1; replan <= GROUP_GOAL_MAX_REPLANS; replan++) {
      const cycle = playRounds(progress, [false, true, true]);
      expect(cycle.verdict).toBe("replan");
      expect(cycle.progress.replans).toBe(replan);
      progress = { ...cycle.progress, lastPlanHash: `plan ${replan}` };
    }
    const spent = playRounds(progress, [false, true, true]);
    expect(spent.verdict).toBe("blocked");
    expect(spent.progress.replans).toBe(GROUP_GOAL_MAX_REPLANS);
  });

  it("treats a new plan and a new assignment as ground, not as a stall", () => {
    const stalled = progressAfterRound(progressAfterRound(emptyProgressLedger(), { repeated: true }).progress, { repeated: true });
    expect(stalled.verdict).toBe("replan");
    expect(progressAfterRound(stalled.progress, { repeated: true, planChanged: true }).verdict).toBe("continue");
    expect(progressAfterRound(stalled.progress, { repeated: false }).progress.stallRounds).toBe(0);
    expect(progressAfterRound(stalled.progress, { repeated: false }).progress.inLoop).toBe(false);
  });

  it("records who the lead assigned last", () => {
    const round = progressAfterRound(emptyProgressLedger(), { repeated: false, speaker: "  Nimbus  " });
    expect(round.progress.lastSpeaker).toBe("Nimbus");
    expect(round.progress).not.toHaveProperty("instruction");
  });
});

describe("the ledger block the lead re-reads (#5656)", () => {
  it("renders plan, facts and one progress line, and stays inside its bounds", () => {
    const ledgers = emptyGroupGoalLedgers();
    ledgers.task = updateTaskLedger(
      updateTaskLedger(ledgers.task, { facts: ["Ada proved the draft parses"] }),
      { plan: ["Reproduce the failure", "Fix it"] },
    );
    const block = formatLedgersForInstructions(ledgers);
    expect(block).toContain("1. Reproduce the failure");
    expect(block).toContain("Ada proved the draft parses");
    expect(block).toContain("stalls 0/" + GROUP_GOAL_STALL_ROUNDS);
    expect(block).toContain("making ground");
    expect(block).not.toContain("write a NEW plan");

    const full = updateTaskLedger(ledgers.task, {
      facts: Array.from({ length: TASK_LEDGER_LIMITS.facts }, (_, at) => `fact ${at}`),
    });
    const widest = formatLedgersForInstructions({ task: full, progress: emptyProgressLedger() });
    expect(widest.length).toBeLessThan(
      TASK_LEDGER_LIMITS.facts * (TASK_LEDGER_LIMITS.fact + 8) + TASK_LEDGER_LIMITS.plan * (TASK_LEDGER_LIMITS.step + 8),
    );
  });

  it("says what is missing before any work, and adds the harness note only on a replan", () => {
    const empty = formatLedgersForInstructions(emptyGroupGoalLedgers());
    expect(empty).toContain("Your plan: none written yet.");
    expect(empty).toContain("Facts so far: none.");
    expect(formatLedgersForInstructions(emptyGroupGoalLedgers(), { replan: true })).toContain("write a NEW plan");
  });

  it("names the loop and the new plans used once the team circles", () => {
    const ledgers = emptyGroupGoalLedgers();
    ledgers.progress = { stallRounds: 1, replans: 1, inLoop: true, lastSpeaker: "Ada" };
    const block = formatLedgersForInstructions(ledgers);
    expect(block).toContain("the last rounds circled");
    expect(block).toContain(`new plans used 1/${GROUP_GOAL_MAX_REPLANS}`);
    expect(block).toContain("last assigned Ada");
  });
});

describe("coordinate_bots structured brief fields (#5656)", () => {
  it("prefixes the fields the caller set, in order, above the request", () => {
    expect(foldCoordinateBrief("Do the work", {})).toBe("Do the work");
    const folded = foldCoordinateBrief("Do the work", {
      objective: "Ship the release notes",
      output_format: "Markdown bullets",
      sources: "docs/releases/",
      boundaries: "Do not push",
    });
    expect(folded).toBe(
      "Objective: Ship the release notes\nOutput format: Markdown bullets\nSources: docs/releases/\nBoundaries: Do not push\n\nDo the work",
    );
  });

  it("shrinks the brief rather than the request, and never passes the route's limit", () => {
    const message = "x".repeat(COORDINATE_MESSAGE_MAX_CHARS - 4_000);
    const folded = foldCoordinateBrief(message, { objective: "o".repeat(5_000), boundaries: "b".repeat(5_000) });
    expect(folded.length).toBeLessThanOrEqual(COORDINATE_MESSAGE_MAX_CHARS);
    expect(folded.endsWith(message)).toBe(true);

    const tight = foldCoordinateBrief("x".repeat(COORDINATE_MESSAGE_MAX_CHARS), { objective: "Restore sign-in" });
    expect(tight).toHaveLength(COORDINATE_MESSAGE_MAX_CHARS);
    expect(tight).toBe("x".repeat(COORDINATE_MESSAGE_MAX_CHARS));
  });

  it("ignores blank fields and clips each one to its own bound", () => {
    const folded = foldCoordinateBrief("Do the work", { objective: "   ", output_format: "y".repeat(3_000) });
    expect(folded).toContain(`Output format: ${"y".repeat(1_000)}`);
    expect(folded).not.toContain("Objective:");
    expect(folded.endsWith("Do the work")).toBe(true);
  });
});
