// A skill run that failed partway resumes at its failed step for seven days
// (#9818): the steps already done are not run again, and after the window the
// run can no longer be resumed.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { removeTempDir } from "../testing/cleanup.ts";

const resume = await import("./skill-resume.ts");

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.parse("2026-12-01T10:00:00.000Z");

describe("resuming a skill run", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "sagax-skill-resume-")); });
  afterEach(async () => { await removeTempDir(dir); });

  function startRun(name: string, at: number): string {
    const run = resume.startSkillRun(dir, name, { at });
    if ("error" in run) throw new Error(run.error);
    return run.id;
  }

  function failedAtStepThree(at: number): string {
    const id = startRun("weekly", at);
    expect(resume.recordSkillStep(dir, id, { step: 1, status: "done", at })).toBeTruthy();
    expect(resume.recordSkillStep(dir, id, { step: 2, status: "done", at: at + 1 })).toBeTruthy();
    const failed = resume.recordSkillStep(dir, id, { step: 3, status: "failed", at: at + 2 });
    expect("error" in failed).toBe(false);
    return id;
  }

  it("resumes on day 6 without repeating the steps already done", () => {
    const runId = failedAtStepThree(T0);
    const resumed = resume.resumeSkillRun(dir, runId, { now: T0 + 6 * DAY });
    expect(resumed).toEqual({ resumeFrom: 3, completedSteps: [1, 2], failedStep: 3 });
  });

  it("can no longer be resumed on day 8", () => {
    const runId = failedAtStepThree(T0);
    expect(resume.resumeSkillRun(dir, runId, { now: T0 + 8 * DAY })).toEqual({ error: "expired" });
  });

  it("still allows the resume exactly seven days after the failure", () => {
    const runId = failedAtStepThree(T0);
    const resumed = resume.resumeSkillRun(dir, runId, { now: T0 + 7 * DAY });
    expect("error" in resumed).toBe(false);
  });

  it("restarts the window when the resumed run fails again", () => {
    const runId = failedAtStepThree(T0);
    expect("error" in resume.resumeSkillRun(dir, runId, { now: T0 + 6 * DAY })).toBe(false);
    expect(resume.recordSkillStep(dir, runId, { step: 3, status: "done", at: T0 + 6 * DAY })).toBeTruthy();
    const failedAgain = resume.recordSkillStep(dir, runId, { step: 4, status: "failed", at: T0 + 6 * DAY + 1 });
    expect("error" in failedAgain).toBe(false);
    // The later failure is still within its own seven days.
    expect(resume.resumeSkillRun(dir, runId, { now: T0 + 6 * DAY + 5 * DAY })).toEqual({
      resumeFrom: 4,
      completedSteps: [1, 2, 3],
      failedStep: 4,
    });
    // A later failure opens its own window: seven days from that failure.
    const t1 = T0 + 6 * DAY + 1;
    expect(resume.recordSkillStep(dir, runId, { step: 4, status: "done", at: t1 + 1 })).toBeTruthy();
    expect(resume.recordSkillStep(dir, runId, { step: 5, status: "failed", at: t1 + 2 })).toBeTruthy();
    expect(resume.resumeSkillRun(dir, runId, { now: t1 + 8 * DAY })).toEqual({ error: "expired" });
    expect(resume.resumeSkillRun(dir, runId, { now: t1 + 6 * DAY })).toEqual({ resumeFrom: 5, completedSteps: [1, 2, 3, 4], failedStep: 5 });
  });

  it("does not resume a run that did not fail, and never resumes twice", () => {
    const plainRunId = startRun("weekly", T0);
    expect(resume.resumeSkillRun(dir, plainRunId, { now: T0 })).toEqual({ error: "not_failed" });
    resume.recordSkillStep(dir, plainRunId, { step: 1, status: "done", at: T0 });
    expect(resume.resumeSkillRun(dir, plainRunId, { now: T0 })).toEqual({ error: "not_failed" });

    const runId = failedAtStepThree(T0);
    expect("error" in resume.resumeSkillRun(dir, runId, { now: T0 + DAY })).toBe(false);
    expect(resume.resumeSkillRun(dir, runId, { now: T0 + 2 * DAY })).toEqual({ error: "not_failed" });
  });

  it("rejects unknown runs, unknown skills and steps out of order", () => {
    expect(resume.resumeSkillRun(dir, "missing", { now: T0 })).toEqual({ error: "not_found" });
    expect(resume.startSkillRun(dir, "not a name!", { at: T0 })).toEqual({ error: "invalid_skill_name" });
    const runId = startRun("weekly", T0);
    expect(resume.recordSkillStep(dir, runId, { step: 5, status: "done", at: T0 })).toEqual({ error: "out_of_order" });
    expect(resume.recordSkillStep(dir, "missing", { step: 1, status: "done", at: T0 })).toEqual({ error: "not_found" });
  });

  it("rejects a corrupt run file that claims a failure with no steps", () => {
    const id = "corrupt-run";
    writeFileSync(join(dir, `${id}.json`), JSON.stringify({ id, name: "weekly", startedAt: T0, steps: [], failedAt: T0 + 5 }), "utf8");
    expect(resume.resumeSkillRun(dir, id, { now: T0 + 6 * DAY })).toEqual({ error: "not_found" });
    expect(resume.recordSkillStep(dir, id, { step: 1, status: "done", at: T0 })).toEqual({ error: "not_found" });
  });

  it("keeps a run across a process restart through the saved file", async () => {
    const runId = failedAtStepThree(T0);
    // Drop the module and import a fresh one, as a new process would, then
    // read the run back from the saved file rather than any in-memory state.
    vi.resetModules();
    const fresh = await import("./skill-resume.ts");
    const resumed = fresh.resumeSkillRun(dir, runId, { now: T0 + 6 * DAY });
    expect("error" in resumed).toBe(false);
  });
});

