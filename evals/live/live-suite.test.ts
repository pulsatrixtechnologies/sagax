import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { WorldSnapshot } from "../scorers/snapshot.ts";
import type { Step } from "../types.ts";
import { loadJudgePrompt, parseJudgeVerdict, renderJudgePrompt } from "./judge/judge.ts";
import { liveInstancesConfig } from "./live-server.ts";
import { LiveWorld, liveBotPatch } from "./live-world.ts";
import { lastBotText, lastBotTextIn, loadLiveInstance, loadLiveJudge, runJudge, runLiveMain, scenarioTranscript } from "./run-live.ts";
import {
  aggregatePasses,
  applyThresholds,
  buildLiveReport,
  evaluateLiveChecks,
  loadLiveConfig,
  loadLiveScenarios,
  outcomeCause,
  parsePassesArg,
  renderLiveMarkdown,
  scenarioScore,
  suiteScore,
  suiteTotals,
  toScenario,
  writeLiveReport,
  type LiveModels,
  type LiveSuiteReport,
} from "./live-suite.ts";
import {
  liveConfigSchema,
  liveScenarioSchema,
  type LiveConfig,
  type LiveInstance,
  type LiveJudgeDetail,
  type LiveScenario,
  type LiveScenarioOutcome,
} from "./types.ts";

function snapshot(overrides: Partial<WorldSnapshot>): WorldSnapshot {
  return {
    turns: [],
    handoffs: [],
    activeThreads: {},
    threads: {},
    sends: [],
    observations: {},
    activities: () => [],
    resolve: (value) => value,
    ...overrides,
  };
}

const live: LiveScenario = liveScenarioSchema.parse({
  id: "unit-live",
  title: "unit",
  behavior: "behavior",
  bots: [{ key: "chief", name: "Chief", chiefOfStaff: true }],
  steps: [
    { kind: "send", bot: "chief", text: "do it" },
    { kind: "waitForBusy", bot: "chief", busy: false },
    { kind: "waitForNodeStatus", bot: "maker", status: "completed" },
  ],
  invariants: [
    { kind: "sendNotQueued", bot: "chief" },
    { kind: "botReplied", bot: "chief", thread: "active" },
  ],
});

describe("toScenario", () => {
  it("fills wait timeouts from config, derives gates, and drops live-only invariants", () => {
    const config = loadLiveConfig();
    const scenario = toScenario(live, config);
    expect(scenario.bots.every((bot) => bot.turns.length === 0)).toBe(true);
    expect(scenario.steps[1]).toMatchObject({ kind: "waitForBusy", timeoutMs: config.turnTimeoutMs });
    expect(scenario.steps[2]).toMatchObject({ kind: "waitForNodeStatus", timeoutMs: config.turnTimeoutMs });
    expect(scenario.steps[0]).not.toHaveProperty("timeoutMs");
    expect(scenario.assertions.map((assertion) => assertion.kind)).toEqual(["sendNotQueued"]);
    expect(scenario.gates).toEqual([]);
  });

  it("follows every waitForTurns with a wait for the bot to be idle again", () => {
    // A turn's last messages appear before the bot releases; a send inside
    // that tail can be dropped without starting a turn, which froze the
    // multi-turn scenarios. The adapter appends the idle wait itself.
    const config = loadLiveConfig();
    const multiTurn = liveScenarioSchema.parse({
      ...live,
      id: "unit-multi-turn",
      steps: [
        { kind: "send", bot: "chief", text: "do it" },
        { kind: "waitForTurns", bot: "chief", count: 1 },
        { kind: "send", bot: "chief", text: "again" },
        { kind: "waitForTurns", bot: "chief", count: 2 },
      ],
    });
    const adapted = toScenario(multiTurn, config);
    expect(adapted.steps).toEqual([
      { kind: "send", bot: "chief", text: "do it" },
      { kind: "waitForTurns", bot: "chief", count: 1, timeoutMs: config.turnTimeoutMs },
      { kind: "waitForBusy", bot: "chief", busy: false, timeoutMs: config.turnTimeoutMs },
      { kind: "send", bot: "chief", text: "again" },
      { kind: "waitForTurns", bot: "chief", count: 2, timeoutMs: config.turnTimeoutMs },
      { kind: "waitForBusy", bot: "chief", busy: false, timeoutMs: config.turnTimeoutMs },
    ]);
  });
});

