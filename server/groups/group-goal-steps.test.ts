import { afterEach, describe, expect, it, vi } from "vitest";
import { beginGoalStep, goalSteps, goalStepsText, linkedGoalStep, settleGoalStep } from "./group-goal-steps.ts";
import type { ObservedGoalStep } from "./group-goal-steps.ts";

afterEach(() => vi.useRealTimers());

describe("goal work steps", () => {
  it("links only declared steps and reports measured durations", () => {
    const plan = ["Read records", "Compare totals", "Write the summary"];
    const run = { turnCount: 1, ledgers: { task: { plan } }, steps: [] as ObservedGoalStep[] };
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
    const first = beginGoalStep(run, "Scout", "Read records", linkedGoalStep(plan, undefined, "Read records"));
    vi.setSystemTime(2_250);
    settleGoalStep(first, true);
    run.turnCount++;
    beginGoalStep(run, "Scout", "Check the two statements", linkedGoalStep(plan, "Compare totals", "Check the two statements"));
    expect(linkedGoalStep(plan, "Missing", "Write the summary")).toBeUndefined();
    expect(goalSteps(run, "working")).toEqual([
      { id: "turn-1", label: "Read records", by: "Scout", status: "completed", planned: true, durationMs: 1_250 },
      { id: "turn-2", label: "Compare totals", by: "Scout", status: "running", planned: true },
      { id: "plan-2", label: "Write the summary", status: "upcoming", planned: true },
    ]);
    const stopped = goalSteps(run, "stopped");
    expect(stopped[1]).toMatchObject({ status: "stopped" });
    expect(stopped[1]).not.toHaveProperty("durationMs");
    expect(goalStepsText(stopped)).toBe("\n\nDone: Read records (Scout) · 1.25s\nStopped: Compare totals (Scout)\nUpcoming: Write the summary");

    run.ledgers.task.plan = ["Check receipts"];
    expect(goalSteps(run, "working").filter((step) => step.planned).map((step) => step.label)).toEqual(["Check receipts"]);
  });

  it("keeps an unplanned failed attempt and supplies no planned total", () => {
    const run = { turnCount: 1, steps: [] as ObservedGoalStep[] };
    const step = beginGoalStep(run, "Scout", "Read records");
    settleGoalStep(step, false);
    expect(goalSteps(run, "failed")).toEqual([
      { id: "turn-1", label: "Read records", by: "Scout", status: "failed", durationMs: expect.any(Number) },
    ]);
  });
});
