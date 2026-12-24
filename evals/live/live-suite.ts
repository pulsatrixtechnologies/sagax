import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Assertion, Scenario, Step } from "../types.ts";
import { evaluateAssertions } from "../scorers/assertions.ts";
import type { WorldSnapshot } from "../scorers/snapshot.ts";
import {
  liveConfigSchema,
  liveScenarioSchema,
  type LiveCheckResult,
  type LiveConfig,
  type LiveInstance,
  type LiveInvariant,
  type LiveJudgeConfig,
  type LiveScenario,
  type LiveScenarioOutcome,
} from "./types.ts";

export interface LiveModels {
  responder: string;
  responderEngine: string;
  judge: string;
  judgeEngine: string;
}

/** Tier-3 glue: loading, adapting, checking and scoring live scenarios.
 * Pure functions only — everything that touches a server or a real model
 * lives in run-live.ts, so all of this is unit-testable offline. */

const LIVE_DIR = join(dirname(fileURLToPath(import.meta.url)));
export const LIVE_SCENARIOS_DIR = join(LIVE_DIR, "scenarios");
export const LIVE_BASELINES_DIR = join(LIVE_DIR, "baselines");
export const LIVE_CONFIG_PATH = join(LIVE_DIR, "config.json");

export function loadLiveScenarios(dir: string = LIVE_SCENARIOS_DIR): LiveScenario[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((name) => liveScenarioSchema.parse(JSON.parse(readFileSync(join(dir, name), "utf8"))));
}

export function loadLiveConfig(path: string = LIVE_CONFIG_PATH): LiveConfig {
  return liveConfigSchema.parse(JSON.parse(readFileSync(path, "utf8")));
}

/** Steps whose default timeout must widen to the live turn timeout: a real
 * model turn takes seconds-to-minutes, unlike the scripted engine. */
const WAIT_STEP_KINDS = new Set<Step["kind"]>([
  "waitForTurns",
  "waitForNodeStatus",
  "waitForBusy",
  "waitForActivity",
  "waitForRoutineRun",
]);

type WaitStepKind =
  | "waitForTurns"
  | "waitForNodeStatus"
  | "waitForBusy"
  | "waitForActivity"
  | "waitForRoutineRun";
type WaitStep = Extract<Step, { kind: WaitStepKind }>;

function isWaitStep(step: Step): step is WaitStep {
  return WAIT_STEP_KINDS.has(step.kind as WaitStepKind);
}

/** Adapts a live scenario into the tier-1 scenario shape the world already
 * boots: empty scripted turns (the real model drives), wait steps widened
 * to the configured turn timeout, only the assertion-shaped invariants
 * (botReplied is live-only and scored separately), and after every
 * waitForTurns an extra wait for the bot to be idle again: a turn's last
 * messages can appear before the bot releases, and a send inside that tail
 * window can be dropped without ever starting a turn, which froze every
 * multi-turn scenario. */
export function toScenario(live: LiveScenario, config: LiveConfig): Scenario {
  return {
    id: live.id,
    title: live.title,
    behavior: live.behavior,
    world: "coordination",
    gates: [...new Set(live.steps.flatMap((step) => (step.kind === "writeGate" ? [step.gate] : [])))],
    librarySkills: [],
    bots: live.bots.map((bot) => ({ ...bot, turns: [] })),
    steps: live.steps.flatMap((step): Step[] => {
      const widened = isWaitStep(step) && step.timeoutMs === undefined ? { ...step, timeoutMs: config.turnTimeoutMs } : step;
      if (widened.kind !== "waitForTurns") return [widened];
      return [widened, { kind: "waitForBusy", bot: widened.bot, busy: false, timeoutMs: config.turnTimeoutMs }];
    }),
    assertions: live.invariants.filter((invariant): invariant is Assertion => invariant.kind !== "botReplied"),
  };
}

type ReplyInvariant = Extract<LiveInvariant, { kind: "botReplied" }>;