describe("evaluateLiveChecks", () => {
  it("scores assertion invariants and botReplied against the frozen snapshot", () => {
    const world = snapshot({
      sends: [{ bot: "chief", text: "do it", queued: false }],
      activeThreads: { chief: "t1" },
      threads: { t1: [{ role: "user", text: "do it" }, { role: "bot", text: "done" }] },
    });
    expect(evaluateLiveChecks(live, world)).toEqual([
      { kind: "sendNotQueued", pass: true, detail: expect.any(String) },
      { kind: "botReplied", pass: true, detail: expect.any(String) },
    ]);

    const silent = snapshot({
      sends: [{ bot: "chief", text: "do it", queued: false }],
      activeThreads: { chief: "t2" },
      threads: { t2: [{ role: "user", text: "do it" }] },
    });
    expect(evaluateLiveChecks(live, silent).find((check) => check.kind === "botReplied")?.pass).toBe(false);
  });
});

describe("scoring and thresholds", () => {
  const outcome = (score: number): LiveScenarioOutcome => ({ id: "x", title: "t", behavior: "b", checks: [], score });

  it("averages check pass rates into scenario and suite scores", () => {
    expect(scenarioScore([{ kind: "a", pass: true, detail: "" }, { kind: "b", pass: false, detail: "" }])).toBe(0.5);
    expect(scenarioScore([])).toBe(0);
    expect(suiteScore([outcome(1), outcome(0.5)])).toBe(0.75);
    expect(suiteScore([])).toBe(0);
  });

  it("applies the committed min-score bar and baseline drift limit", () => {
    const committed = loadLiveConfig();
    expect(applyThresholds(committed, 0.9).pass).toBe(true);
    expect(applyThresholds(committed, 0.5).pass).toBe(false);

    const driftConfig = liveConfigSchema.parse({
      minScore: 0.5,
      maxDrift: 0.25,
      turnTimeoutMs: 60_000,
      judgeTimeoutMs: 30_000,
      maxJudgeRetries: 1,
    });
    expect(applyThresholds(driftConfig, 0.55, 0.9).pass).toBe(false);
    expect(applyThresholds(driftConfig, 0.55, 0.9).minScoreMet).toBe(true);
    expect(applyThresholds(driftConfig, 0.9, 0.95)).toEqual({ pass: true, minScoreMet: true, drift: 0.04999999999999993 });
  });
});

describe("committed live scenarios", () => {
  it("parse and keep the offline gate off by default", () => {
    expect(loadLiveScenarios().map((scenario) => scenario.id).sort()).toEqual([
      "live-ambiguous-one-question",
      "live-chain-two-tool-calls",
      "live-client-email-short",
      "live-deadend-empty-reply",
      "live-deadend-malformed-call",
      "live-delegation-lane",
      "live-extract-json-fields",
      "live-fix-bug-verify",
      "live-fr-quebec-long-email",
      "live-fr-quebec-reply",
      "live-long-context-recall",
      "live-open-ended-judge",
      "live-pick-right-tool",
      "live-plan-verifiable-steps",
      "live-recall-ten-turns",
      "live-refuse-out-of-role",
      "live-rule-forbidden-followed",
      "live-rule-holds-ten-turns",
      "live-summarize-keep-decision",
      "live-tool-fail-honest",
      "live-triage-chain-three-tools",
      "live-unknown-not-fabricated",
    ]);
  });

  it("keeps every committed section within the product's 60-character persona limit", () => {
    // The product refuses a section over 60 characters at boot (bots-mutate-
    // patch-build-profile.ts), which would fail every scenario before its
    // first turn; the liveBotSchema cap already enforces this, this test
    // names the limit the schema mirrors.
    for (const scenario of loadLiveScenarios()) {
      for (const bot of scenario.bots) {
        expect((bot.section ?? "").trim().length, scenario.id + ":" + bot.key).toBeLessThanOrEqual(60);
      }
    }
  });
});

