import type { GroupGoalRunStatus, GroupGoalStep } from "../../shared/group-goal-run.ts";
import { quoteInNote } from "../peers/peer-provenance.ts";

export type ObservedGoalStep = GroupGoalStep & { startedAt: number; planStep?: string };
type GoalWork = {
  turnCount: number;
  steps?: ObservedGoalStep[];
  ledgers?: { task: { plan: string[] } };
};

export function linkedGoalStep(plan: readonly string[], step: string | undefined, instruction: string): string | undefined {
  return plan.find((label) => label === (step ?? quoteInNote(instruction, 2_000)));
}

export function beginGoalStep(run: GoalWork, botName: string, assignment?: string, planStep?: string): ObservedGoalStep {
  const step: ObservedGoalStep = {
    id: `turn-${run.turnCount}`,
    label: planStep ?? (assignment ? quoteInNote(assignment, 160) : "Coordinate the goal"),
    by: quoteInNote(botName, 100),
    status: "running",
    startedAt: Date.now(),
    planStep,
  };
  (run.steps ??= []).push(step);
  return step;
}

export function settleGoalStep(step: ObservedGoalStep, settled: boolean) {
  step.status = settled ? "completed" : "failed";
  step.durationMs = Math.max(0, Date.now() - step.startedAt);
}

export function goalSteps(run: GoalWork, status: GroupGoalRunStatus): GroupGoalStep[] {
  const observed = run.steps ?? [];
  const plan = run.ledgers?.task.plan ?? [];
  const matched = new Set<string>();
  const steps = observed.map(({ startedAt: _startedAt, planStep, ...step }): GroupGoalStep => {
    const planned = planStep !== undefined && plan.includes(planStep);
    if (planned) matched.add(planStep);
    return {
      ...step,
      ...(planned ? { planned: true } : {}),
      ...(step.status === "running" && status !== "working" ? { status: status === "failed" ? "failed" : "stopped" } : {}),
    };
  });
  for (const [index, label] of plan.entries()) {
    if (!matched.has(label)) steps.push({ id: `plan-${index}`, label, status: "upcoming", planned: true });
  }
  return steps;
}

export function goalRunText(status: string, goal: string, detail: string | undefined, steps: readonly GroupGoalStep[]): string {
  const context = detail && detail !== goal ? `

${detail}` : "";
  return `Goal ${status}: ${goal}${context}${goalStepsText(steps)}`;
}

export function goalStepsText(steps: readonly GroupGoalStep[]): string {
  if (!steps.length) return "";
  const state = { running: "In progress", completed: "Done", upcoming: "Upcoming", failed: "Failed", stopped: "Stopped" };
  return "\n\n" + steps.map((step) => {
    const by = step.by ? ` (${step.by})` : "";
    const duration = step.durationMs === undefined ? "" : ` · ${step.durationMs / 1_000}s`;
    return `${state[step.status]}: ${step.label}${by}${duration}`;
  }).join("\n");
}