export function evaluateLiveChecks(live: LiveScenario, snapshot: WorldSnapshot): LiveCheckResult[] {
  const invariantChecks = evaluateAssertions(
    live.invariants.filter((invariant): invariant is Assertion => invariant.kind !== "botReplied"),
    snapshot,
  ).map((result) => ({ kind: result.assertion.kind, pass: result.pass, detail: result.detail }));
  const replyChecks: LiveCheckResult[] = live.invariants
    .filter((invariant): invariant is ReplyInvariant => invariant.kind === "botReplied")
    .map((invariant) => {
      const threadId =
        invariant.thread === "active"
          ? snapshot.activeThreads[invariant.bot]
          : snapshot.handoffs.find((node) => node.bot === invariant.bot)?.threadId;
      if (threadId === undefined) {
        return { kind: "botReplied", pass: false, detail: "no " + invariant.thread + " thread found for " + invariant.bot };
      }
      const messages = snapshot.threads[threadId] ?? [];
      const replied = messages.some((message) => message.role === "bot" && (message.text ?? "").trim() !== "");
      return replied
        ? { kind: "botReplied", pass: true, detail: "bot text reply present in the " + invariant.thread + " thread" }
        : { kind: "botReplied", pass: false, detail: "no bot text reply in the " + invariant.thread + " thread" };
    });
  return [...invariantChecks, ...replyChecks];
}

export function scenarioScore(checks: LiveCheckResult[]): number {
  if (checks.length === 0) return 0;
  return checks.filter((check) => check.pass).length / checks.length;
}

/** Why an outcome carries no usable grade, when it does. The suite mixes
 * three causes, and only the scored ones may pull the bar: a harness
 * failure says nothing about the bot, and a judge that never returned a
 * verdict left nothing to grade (its 0 is never a grade). */
export type OutcomeCause = "scored" | "harness-failed" | "ungraded";

export function outcomeCause(outcome: LiveScenarioOutcome): OutcomeCause {
  if (outcome.error !== undefined) return "harness-failed";
  if (outcome.judge !== undefined && !outcome.judge.graded) return "ungraded";
  return "scored";
}

export function causeCounts(outcomes: LiveScenarioOutcome[]): { scored: number; harnessFailed: number; ungraded: number } {
  const causes = { scored: 0, harnessFailed: 0, ungraded: 0 };
  for (const outcome of outcomes) {
    const cause = outcomeCause(outcome);
    if (cause === "scored") causes.scored += 1;
    else if (cause === "harness-failed") causes.harnessFailed += 1;
    else causes.ungraded += 1;
  }
  return causes;
}

/** The suite score over the scored scenarios only: harness failures and
 * ungraded judges are counted and reported, never averaged in, so two
 * passes stay comparable when the timeout count moves. */
export function suiteScore(outcomes: LiveScenarioOutcome[]): number {
  const scored = outcomes.filter((outcome) => outcomeCause(outcome) === "scored");
  if (scored.length === 0) return 0;
  return scored.reduce((total, outcome) => total + outcome.score, 0) / scored.length;
}

export interface ThresholdResult {
  pass: boolean;
  minScoreMet: boolean;
  /** Score drop from the recorded baseline, when one exists. */
  drift?: number;
}

export function applyThresholds(config: LiveConfig, score: number, baseline?: number): ThresholdResult {
  const minScoreMet = score >= config.minScore;
  const drift = baseline === undefined ? undefined : Math.max(0, baseline - score);
  return {
    pass: minScoreMet && (drift === undefined || drift <= config.maxDrift),
    minScoreMet,
    ...(drift === undefined ? {} : { drift }),
  };
}

/** Suite-level totals for a script to diff two passes: how many scenarios
 * ran and passed, the mean judge grade, tokens written, and wall time. */