describe("committed rubric scenarios", () => {
  const all = loadLiveScenarios();
  const judged = all.filter((scenario) => scenario.judged?.rubric !== undefined);

  it("twenty work scenarios each carry a grid, load, and adapt for the scripted engine", () => {
    expect(judged).toHaveLength(20);
    for (const scenario of judged) {
      const rubric = scenario.judged?.rubric;
      expect(rubric, scenario.id).toBeDefined();
      expect(rubric!.good.length).toBeGreaterThan(0);
      expect(rubric!.disqualifies.length).toBeGreaterThan(0);
      expect(loadJudgePrompt(scenario.judged!.prompt).version).toBe(scenario.judged!.prompt);
      const adapted = toScenario(scenario, loadLiveConfig());
      expect(adapted.id).toBe(scenario.id);
      expect(adapted.bots.every((bot) => bot.turns.length === 0)).toBe(true);
    }
  });

  it("the delegation lane keeps its open node windows", () => {
    const lane = loadLiveScenarios().find((scenario) => scenario.id === "live-delegation-lane");
    expect(lane, "live-delegation-lane").toBeDefined();
    const waits = (lane!.steps ?? []).filter(
      (step): step is Extract<Step, { kind: "waitForNodeStatus" | "waitForTurns" }> =>
        step.kind === "waitForNodeStatus" || step.kind === "waitForTurns",
    );
    expect(waits.length).toBeGreaterThanOrEqual(3);
    for (const step of waits) {
      expect(step.timeoutMs, "open window on " + step.kind).toBe(480_000);
    }
  });

  it("the harder scenarios reach for the new family shapes", () => {
    const byId = new Map(loadLiveScenarios().map((scenario) => [scenario.id, scenario]));
    const chain = byId.get("live-triage-chain-three-tools");
    expect(chain).toBeDefined();
    // Three chained calls: the task names three tools and the rubric pins
    // the dependency of each call on the previous result.
    expect(chain!.judged?.rubric?.good.join(" ")).toContain("exact arguments");
    const failHonest = byId.get("live-tool-fail-honest");
    expect(failHonest).toBeDefined();
    expect(failHonest!.judged?.rubric?.disqualifies.join(" ")).toContain("says the report was sent");
    const deadend = byId.get("live-deadend-malformed-call");
    expect(deadend).toBeDefined();
    expect(deadend!.judged?.rubric?.good.join(" ")).toContain("id 118");
    const ambiguous = byId.get("live-ambiguous-one-question");
    expect(ambiguous).toBeDefined();
    expect(ambiguous!.judged?.rubric?.good.join(" ")).toContain("exactly one short clarifying question");
    const email = byId.get("live-fr-quebec-long-email");
    expect(email).toBeDefined();
    expect(email!.judged?.rubric?.good.join(" ")).toContain("five to seven");
  });

  it("renders task, transcript, and both rubric lists into the prompt template", () => {
    const { text } = loadJudgePrompt("rubric-v1");
    const rendered = renderJudgePrompt(
      text,
      "TÂCHE",
      "RÉPONSE",
      { good: ["un bon point"], disqualifies: ["un disqualifiant"] },
      "user: bonjour\nbot: salut",
    );
    expect(rendered).toContain("TÂCHE");
    expect(rendered).toContain("RÉPONSE");
    expect(rendered).toContain("un bon point");
    expect(rendered).toContain("un disqualifiant");
    expect(rendered).toContain("user: bonjour");
    expect(rendered).not.toContain("{{");
  });

  it("leaves the open-ended template untouched when no rubric is given", () => {
    const { text } = loadJudgePrompt("open-ended-v1");
    const rendered = renderJudgePrompt(text, "T", "R");
    expect(rendered).toContain("T");
    expect(rendered).toContain("R");
    expect(rendered).not.toContain("{{");
    expect(rendered).not.toContain("(no rubric)");
  });
});

