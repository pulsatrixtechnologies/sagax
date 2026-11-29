import { describe, expect, it } from "vitest";
import { buildNightReport, scorePassPowerK } from "./pass-power.ts";
import type { TrialVerdict } from "./types.ts";

const trial = (taskId: string, engine: string, trial: number, passed: boolean): TrialVerdict => ({
  taskId, engine, trial, passed, durationMs: 10,
});

describe("scorePassPowerK (#5654)", () => {
  it("requires every trial to pass for pass^k", () => {
    const scores = scorePassPowerK([
      trial("t1", "claude", 1, true),
      trial("t1", "claude", 2, true),
      trial("t1", "claude", 3, false),
      trial("t1", "grok", 1, true),
      trial("t1", "grok", 2, true),
      trial("t1", "grok", 3, true),
    ]);
    expect(scores).toEqual([
      { taskId: "t1", engine: "claude", trials: 3, passes: 2, passPowerK: false },
      { taskId: "t1", engine: "grok", trials: 3, passes: 3, passPowerK: true },
    ]);
  });
});

describe("buildNightReport", () => {
  it("reports the pass^k rate across task-engine pairs", () => {
    const report = buildNightReport({
      mode: "offline",
      engines: ["claude", "grok"],
      trials: [
        trial("a", "claude", 1, true),
        trial("a", "claude", 2, true),
        trial("a", "claude", 3, true),
        trial("a", "grok", 1, true),
        trial("a", "grok", 2, false),
        trial("a", "grok", 3, true),
      ],
      now: () => new Date("2026-11-28T12:00:00.000Z"),
    });
    expect(report.at).toBe("2026-11-28T12:00:00.000Z");
    expect(report.tasks).toBe(1);
    expect(report.passPowerKRate).toBe(0.5);
  });
});
