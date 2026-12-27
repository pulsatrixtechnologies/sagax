// A skill run that fails partway can be resumed at its failed step for seven
// days (#9818): the steps already done are never run again, and once the
// window passes the run can no longer be resumed. The record lives beside the
// skill's control state (DATA_DIR/skill-state/<bot>/runs), one JSON file per
// run, so a run survives a restart between the failure and the resume.
import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { WorkStep } from "../../shared/unfinished-work.ts";
import { writeFileAtomic } from "../atomic.ts";
import { isSkillName } from "../../shared/skill-md.ts";

/** How long a failed run stays resumable after its last failed step. */
export const SKILL_RESUME_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export type SkillStepStatus = WorkStep["status"];
export type SkillStepRecord = WorkStep;

interface RunContext {
  ownerId?: string;
  threadId?: string;
  title?: string;
}

export interface SkillRunRecord extends RunContext {
  paused?: boolean;
  note?: string;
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

export const skillRunsDir = (root: string, botId: string) => join(root, "skill-state", botId, "runs");
const runFile = (dir: string, id: string) => join(dir, `${id}.json`);

function readRun(dir: string, id: string): SkillRunRecord | null {
  try {
    const raw = JSON.parse(readFileSync(runFile(dir, id), "utf8")) as Partial<SkillRunRecord>;
    if (raw.id !== id || typeof raw.name !== "string" || !isSkillName(raw.name) || typeof raw.startedAt !== "number" || !Array.isArray(raw.steps)) return null;
    const steps: SkillStepRecord[] = [];
    for (const entry of raw.steps) {
      const step = entry as Partial<SkillStepRecord>;
      if (step.step !== steps.length + 1 || (step.status !== "done" && step.status !== "failed") || typeof step.at !== "number") return null;
      steps.push({ step: step.step, status: step.status, at: step.at, ...(typeof step.label === "string" && { label: step.label }) });
    }
    const failedAt = typeof raw.failedAt === "number" ? raw.failedAt : null;
    // A failure needs a failed step to point at: a record that claims failedAt
    // with no steps is corrupt, so it is rejected rather than resumed.
    if (failedAt !== null && steps.at(-1)?.status !== "failed") return null;
    if (steps.slice(0, -1).some((step) => step.status !== "done")) return null;
    const context = { ownerId: raw.ownerId, threadId: raw.threadId, title: raw.title, paused: raw.paused, note: raw.note };
    for (const field of [raw.ownerId, raw.threadId, raw.title, raw.note]) if (field !== undefined && typeof field !== "string") return null;
    return { ...context, id: raw.id, name: raw.name, startedAt: raw.startedAt, steps, failedAt };
  } catch {
    return null;
  }
}

function writeRun(dir: string, run: SkillRunRecord): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileAtomic(runFile(dir, run.id), `${JSON.stringify(run)}\n`, { mode: 0o600 });
}

/** Starts a run for a skill. Steps are then recorded one at a time. */
export function startSkillRun(dir: string, name: string, options: RunContext & { at: number }): SkillRunRecord | { error: "invalid_skill_name" } {
  if (!isSkillName(name)) return { error: "invalid_skill_name" };
  const run: SkillRunRecord = { ownerId: options.ownerId, threadId: options.threadId, title: options.title, id: randomUUID(), name, startedAt: options.at, steps: [], failedAt: null };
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
  options: WorkStep & { note?: string; paused?: boolean },
): SkillRunRecord | { error: "not_found" | "out_of_order" } {
  const run = readRun(dir, runId);
  if (!run) return { error: "not_found" };
  const last = run.steps[run.steps.length - 1];
  const { note, paused, ...step } = options;
  run.note = note;
  run.paused = paused;
  if (!last) {
    if (options.step !== 1) return { error: "out_of_order" };
  } else if (options.step === last.step && last.status === "failed") {
    run.steps[run.steps.length - 1] = { ...step, label: step.label ?? last.label };
    run.failedAt = options.status === "failed" ? options.at : null;
    writeRun(dir, run);
    return run;
  } else if (last.status === "failed" || options.step !== last.step + 1) {
    return { error: "out_of_order" };
  }
  run.steps.push(step);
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

const validId = /^[a-f0-9-]{36}$/;
function runsFor(dir: string, ownerId?: string): SkillRunRecord[] {
  let names: string[];
  try { names = readdirSync(dir); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  return names.flatMap((name) => {
    if (!name.endsWith(".json") || !validId.test(name.slice(0, -5))) return [];
    const run = readRun(dir, name.slice(0, -5));
    return run && run.ownerId?.toLowerCase() === ownerId?.toLowerCase() ? [run] : [];
  });
}

export function unfinishedRuns(dir: string, ownerId: string | undefined, now: number) {
  return runsFor(dir, ownerId).flatMap(({ id, name, title, threadId, steps, failedAt, paused, note }) =>
    failedAt === null || now - failedAt > SKILL_RESUME_WINDOW_MS ? [] :
      [{ id, title: title || name, threadId, steps, failedAt, paused, note }])
    .sort((a, b) => b.failedAt - a.failedAt);
}

/** Reserve before awaiting admission to the conversation. A refused send keeps its card. */
export function claimRun(dir: string, ownerId: string | undefined, threadId: string, request: { id?: unknown; action?: unknown; failedAt?: unknown }, now: number) {
  if (typeof request?.id !== "string" || !validId.test(request.id) || (request.action !== "resume" && request.action !== "restart")) return;
  const run = readRun(dir, request.id);
  if (!run || run.ownerId?.toLowerCase() !== ownerId?.toLowerCase() || (run.threadId ?? threadId) !== threadId) return;
  if (request.failedAt !== run.failedAt) return;
  const result = resumeSkillRun(dir, run.id, { now });
  if ("error" in result) return;
  const restart = request.action === "restart";
  if (restart) writeRun(dir, { ...run, failedAt: null, threadId, steps: [], paused: false, note: undefined });
  return {
    step: restart ? 1 : result.resumeFrom,
    restore: () => writeRun(dir, run),
  };
}

/** The bot reports one step at a time from its own conversation. */
export function reportWorkStep(dir: string, ownerId: string | undefined, threadId: string, body: Record<string, unknown>) {
  const { skill, title, step, label, status, note } = body;
  if (typeof skill !== "string" || !isSkillName(skill) || typeof title !== "string" || !title.trim() ||
      typeof label !== "string" || !label.trim() || typeof step !== "number" || !Number.isSafeInteger(step) ||
      (status !== "done" && status !== "failed" && status !== "paused")) return;
  const at = Date.now();
  const last = runsFor(dir, ownerId).filter((item) => item.threadId === threadId && item.name === skill && item.title === title)
    .sort((a, b) => b.startedAt - a.startedAt)[0];
  if (last?.failedAt != null && at - last.failedAt <= SKILL_RESUME_WINDOW_MS) return;
  const run = step === 1 && (!last || last.failedAt !== null || last.steps.at(-1)?.status === "done")
    ? startSkillRun(dir, skill, { at, title, threadId, ownerId }) : last;
  if (!run || "error" in run || run.failedAt !== null) return;
  const result = recordSkillStep(dir, run.id, { at, label, step, status: status === "done" ? "done" : "failed",
    paused: status === "paused", note: typeof note === "string" ? note : undefined });
  return !("error" in result);
}