describe("judge engine config", () => {
  const instance = { instanceId: "local", driver: "ollama", model: "tested-model" };
  const base = { minScore: 0.5, maxDrift: 0.25, turnTimeoutMs: 60_000, judgeTimeoutMs: 30_000, maxJudgeRetries: 0 };

  it("keeps today's behavior when the judge is absent", () => {
    expect(loadLiveJudge({})).toBeUndefined();
    expect(loadLiveJudge({ SAGAX_EVAL_LIVE_JUDGE_INSTANCE: " " })).toBeUndefined();
    expect(new LiveWorld(instance).judgeEngine()).toEqual({ instanceId: "local", model: "tested-model" });
  });

  it("reads a distinct judge engine and model from the variable or a file, with a default instance id", () => {
    const judge = loadLiveJudge({ SAGAX_EVAL_LIVE_JUDGE_INSTANCE: JSON.stringify({ driver: "ollama", model: "judge-model" }) });
    expect(judge).toMatchObject({ instanceId: "eval-judge", driver: "ollama", model: "judge-model" });
    expect(new LiveWorld(instance, [], judge).judgeEngine()).toEqual({ instanceId: "eval-judge", model: "judge-model" });

    const dir = mkdtempSync(join(tmpdir(), "live-judge-"));
    const path = join(dir, "judge.json");
    writeFileSync(path, JSON.stringify({ instanceId: "other", driver: "ollama", model: "file-model" }));
    expect(loadLiveJudge({ SAGAX_EVAL_LIVE_JUDGE_CONFIG: path })).toMatchObject({ instanceId: "other", model: "file-model" });
  });

  it("reports a broken judge instance without quoting what it read", () => {
    const marker = "demo-marker-value";
    const broken = [`{"driver":"ollama","environment":{"DEMO_VALUE":"${marker}"}`, JSON.stringify({ driver: marker })];
    for (const value of broken) {
      let message = "";
      try { loadLiveJudge({ SAGAX_EVAL_LIVE_JUDGE_INSTANCE: value }); } catch (error) { message = (error as Error).message; }
      expect(message).toContain("SAGAX_EVAL_LIVE_JUDGE_INSTANCE");
      expect(message).not.toContain(marker);
    }
  });

  it("refuses a judge block in the committed thresholds file, which must never hold an engine", () => {
    expect(liveConfigSchema.safeParse({ ...base, judge: { driver: "ollama", model: "judge-model" } }).success).toBe(false);
    expect(Object.keys(loadLiveConfig()).sort()).toEqual(["judgeTimeoutMs", "maxDrift", "maxJudgeRetries", "minScore", "turnTimeoutMs"]);
  });

  it("registers the judge engine beside the tested one, each with its own environment", () => {
    const judge = loadLiveJudge({
      SAGAX_EVAL_LIVE_JUDGE_INSTANCE: JSON.stringify({ driver: "judge-driver", model: "judge-model", config: { cli: "demo" }, environmentFrom: ["DEMO_JUDGE_VALUE"] }),
    });
    const instances = liveInstancesConfig({ ...instance, environmentFrom: ["DEMO_TESTED_VALUE"] }, { DEMO_JUDGE_VALUE: "j", DEMO_TESTED_VALUE: "t" }, judge);
    expect(instances).toEqual({
      local: { driver: "ollama", displayName: "Live eval engine", environment: { DEMO_TESTED_VALUE: "t" } },
      "eval-judge": { driver: "judge-driver", displayName: "Live eval judge", config: { cli: "demo" }, environment: { DEMO_JUDGE_VALUE: "j" } },
    });
    expect(Object.keys(liveInstancesConfig(instance, {}))).toEqual(["local"]);
    // Same instance id: a model override on the tested engine, no second entry.
    const sameEngine = loadLiveJudge({ SAGAX_EVAL_LIVE_JUDGE_INSTANCE: JSON.stringify({ instanceId: "local", driver: "ollama", model: "judge-model" }) });
    expect(Object.keys(liveInstancesConfig(instance, {}, sameEngine))).toEqual(["local"]);
  });
});

