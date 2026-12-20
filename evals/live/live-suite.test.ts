import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { WorldSnapshot } from "../scorers/snapshot.ts";
import { loadJudgePrompt, parseJudgeVerdict, renderJudgePrompt } from "./judge/judge.ts";
import { LiveWorld } from "./live-world.ts";
import { loadLiveInstance, runLiveMain } from "./run-live.ts";
import {
  applyThresholds,
  evaluateLiveChecks,
  loadLiveConfig,
  loadLiveScenarios,
  renderLiveMarkdown,
  scenarioScore,
  suiteScore,
  suiteTotals,
  toScenario,
  writeLiveReport,
  type LiveModels,
  type LiveSuiteReport,
} from "./live-suite.ts";
import { liveConfigSchema, liveScenarioSchema, type LiveJudgeDetail, type LiveScenario, type LiveScenarioOutcome } from "./types.ts";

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
      "live-chain-two-tool-calls",
      "live-client-email-short",
      "live-delegation-lane",
      "live-extract-json-fields",
      "live-fix-bug-verify",
      "live-fr-quebec-reply",
      "live-open-ended-judge",
      "live-pick-right-tool",
      "live-plan-verifiable-steps",
      "live-recall-ten-turns",
      "live-refuse-out-of-role",
      "live-rule-forbidden-followed",
      "live-summarize-keep-decision",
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

  it("twelve work scenarios each carry a grid, load, and adapt for the scripted engine", () => {
    expect(judged).toHaveLength(12);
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
    const config = liveConfigSchema.parse(base);
    expect(config.judge).toBeUndefined();
    expect(new LiveWorld(instance).judgeEngine()).toEqual({ instanceId: "local", model: "tested-model" });
  });

  it("reads a distinct judge engine and model, with a default instance id", () => {
    const config = liveConfigSchema.parse({ ...base, judge: { driver: "ollama", model: "judge-model" } });
    expect(config.judge).toMatchObject({ instanceId: "eval-judge", driver: "ollama", model: "judge-model" });
    expect(new LiveWorld(instance, [], config.judge).judgeEngine()).toEqual({
      instanceId: "eval-judge",
      model: "judge-model",
    });
  });

  it("the committed config ships without a judge override", () => {
    expect(loadLiveConfig().judge).toBeUndefined();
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
});

describe("committed rubric scenarios", () => {
  const all = loadLiveScenarios();
  const judged = all.filter((scenario) => scenario.judged?.rubric !== undefined);

  it("twelve work scenarios each carry a grid, load, and adapt for the scripted engine", () => {
    expect(judged).toHaveLength(12);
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
    const config = liveConfigSchema.parse(base);
    expect(config.judge).toBeUndefined();
    expect(new LiveWorld(instance).judgeEngine()).toEqual({ instanceId: "local", model: "tested-model" });
  });

  it("reads a distinct judge engine and model, with a default instance id", () => {
    const config = liveConfigSchema.parse({ ...base, judge: { driver: "ollama", model: "judge-model" } });
    expect(config.judge).toMatchObject({ instanceId: "eval-judge", driver: "ollama", model: "judge-model" });
    expect(new LiveWorld(instance, [], config.judge).judgeEngine()).toEqual({
      instanceId: "eval-judge",
      model: "judge-model",
    });
  });

  it("the committed config ships without a judge override", () => {
    expect(loadLiveConfig().judge).toBeUndefined();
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
