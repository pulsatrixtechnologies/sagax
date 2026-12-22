// A skill run that fails partway can be resumed at its failed step for seven
// days (#9818): the steps already done are never run again, and once the
// window passes the run can no longer be resumed. The record lives beside the
// skill's control state (DATA_DIR/skill-state/<bot>/runs), one JSON file per
// run, so a run survives a restart between the failure and the resume.
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { writeFileAtomic } from "../atomic.ts";
import { isSkillName } from "../../shared/skill-md.ts";

/** How long a failed run stays resumable after its last failed step. */
export const SKILL_RESUME_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export type SkillStepStatus = "done" | "failed";

export interface SkillStepRecord {
  step: number;
  status: SkillStepStatus;
  at: number;
}

export interface SkillRunRecord {
  id: string;
  name: string;
  startedAt: number;
  /** Steps in order; the last one is the current position. */
  steps: SkillStepRecord[];
  /** When the current failing step failed; null while the run is not failed. */
  failedAt: number | null;
}

export type SkillResumeResult =
  | { resumeFrom: number; completedSteps: number[]; failedStep: number }
  | { error: "not_found" | "not_failed" | "expired" };

const runFile = (dir: string, id: string) => join(dir, `${id}.json`);

function readRun(dir: string, id: string): SkillRunRecord | null {
  try {
    const raw = JSON.parse(readFileSync(runFile(dir, id), "utf8")) as Partial<SkillRunRecord>;
    if (typeof raw.id !== "string" || typeof raw.name !== "string" || typeof raw.startedAt !== "number" || !Array.isArray(raw.steps)) return null;
    const steps: SkillStepRecord[] = [];
    for (const entry of raw.steps) {
      const step = entry as Partial<SkillStepRecord>;
      if (typeof step.step !== "number" || (step.status !== "done" && step.status !== "failed") || typeof step.at !== "number") return null;
      steps.push({ step: step.step, status: step.status, at: step.at });
    }
    const failedAt = typeof raw.failedAt === "number" ? raw.failedAt : null;
    // A failure needs a failed step to point at: a record that claims failedAt
    // with no steps is corrupt, so it is rejected rather than resumed.
    if (steps.length === 0 && failedAt !== null) return null;
    return { id: raw.id, name: raw.name, startedAt: raw.startedAt, steps, failedAt };
  } catch {
    return null;
  }
}

function writeRun(dir: string, run: SkillRunRecord): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileAtomic(runFile(dir, run.id), `${JSON.stringify(run)}\n`, { mode: 0o600 });
}

/** Starts a run for a skill. Steps are then recorded one at a time. */
export function startSkillRun(dir: string, name: string, options: { at: number }): SkillRunRecord | { error: "invalid_skill_name" } {
  if (!isSkillName(name)) return { error: "invalid_skill_name" };
  const run: SkillRunRecord = { id: randomUUID(), name, startedAt: options.at, steps: [], failedAt: null };
  writeRun(dir, run);
  return run;
}

/**
 * Records one step of a run. A new step must follow the last one in order;
 * a failed run may retry its failed step (done or failed again), which
 * replaces it and keeps the run resumable from the same position.
 */
export function recordSkillStep(
  dir: string,
  runId: string,
  options: { step: number; status: SkillStepStatus; at: number },
): SkillRunRecord | { error: "not_found" | "out_of_order" } {
  const run = readRun(dir, runId);
  if (!run) return { error: "not_found" };
  const last = run.steps[run.steps.length - 1];
  if (!last) {
    if (options.step !== 1) return { error: "out_of_order" };
  } else if (options.step === last.step && last.status === "failed") {
    run.steps[run.steps.length - 1] = { step: options.step, status: options.status, at: options.at };
    run.failedAt = options.status === "failed" ? options.at : null;
    writeRun(dir, run);
    return run;
  } else if (options.step !== last.step + 1) {
    return { error: "out_of_order" };
  }
  run.steps.push({ step: options.step, status: options.status, at: options.at });
  run.failedAt = options.status === "failed" ? options.at : null;
  writeRun(dir, run);
  return run;
}

/**
 * Resumes a failed run at its failed step. Allowed only while the run is
 * failed and the failure is at most seven days old; a resumed run is no
 * longer failed, and a later failure opens a new window.
 */
export function resumeSkillRun(dir: string, runId: string, options: { now: number }): SkillResumeResult {
  const run = readRun(dir, runId);
  if (!run) return { error: "not_found" };
  if (run.failedAt === null) return { error: "not_failed" };
  if (options.now - run.failedAt > SKILL_RESUME_WINDOW_MS) return { error: "expired" };
  const failedStep = run.steps[run.steps.length - 1]!.step;
  const completedSteps = run.steps.filter((step) => step.status === "done").map((step) => step.step);
  run.failedAt = null;
  writeRun(dir, run);
  return { resumeFrom: failedStep, completedSteps, failedStep };
}