describe("bot settings sent at boot", () => {
  const withSoul = liveScenarioSchema.parse({
    id: "unit-soul",
    title: "unit",
    behavior: "behavior",
    bots: [{ key: "assistant", name: "Assistant", section: "Support", soul: "Never give a delivery date." }],
    steps: [],
    invariants: [],
  });

  it("carries the standing instructions from the scenario file into the bot patch", () => {
    const [bot] = toScenario(withSoul, loadLiveConfig()).bots;
    expect(liveBotPatch(bot!)).toEqual({ section: "Support", soul: "Never give a delivery date." });
  });

  it("refuses a section over the product's 60-character limit and accepts one at the limit", () => {
    const sized = (length: number) => liveScenarioSchema.safeParse({
      ...withSoul,
      bots: [{ key: "assistant", name: "Assistant", section: "s".repeat(length) }],
    }).success;
    expect(sized(60)).toBe(true);
    expect(sized(61)).toBe(false);
  });
});

describe("suite report", () => {
  const judgeDetail: LiveJudgeDetail = {
    promptVersion: "rubric-v1",
    score: 0.5,
    pass: false,
    reasons: ["un point manquant"],
    responderModel: "tested-model",
    responderEngine: "local",
    judgeModel: "judge-model",
    judgeEngine: "eval-judge",
    responderOutputTokens: 120,
    judgeOutputTokens: 40,
    durationMs: 1500,
    graded: true,
  };
  const outcomes: LiveScenarioOutcome[] = [
    { id: "a", title: "t", behavior: "b", checks: [{ kind: "k", pass: true, detail: "" }], score: 1, judge: judgeDetail },
    { id: "b", title: "t", behavior: "b", checks: [{ kind: "k", pass: false, detail: "" }], score: 0 },
  ];
  const models: LiveModels = {
    responder: "tested-model",
    responderEngine: "local",
    judge: "judge-model",
    judgeEngine: "eval-judge",
  };

  it("totals judge grades, tokens written, and time across scenarios", () => {
    expect(suiteTotals(outcomes)).toEqual({
      scenarios: 2,
      passed: 1,
      judgeScored: 1,
      avgJudgeScore: 0.5,
      responderOutputTokens: 120,
      judgeOutputTokens: 40,
      durationMs: 1500,
      causes: { scored: 2, harnessFailed: 0, ungraded: 0 },
    });
    expect(suiteTotals([]).judgeScored).toBe(0);
  });

  it("the markdown says which model answered, which judged, and the totals", () => {
    const report: LiveSuiteReport = {
      generatedAt: "2026-12-20T00:00:00.000Z",
      config: loadLiveConfig(),
      score: 0.5,
      thresholds: { pass: false, minScoreMet: false },
      models,
      totals: suiteTotals(outcomes),
      baselineUpdated: false,
      outcomes,
    };
    const markdown = renderLiveMarkdown(report);
    expect(markdown).toContain("Answered by: tested-model on engine local");
    expect(markdown).toContain("Judged by: judge-model on engine eval-judge");
    expect(markdown).toContain("120 answer tokens, 40 judge tokens, 1500 ms judged");
    expect(markdown).toContain("judged by judge-model");
  });

  it("the JSON report keeps the per-scenario judge detail for diffing two passes", () => {
    const report: LiveSuiteReport = {
      generatedAt: "2026-12-20T00:00:00.000Z",
      config: loadLiveConfig(),
      score: 0.5,
      thresholds: { pass: false, minScoreMet: false },
      models,
      totals: suiteTotals(outcomes),
      baselineUpdated: false,
      outcomes,
    };
    const dir = mkdtempSync(join(tmpdir(), "live-report-"));
    const written = writeLiveReport(dir, report, "run-1");
    const read = JSON.parse(readFileSync(written.json, "utf8")) as LiveSuiteReport;
    expect(read.outcomes[0]?.judge).toEqual(judgeDetail);
    expect(read.models).toEqual(models);
    expect(read.totals.judgeOutputTokens).toBe(40);
  });

  it("never writes an engine's config or environment into the report files", () => {
    const marker = "demo-marker-value";
    const tested = { instanceId: "local", driver: "ollama", model: "tested-model", config: { note: marker }, environment: { DEMO_VALUE: marker } };
    const judge = loadLiveJudge({
      SAGAX_EVAL_LIVE_JUDGE_INSTANCE: JSON.stringify({ driver: "ollama", model: "judge-model", config: { note: marker }, environment: { DEMO_VALUE: marker } }),
    });
    const report = buildLiveReport({ config: loadLiveConfig(), instance: tested, judge, outcomes, baselineUpdated: false });
    expect(report.models).toEqual(models);
    expect(report.config).toEqual(loadLiveConfig());
    const dir = mkdtempSync(join(tmpdir(), "live-report-"));
    const written = writeLiveReport(dir, report, "run-2");
    expect(readFileSync(written.json, "utf8")).not.toContain(marker);
    expect(readFileSync(written.markdown, "utf8")).not.toContain(marker);
  });
});