export function suiteTotals(outcomes: LiveScenarioOutcome[]): {
  scenarios: number;
  passed: number;
  judgeScored: number;
  avgJudgeScore: number;
  responderOutputTokens: number;
  judgeOutputTokens: number;
  durationMs: number;
  causes: { scored: number; harnessFailed: number; ungraded: number };
} {
  const graded = outcomes.filter((outcome) => outcome.judge !== undefined && outcome.judge.graded);
  return {
    scenarios: outcomes.length,
    passed: outcomes.filter((outcome) => outcome.error === undefined && outcome.checks.every((check) => check.pass)).length,
    judgeScored: graded.length,
    avgJudgeScore: graded.length === 0 ? 0 : graded.reduce((total, outcome) => total + (outcome.judge?.score ?? 0), 0) / graded.length,
    responderOutputTokens: outcomes.reduce((total, outcome) => total + (outcome.judge?.responderOutputTokens ?? 0), 0),
    judgeOutputTokens: outcomes.reduce((total, outcome) => total + (outcome.judge?.judgeOutputTokens ?? 0), 0),
    durationMs: outcomes.reduce((total, outcome) => total + (outcome.judge?.durationMs ?? 0), 0),
    causes: causeCounts(outcomes),
  };
}

export interface LiveSuiteReport {
  generatedAt: string;
  config: LiveConfig;
  score: number;
  thresholds: ThresholdResult;
  models: LiveModels;
  totals: ReturnType<typeof suiteTotals>;
  baselineScore?: number;
  baselineUpdated: boolean;
  outcomes: LiveScenarioOutcome[];
}

/** Assembles the report from what a run produced. Of each engine only its
 * instance id and model are named: an instance's config and environment
 * can hold credentials and never reach a report. */
export function buildLiveReport(run: {
  config: LiveConfig;
  instance: LiveInstance;
  judge?: LiveJudgeConfig;
  outcomes: LiveScenarioOutcome[];
  baselineScore?: number;
  baselineUpdated: boolean;
}): LiveSuiteReport {
  const score = suiteScore(run.outcomes);
  return {
    generatedAt: new Date().toISOString(),
    config: liveConfigSchema.parse(run.config),
    score,
    thresholds: applyThresholds(run.config, score, run.baselineScore),
    models: {
      responder: run.instance.model,
      responderEngine: run.instance.instanceId,
      judge: run.judge?.model ?? run.instance.model,
      judgeEngine: run.judge?.instanceId ?? run.instance.instanceId,
    },
    totals: suiteTotals(run.outcomes),
    ...(run.baselineScore === undefined ? {} : { baselineScore: run.baselineScore }),
    baselineUpdated: run.baselineUpdated,
    outcomes: run.outcomes,
  };
}

export function renderLiveMarkdown(report: LiveSuiteReport): string {
  const lines: string[] = [
    "# Live-model smoke report",
    "",
    "- Generated: " + report.generatedAt,
    "- Outcome: " + (report.thresholds.pass ? "PASS" : "FAIL"),
    "- Suite score: " + report.score + " (bar >= " + report.config.minScore + ")",
    report.baselineScore === undefined
      ? "- Baseline: none recorded (first run)"
      : "- Baseline score: " +
        report.baselineScore +
        " (max drift " +
        report.config.maxDrift +
        (report.thresholds.drift === undefined ? "" : ", drift " + report.thresholds.drift) +
        ")",
    "- Scenarios: " + report.outcomes.length + " (" + report.outcomes.filter((outcome) => outcome.score === 1).length + " scored 1.0)",
    "- Causes: " + report.totals.causes.scored + " scored, " + report.totals.causes.harnessFailed +
      " harness-failed, " + report.totals.causes.ungraded + " ungraded (the score averages the scored only)",
    "- Answered by: " + report.models.responder + " on engine " + report.models.responderEngine,
    "- Judged by: " + report.models.judge + " on engine " + report.models.judgeEngine,
    "- Totals: " + report.totals.scenarios + " scenarios, " + report.totals.passed + " passed, " +
      report.totals.judgeScored + " judged (avg " + report.totals.avgJudgeScore.toFixed(2) + "), " +
      report.totals.responderOutputTokens + " answer tokens, " + report.totals.judgeOutputTokens + " judge tokens, " +
      report.totals.durationMs + " ms judged",
    "",
  ];
  for (const outcome of report.outcomes) {
    const ok = outcome.error === undefined && outcome.checks.every((check) => check.pass);
    lines.push("## " + (ok ? "PASS" : "FAIL") + " — " + outcome.id, "");
    lines.push(outcome.title, "", "Pinned behavior: " + outcome.behavior, "");
    lines.push("Score: " + outcome.score, "");
    if (outcome.error !== undefined) lines.push("Run error: " + outcome.error, "");
    if (outcome.judge !== undefined) {
      lines.push(
        outcome.judge.graded
          ? "Judge (" + outcome.judge.promptVersion + "): score " + outcome.judge.score +
            ", " + (outcome.judge.pass ? "pass" : "fail") +
            " — answered by " + outcome.judge.responderModel + ", judged by " + outcome.judge.judgeModel
          : "Judge (" + outcome.judge.promptVersion + "): ungraded, no verdict — " +
            (outcome.judge.reasons.join("; ") || "the judge never returned a grade") +
            " — answered by " + outcome.judge.responderModel + ", judged by " + outcome.judge.judgeModel,
        "",
      );
      lines.push(
        "Tokens: " + outcome.judge.responderOutputTokens + " answer + " + outcome.judge.judgeOutputTokens +
          " judge; judged in " + outcome.judge.durationMs + " ms",
        "",
      );
    }
    lines.push("### Checks", "");
    for (const check of outcome.checks) {
      lines.push("- " + (check.pass ? "pass" : "FAIL") + " — " + check.kind + ": " + check.detail.replaceAll("\n", " "));
    }
    lines.push("");
  }
  return lines.join("\n");
}

