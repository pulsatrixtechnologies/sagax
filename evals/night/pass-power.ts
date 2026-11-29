// pass^k: every one of k trials must pass (Anthropic demystifying evals).
// Distinct from pass@k (at least one of k). Client-facing agents need pass^k.

import type { NightReport, TaskEngineScore, TrialVerdict } from "./types.ts";

export function scorePassPowerK(trials: readonly TrialVerdict[]): TaskEngineScore[] {
  const groups = new Map<string, TrialVerdict[]>();
  for (const trial of trials) {
    const key = `${trial.taskId}::${trial.engine}`;
    const list = groups.get(key) ?? [];
    list.push(trial);
    groups.set(key, list);
  }
  const scores: TaskEngineScore[] = [];
  for (const [, list] of [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const first = list[0]!;
    const passes = list.filter((t) => t.passed).length;
    scores.push({
      taskId: first.taskId,
      engine: first.engine,
      trials: list.length,
      passes,
      passPowerK: list.length > 0 && passes === list.length,
    });
  }
  return scores;
}

export function buildNightReport(input: {
  mode: "offline" | "live";
  engines: string[];
  trials: TrialVerdict[];
  now?: () => Date;
}): NightReport {
  const scores = scorePassPowerK(input.trials);
  const passPowerKRate = scores.length ? scores.filter((s) => s.passPowerK).length / scores.length : 0;
  const taskIds = new Set(input.trials.map((t) => t.taskId));
  return {
    at: (input.now ?? (() => new Date()))().toISOString(),
    mode: input.mode,
    engines: [...input.engines],
    tasks: taskIds.size,
    scores,
    passPowerKRate,
    trials: [...input.trials],
  };
}