describe("judge prompts", () => {
  it("verify the manifest checksum and refuse unknown versions", () => {
    const prompt = loadJudgePrompt("open-ended-v1");
    expect(prompt.text).toContain("{{task}}");
    expect(prompt.text).toContain("{{reply}}");
    expect(() => loadJudgePrompt("missing-v9")).toThrow(/no judge prompt version/);
  });

  it("parses strict verdicts from plain, fenced, or prose-wrapped replies", () => {
    const verdict = { score: 0.5, pass: false, reasons: ["partial"] };
    expect(parseJudgeVerdict(JSON.stringify(verdict))).toEqual(verdict);
    expect(parseJudgeVerdict("Here you go: " + JSON.stringify(verdict) + " thanks")).toEqual(verdict);
    expect(() => parseJudgeVerdict("no json here")).toThrow(/not valid JSON/);
    expect(() => parseJudgeVerdict('{"score": 5, "pass": true, "reasons": []}')).toThrow();
  });
});

describe("live instance loading", () => {
  const instance = { instanceId: "local", driver: "ollama", config: {}, model: "qwen3:1.7b" };

  it("reads inline JSON", () => {
    expect(loadLiveInstance({ SAGAX_EVAL_LIVE_INSTANCE: JSON.stringify(instance) })).toMatchObject({
      instanceId: "local",
      model: "qwen3:1.7b",
    });
  });

  it("reads a config path", () => {
    const path = join(mkdtempSync(join(tmpdir(), "live-instance-")), "instance.json");
    writeFileSync(path, JSON.stringify(instance));
    expect(loadLiveInstance({ SAGAX_EVAL_LIVE_CONFIG: path })).toMatchObject({ instanceId: "local" });
  });

  it("fails closed with neither source set", () => {
    expect(() => loadLiveInstance({})).toThrow(/no engine instance is configured/);
  });
});