/** The --passes option: how many times the suite runs. A single run of a
 * flipping scenario proves nothing, so the option repeats the whole suite
 * and the aggregation below compares the passes per scenario. */
export function parsePassesArg(args: string[]): number {
  const index = args.indexOf("--passes");
  if (index === -1) return 1;
  const raw = args[index + 1];
  const value = Number(raw);
  if (raw === undefined || !Number.isInteger(value) || value < 1) {
    throw new Error("--passes expects an integer of at least 1");
  }
  return value;
}

export interface ScenarioPassStats {
  id: string;
  /** The per-pass scores of the scored passes only. */
  scores: number[];
  mean: number;
  min: number;
  max: number;
  /** Every scored pass gave the same score. */
  stable: boolean;
}

export function aggregatePasses(passes: LiveScenarioOutcome[][]): { scenarios: ScenarioPassStats[]; passScores: number[] } {
  const ids = [...new Set(passes.flat().map((outcome) => outcome.id))];
  const scenarios = ids.map((id) => {
    const scores = passes
      .map((pass) => pass.find((outcome) => outcome.id === id))
      .filter((outcome): outcome is LiveScenarioOutcome => outcome !== undefined && outcomeCause(outcome) === "scored")
      .map((outcome) => outcome.score);
    if (scores.length === 0) return { id, scores: [], mean: 0, min: 0, max: 0, stable: false };
    return {
      id,
      scores,
      mean: scores.reduce((total, score) => total + score, 0) / scores.length,
      min: Math.min(...scores),
      max: Math.max(...scores),
      stable: Math.min(...scores) === Math.max(...scores),
    };
  });
  return { scenarios, passScores: passes.map((pass) => suiteScore(pass)) };
}

export function renderPassesMarkdown(aggregate: { scenarios: ScenarioPassStats[]; passScores: number[] }): string {
  const lines: string[] = [
    "# Live multi-pass summary",
    "",
    "- Passes: " + aggregate.passScores.length,
    "- Suite score per pass (scored scenarios): " + aggregate.passScores.join(", "),
    "",
    "| Scenario | Mean | Min | Max | Stability |",
    "|---|---|---|---|---|",
  ];
  for (const scenario of aggregate.scenarios) {
    lines.push(
      "| " + scenario.id + " | " + scenario.mean.toFixed(3) + " | " + scenario.min + " | " + scenario.max +
        " | " + (scenario.stable ? "stable" : "change") + " |",
    );
  }
  return lines.join("\n");
}

export function writeLiveReport(outDir: string, report: LiveSuiteReport, runId: string): { json: string; markdown: string } {
  mkdirSync(outDir, { recursive: true });
  const json = join(outDir, runId + ".json");
  const markdown = join(outDir, runId + ".md");
  writeFileSync(json, JSON.stringify(report, null, 2) + "\n");
  writeFileSync(markdown, renderLiveMarkdown(report) + "\n");
  return { json, markdown };
}