it("keeps labels private to the speaker, restores a refused send and expires the card", async () => {
  const dir = mkdtempSync(join(tmpdir(), "skill-card-"));
  try {
    const run = resume.startSkillRun(dir, "sort", { at: T0, ownerId: "ada", threadId: "chat", title: "Sort" });
    if ("error" in run) throw new Error(run.error);
    resume.recordSkillStep(dir, run.id, { step: 1, label: "Read", status: "done", at: T0 });
    resume.recordSkillStep(dir, run.id, { step: 2, label: "File", status: "failed", at: T0, note: "Full" });
    expect(resume.unfinishedRuns(dir, "bob", T0)).toEqual([]);
    expect(resume.unfinishedRuns(dir, "ada", T0 + 8 * DAY)).toEqual([]);
    const claim = resume.claimRun(dir, "ada", "chat", { id: run.id, action: "resume", failedAt: T0 }, T0);
    expect(claim?.step).toBe(2);
    expect(resume.unfinishedRuns(dir, "ada", T0)).toEqual([]);
    claim?.restore();
    expect(resume.unfinishedRuns(dir, "ada", T0)).toMatchObject([{ title: "Sort", note: "Full", steps: [{ label: "Read" }, { label: "File" }] }]);
  } finally {
    await removeTempDir(dir);
  }
});

it("accepts only the current checkpoint and the next reported step of this run", async () => {
  const dir = mkdtempSync(join(tmpdir(), "skill-report-"));
  try {
    const report = (step: number, status: string) => resume.reportWorkStep(dir, "ada", "chat", {
      skill: "sort", title: "Sort cards", step, label: "File", status,
    });
    expect(report(1, "done")).toBe(true);
    expect(report(2, "paused")).toBe(true);
    const [item] = resume.unfinishedRuns(dir, "ada", Date.now());
    expect(item?.paused).toBe(true);
    const request = { id: item!.id, action: "resume", failedAt: item!.failedAt };
    expect(resume.claimRun(dir, "ada", "chat", { ...request, failedAt: 0 }, Date.now())).toBeUndefined();
    expect(resume.claimRun(dir, "ada", "other", request, Date.now())).toBeUndefined();
    expect(resume.claimRun(dir, "ada", "chat", request, Date.now())?.step).toBe(2);
    expect(report(1, "done")).toBeFalsy();
    expect(report(2, "done")).toBe(true);
    expect(resume.unfinishedRuns(dir, "ada", Date.now())).toEqual([]);
  } finally {
    await removeTempDir(dir);
  }
});