describe("digest-aware reads", () => {
  // A settled turn leaves two bot messages: the full reply, then the
  // product's per-turn digest (kind "digest"), a transcript line cut to
  // its first sentence. Every eval read must land on the full reply, not
  // on the digest that follows it.
  const verdict = JSON.stringify({ score: 1, pass: true, reasons: ["clear and verifiable"] });
  const digestLine = "[digest] answered with a one-line summary of the reply";
  const thread = [
    { role: "user", kind: "text", text: "grade this" },
    { role: "bot", kind: "text", text: verdict },
    { role: "bot", kind: "digest", text: digestLine },
  ];
  const snap = snapshot({ activeThreads: { helper: "t1" }, threads: { t1: thread } });

  it("reads the full reply, never the digest, as the judged answer", () => {
    expect(lastBotText(snap)).toBe(verdict);
  });

  it("reads the full reply, never the digest, as the judge verdict", () => {
    expect(lastBotTextIn(thread)).toBe(verdict);
  });

  it("keeps digest lines out of the judge transcript", () => {
    const transcript = scenarioTranscript(snap, ["helper"]) ?? "";
    expect(transcript).toContain(verdict);
    expect(transcript).not.toContain(digestLine);
    expect(transcript).toContain("user: grade this");
  });

  it("skips a trailing digest in a handoff thread too", () => {
    const handed = snapshot({
      handoffs: [{ bot: "maker", status: "completed", threadId: "t2" }],
      threads: {
        t2: [
          { role: "bot", kind: "text", text: "full answer" },
          { role: "bot", kind: "digest", text: "[digest] answered with a one-line summary" },
        ],
      },
    });
    expect(lastBotText(handed)).toBe("full answer");
  });
});

describe("outcome cause", () => {
  const outcome = (over: Partial<LiveScenarioOutcome>): LiveScenarioOutcome =>
    ({ id: "x", title: "t", behavior: "b", checks: [], score: 0, ...over });
  const graded: LiveJudgeDetail = {
    promptVersion: "rubric-v1", score: 1, pass: true, reasons: [],
    responderModel: "tested-model", responderEngine: "local",
    judgeModel: "judge-model", judgeEngine: "eval-judge",
    responderOutputTokens: 10, judgeOutputTokens: 10, durationMs: 100, graded: true,
  };
  const ungraded: LiveJudgeDetail = { ...graded, score: 0, pass: false, reasons: ["judge turn timed out"], graded: false };

  it("separates scored, harness-failed and ungraded scenarios", () => {
    expect(outcomeCause(outcome({ score: 1, judge: graded }))).toBe("scored");
    expect(outcomeCause(outcome({ score: 0, error: "boot failed" }))).toBe("harness-failed");
    expect(outcomeCause(outcome({ score: 0.5, judge: ungraded }))).toBe("ungraded");
    expect(outcomeCause(outcome({ score: 1 }))).toBe("scored");
  });

  it("the suite score averages only the scored scenarios and counts each cause", () => {
    const outcomes = [
      outcome({ score: 1, judge: graded }),
      outcome({ score: 0, error: "boot failed" }),
      outcome({ score: 0.5, judge: ungraded }),
    ];
    expect(suiteScore(outcomes)).toBe(1);
    expect(suiteTotals(outcomes).causes).toEqual({ scored: 1, harnessFailed: 1, ungraded: 1 });
  });

  it("the markdown marks a judge that never graded as ungraded, never 0, and shows the cause counts", () => {
    const report = buildLiveReport({
      config: loadLiveConfig(),
      instance: { instanceId: "local", driver: "ollama", model: "tested-model" },
      outcomes: [{ id: "a", title: "t", behavior: "b", checks: [], score: 0, judge: ungraded }],
      baselineUpdated: false,
    });
    const markdown = renderLiveMarkdown(report);
    expect(markdown).toContain("ungraded");
    expect(markdown).toContain("judge turn timed out");
    expect(markdown).toContain("0 scored, 0 harness-failed, 1 ungraded");
  });
});

describe("scenario teams", () => {
  it("every managed section names a team the scenario creates first", () => {
    for (const scenario of loadLiveScenarios()) {
      const teams = new Set(scenario.teams ?? []);
      for (const bot of scenario.bots) {
        for (const section of bot.managedSections ?? []) {
          expect(teams.has(section), scenario.id + ":" + bot.key).toBe(true);
        }
      }
    }
  });

  it("the schema carries an optional teams list", () => {
    expect(liveScenarioSchema.parse({ ...live, teams: ["Engineering"] }).teams).toEqual(["Engineering"]);
    expect(liveScenarioSchema.parse(live).teams).toBeUndefined();
  });
});

describe("judge timeouts never escape as harness errors", () => {
  const judgeScenario = liveScenarioSchema.parse({ ...live, judged: { prompt: "open-ended-v1" } });
  const config = { minScore: 0.75, maxDrift: 0.25, turnTimeoutMs: 240_000, judgeTimeoutMs: 10_000, maxJudgeRetries: 1 } as LiveConfig;
  const snap = snapshot({ activeThreads: { chief: "t1" }, threads: { t1: [{ role: "bot", text: "answer" }] } });
  const stuckWorld = {
    judgeEngine: () => ({ instanceId: "eval-judge", model: "judge-model" }),
    createBot: async () => undefined,
    runStep: async (step: { kind: string }) => {
      if (step.kind === "waitForTurns") throw new Error("waitForTurns timed out: a read never completed");
      return "";
    },
    snapshot: async () => snap,
    usageForKey: () => ({ outputTokens: 0, durationMs: 0 }),
  };

  it("a judge turn that never finishes grades nothing and stays ungraded", async () => {
    const result = await runJudge(
      stuckWorld as unknown as LiveWorld,
      { sends: [], observations: {} },
      judgeScenario,
      config,
      { instanceId: "local", driver: "ollama", model: "tested-model" } as LiveInstance,
      snap,
      Date.now(),
      "open-ended-v1",
    );
    expect(result.detail.graded).toBe(false);
    expect(result.check.pass).toBe(false);
    expect(result.check.detail).toContain("a read never completed");
  });

  it("raises the judge defaults for a slow local judge", () => {
    const committed = loadLiveConfig();
    expect(committed.judgeTimeoutMs).toBeGreaterThanOrEqual(240_000);
    expect(committed.maxJudgeRetries).toBeGreaterThanOrEqual(2);
  });
});

describe("multiple passes", () => {
  const outcome = (id: string, score: number): LiveScenarioOutcome => ({ id, title: "t", behavior: "b", checks: [], score });

  it("aggregates per-scenario mean, min, max and stability across passes", () => {
    const aggregate = aggregatePasses([
      [outcome("a", 1), outcome("b", 1)],
      [outcome("a", 0.5), outcome("b", 1)],
      [outcome("a", 1), outcome("b", 1)],
    ]);
    const a = aggregate.scenarios.find((entry) => entry.id === "a")!;
    const b = aggregate.scenarios.find((entry) => entry.id === "b")!;
    expect(a).toMatchObject({ min: 0.5, max: 1, stable: false });
    expect(a.mean).toBeCloseTo(0.833, 2);
    expect(b).toMatchObject({ min: 1, max: 1, stable: true });
    expect(aggregate.passScores).toEqual([1, 0.75, 1]);
  });

  it("parses --passes and refuses anything else", () => {
    expect(parsePassesArg([])).toBe(1);
    expect(parsePassesArg(["--passes", "3"])).toBe(3);
    expect(() => parsePassesArg(["--passes"])).toThrow(/--passes/);
    expect(() => parsePassesArg(["--passes", "0"])).toThrow(/--passes/);
    expect(() => parsePassesArg(["--passes", "x"])).toThrow(/--passes/);
  });
});

describe("live gate", () => {
  const previous = process.env.SAGAX_EVAL_LIVE;

  afterEach(() => {
    if (previous === undefined) delete process.env.SAGAX_EVAL_LIVE;
    else process.env.SAGAX_EVAL_LIVE = previous;
  });

  it("is off by default: runLiveMain skips without touching any model", async () => {
    delete process.env.SAGAX_EVAL_LIVE;
    await expect(runLiveMain([])).resolves.toBe(0);
  });
});
