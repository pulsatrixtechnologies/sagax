import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Step } from "../types.ts";
import type { WorldContext } from "../runners/base-world.ts";
import type { WorldSnapshot } from "../scorers/snapshot.ts";
import { LiveWorld } from "./live-world.ts";
import { loadJudgePrompt, parseJudgeVerdict, renderJudgePrompt } from "./judge/judge.ts";
import {
  LIVE_BASELINES_DIR,
  aggregatePasses,
  buildLiveReport,
  evaluateLiveChecks,
  loadLiveConfig,
  loadLiveScenarios,
  parsePassesArg,
  renderPassesMarkdown,
  scenarioScore,
  toScenario,
  writeLiveReport,
} from "./live-suite.ts";
import {
  liveInstanceSchema,
  liveJudgeSchema,
  type LiveCheckResult,
  type LiveConfig,
  type LiveInstance,
  type LiveJudgeConfig,
  type LiveJudgeDetail,
  type LiveScenario,
  type LiveScenarioOutcome,
} from "./types.ts";
/** Tier 3, the opt-in runner. Everything that could touch a real model sits
 * behind the SAGAX_EVAL_LIVE=1 gate: with the gate closed the entrypoint
 * prints one skip line and exits 0, so CI and local runs stay offline by
 * default no matter how the eval task is invoked. */

const DEFAULT_OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "reports", "runs");
const BASELINE_PATH = join(LIVE_BASELINES_DIR, "live-suite.json");

export function loadLiveInstance(env: Record<string, string | undefined>): LiveInstance {
  const inline = env.SAGAX_EVAL_LIVE_INSTANCE;
  if (inline !== undefined && inline.trim() !== "") {
    return liveInstanceSchema.parse(JSON.parse(inline));
  }
  const path = env.SAGAX_EVAL_LIVE_CONFIG;
  if (path !== undefined && path.trim() !== "") {
    return liveInstanceSchema.parse(JSON.parse(readFileSync(path, "utf8")));
  }
  throw new Error(
    "live tier is gated on (SAGAX_EVAL_LIVE=1) but no engine instance is configured; set SAGAX_EVAL_LIVE_INSTANCE (inline JSON) or SAGAX_EVAL_LIVE_CONFIG (path to instance JSON)",
  );
}

/** The judge's own engine, taken the way the tested instance is: a variable
 * or an uncommitted file, never the committed thresholds. Absent, the judge
 * runs on the tested instance. */
export function loadLiveJudge(env: Record<string, string | undefined>): LiveJudgeConfig | undefined {
  const inline = env.SAGAX_EVAL_LIVE_JUDGE_INSTANCE;
  const path = env.SAGAX_EVAL_LIVE_JUDGE_CONFIG;
  const hasInline = inline !== undefined && inline.trim() !== "";
  if (!hasInline && (path === undefined || path.trim() === "")) return undefined;
  try {
    return liveJudgeSchema.parse(JSON.parse(hasInline ? inline : readFileSync(path!, "utf8")));
  } catch {
    // A parse error can quote its input, and this input can hold a
    // credential: say what to check, never what was read.
    throw new Error(
      "the judge instance is not valid JSON with a driver and a model; check " +
        (hasInline ? "SAGAX_EVAL_LIVE_JUDGE_INSTANCE" : "the file SAGAX_EVAL_LIVE_JUDGE_CONFIG names"),
    );
  }
}

function passEnvNames(env: Record<string, string | undefined>): string[] {
  return (env.SAGAX_EVAL_LIVE_PASS_ENV ?? "")
    .split(/[:,]/)
    .map((name) => name.trim())
    .filter(Boolean);
}

/** A bot message the eval may read: the reply the bot actually wrote.
 * Every settled turn also leaves the product's per-turn digest (kind
 * "digest"), a transcript line cut to its first sentence, so reading one
 * in place of the reply grades a truncated answer or a half JSON verdict. */
function isBotReply(message: { role?: string; text?: string; kind?: string }): boolean {
  return message.role === "bot" && message.kind !== "digest" && (message.text ?? "").trim() !== "";
}

/** Last readable bot reply in one thread's messages, newest first. */
export function lastBotTextIn(messages: Array<{ role?: string; text?: string; kind?: string }> | undefined): string | undefined {
  return [...(messages ?? [])].reverse().find(isBotReply)?.text;
}

export function lastBotText(snapshot: WorldSnapshot): string | undefined {
  for (const threadId of Object.values(snapshot.activeThreads).reverse()) {
    const reply = lastBotTextIn(snapshot.threads[threadId]);
    if (reply !== undefined) return reply;
  }
  for (const node of [...snapshot.handoffs].reverse()) {
    const reply = lastBotTextIn(snapshot.threads[node.threadId]);
    if (reply !== undefined) return reply;
  }
  return undefined;
}

function judgeModels(world: LiveWorld, instance: LiveInstance): { responderModel: string; responderEngine: string; judgeModel: string; judgeEngine: string } {
  const engine = world.judgeEngine();
  return {
    responderModel: instance.model,
    responderEngine: instance.instanceId,
    judgeModel: engine.model,
    judgeEngine: engine.instanceId,
  };
}

function scenarioTokens(world: LiveWorld, live: LiveScenario, sinceMs: number): number {
  return live.bots.reduce((total, bot) => total + world.usageForKey(bot.key, sinceMs).outputTokens, 0);
}

/** The conversation the judge grades against: the scenario bot's thread,
 * oldest first, capped so a long exchange cannot blow up the judge prompt.
 * Templates without {{transcript}} never see it. */
export function scenarioTranscript(snapshot: WorldSnapshot, botKeys: string[]): string | undefined {
  const lines: string[] = [];
  for (const key of botKeys) {
    const threadId = snapshot.activeThreads[key];
    if (threadId === undefined) continue;
    for (const message of (snapshot.threads[threadId] ?? []).slice(-40)) {
      if (message.kind === "digest") continue;
      const text = (message.text ?? "").trim();
      if (text === "") continue;
      lines.push(message.role + ": " + (text.length > 800 ? text.slice(0, 800) + "..." : text));
    }
  }
  return lines.length === 0 ? undefined : lines.join("\n");
}

/** Grades one scenario's last reply. A judge turn that never finishes (a
 * timed-out wait) is not a harness failure: it is caught like an
 * unparseable verdict and retried, and a judge that never returned a
 * verdict leaves the detail ungraded, so the scenario drops out of the
 * suite score instead of counting 0. */
export async function runJudge(
  world: LiveWorld,
  ctx: WorldContext,
  live: LiveScenario,
  config: LiveConfig,
  instance: LiveInstance,
  scenarioSnapshot: WorldSnapshot,
  scenarioStartedAt: number,
  promptVersion: string,
): Promise<{ check: LiveCheckResult; detail: LiveJudgeDetail }> {
  const prompt = loadJudgePrompt(promptVersion);
  const models = judgeModels(world, instance);
  const detail: LiveJudgeDetail = {
    promptVersion,
    score: 0,
    pass: false,
    reasons: [],
    graded: false,
    ...models,
    responderOutputTokens: scenarioTokens(world, live, scenarioStartedAt),
    judgeOutputTokens: 0,
    durationMs: 0,
  };
  const check = (pass: boolean, why: string): LiveCheckResult => ({
    kind: "judge:" + promptVersion,
    pass,
    detail: "judge score " + detail.score + (why.length === 0 ? "" : " — " + why),
  });
  const sendStep = [...live.steps]
    .reverse()
    .find((step): step is Extract<Step, { kind: "send" }> => step.kind === "send");
  const task = sendStep?.text ?? live.behavior;
  const reply = lastBotText(scenarioSnapshot);
  if (reply === undefined) {
    detail.reasons = ["scenario produced no bot reply to judge"];
    return { check: { kind: "judge:" + promptVersion, pass: false, detail: "scenario produced no bot reply to judge" }, detail };
  }
  await world.createBot("judge", "Judge", world.judgeEngine());
  const attempts = config.maxJudgeRetries + 1;
  const startedAt = Date.now();
  let lastError = "";
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await world.runStep(
        {
          kind: "send",
          bot: "judge",
          text: renderJudgePrompt(
            prompt.text,
            task,
            reply,
            live.judged?.rubric,
            scenarioTranscript(scenarioSnapshot, live.bots.map((bot) => bot.key)),
          ),
        },
        ctx,
      );
      // State-based wait: wait for THIS send's turn to appear in the judge's
      // thread-derived evidence and for the judge bot to be idle again, so a
      // retry send cannot land inside the busy tail and be dropped.
      await world.runStep({ kind: "waitForTurns", bot: "judge", count: attempt, timeoutMs: config.judgeTimeoutMs }, ctx);
      await world.runStep({ kind: "waitForBusy", bot: "judge", busy: false, timeoutMs: config.judgeTimeoutMs }, ctx);
      const snapshot = await world.snapshot(ctx);
      const judgeThreadId = snapshot.activeThreads["judge"];
      const judgeReply = lastBotTextIn(snapshot.threads[judgeThreadId]) ?? "";
      const verdict = parseJudgeVerdict(judgeReply);
      detail.score = verdict.score;
      detail.pass = verdict.pass;
      detail.reasons = verdict.reasons;
      detail.graded = true;
      detail.responderOutputTokens = scenarioTokens(world, live, scenarioStartedAt);
      detail.judgeOutputTokens = world.usageForKey("judge", scenarioStartedAt).outputTokens;
      detail.durationMs = Date.now() - startedAt;
      return { check: check(verdict.pass, verdict.reasons.join("; ")), detail };
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
  }
  detail.reasons = ["judge produced no verdict after " + attempts + " attempt(s): " + lastError];
  detail.judgeOutputTokens = world.usageForKey("judge", scenarioStartedAt).outputTokens;
  detail.durationMs = Date.now() - startedAt;
  return {
    check: { kind: "judge:" + promptVersion, pass: false, detail: "judge verdict unparseable after " + attempts + " attempt(s): " + lastError },
    detail,
  };
}

/** One full pass of the selected scenarios, each on its own world. */
async function runSuitePass(
  selected: LiveScenario[],
  config: LiveConfig,
  instance: LiveInstance,
  judge: LiveJudgeConfig | undefined,
  passEnv: string[],
): Promise<LiveScenarioOutcome[]> {
  const outcomes: LiveScenarioOutcome[] = [];
  for (const live of selected) {    console.log("running live " + live.id + "...");
    const world = new LiveWorld(instance, passEnv, judge);
    const ctx: WorldContext = { sends: [], observations: {} };
    let checks: LiveCheckResult[] = [];
    let judgeDetail: LiveJudgeDetail | undefined;
    let error: string | undefined;
    try {
      const scenario = toScenario(live, config);
      const scenarioStartedAt = Date.now();
      await world.boot(scenario, live.teams ?? []);
      for (const step of scenario.steps) {
        await world.runStep(step, ctx);
      }
      const snapshot = await world.snapshot(ctx);
      checks = evaluateLiveChecks(live, snapshot);
      if (live.judged !== undefined) {
        const judged = await runJudge(world, ctx, live, config, instance, snapshot, scenarioStartedAt, live.judged.prompt);
        checks.push(judged.check);
        judgeDetail = judged.detail;
      }
    } catch (failure) {
      error = failure instanceof Error ? failure.message : String(failure);
    } finally {
      await world.close().catch(() => undefined);
    }
    const outcome: LiveScenarioOutcome = {
      id: live.id,
      title: live.title,
      behavior: live.behavior,
      checks,
      score: error === undefined ? scenarioScore(checks) : 0,
      ...(error === undefined ? {} : { error }),
      ...(judgeDetail === undefined ? {} : { judge: judgeDetail }),
    };
    outcomes.push(outcome);
    console.log(
      "  " + (outcome.error === undefined && checks.every((check) => check.pass) ? "PASS" : "FAIL") + " score " + outcome.score,
    );
    if (error !== undefined) console.log("    run error: " + error);
    for (const check of checks) {
      if (!check.pass) console.log("    check failed: " + check.kind + " — " + check.detail.replaceAll("\n", " "));
    }
  }
  return outcomes;
}

export async function runLiveMain(args: string[]): Promise<number> {
  if (process.env.SAGAX_EVAL_LIVE !== "1") {
    console.log(
      "live tier skipped: offline by default; set OMB_EVAL_LIVE=1 plus OMB_EVAL_LIVE_INSTANCE (or OMB_EVAL_LIVE_CONFIG) to run real-model smoke evals",
    );
    return 0;
  }
  const wanted = new Set<string>();
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === "--scenario") wanted.add(args[index + 1] ?? "");
    if (args[index] === "--out") index += 1;
  }
  const outIndex = args.indexOf("--out");
  const outDir = outIndex === -1 ? DEFAULT_OUT : (args[outIndex + 1] ?? DEFAULT_OUT);
  const updateBaseline = args.includes("--update-baseline");

  let instance: LiveInstance;
  let judge: LiveJudgeConfig | undefined;
  let passes: number;
  try {
    instance = loadLiveInstance(process.env);
    judge = loadLiveJudge(process.env);
    passes = parsePassesArg(args);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
  const config = loadLiveConfig();
  const all = loadLiveScenarios();
  const unknown = [...wanted].filter((id) => !all.some((scenario) => scenario.id === id));
  if (unknown.length > 0) {
    console.error("unknown live scenarios: " + unknown.join(", "));
    return 2;
  }
  const selected = wanted.size === 0 ? all : all.filter((scenario) => wanted.has(scenario.id));
  if (selected.length === 0) {
    console.error("no live scenarios found under evals/live/scenarios");
    return 2;
  }

  const baselineScore = existsSync(BASELINE_PATH)
    ? (JSON.parse(readFileSync(BASELINE_PATH, "utf8")) as { score: number }).score
    : undefined;
  const passEnv = passEnvNames(process.env);
  const passOutcomes: LiveScenarioOutcome[][] = [];
  let allPassesOk = true;
  for (let passIndex = 0; passIndex < passes; passIndex += 1) {
    if (passes > 1) console.log("pass " + (passIndex + 1) + "/" + passes);
    const outcomes = await runSuitePass(selected, config, instance, judge, passEnv);
    passOutcomes.push(outcomes);
    const report = buildLiveReport({ config, instance, judge, outcomes, baselineScore, baselineUpdated: false });
    const { score, thresholds } = report;
    const stamp = new Date().toISOString().replaceAll(/[:.]/g, "-");
    const written = writeLiveReport(outDir, report, "live-" + stamp);
    console.log("report: " + written.markdown);
    console.log(
      "live suite score " +
        score +
        " (bar >= " +
        config.minScore +
        (thresholds.drift === undefined ? "" : ", drift " + thresholds.drift + " <= " + config.maxDrift) +
        "; causes " + report.totals.causes.scored + " scored, " + report.totals.causes.harnessFailed +
        " harness-failed, " + report.totals.causes.ungraded + " ungraded)",
    );
    const scenariosPass = outcomes.every(
      (outcome) => outcome.error === undefined && outcome.checks.every((check) => check.pass),
    );
    allPassesOk = allPassesOk && scenariosPass && thresholds.pass;
  }

  const aggregate = aggregatePasses(passOutcomes);
  if (passes > 1) {
    mkdirSync(outDir, { recursive: true });
    const stamp = new Date().toISOString().replaceAll(/[:.]/g, "-");
    writeFileSync(join(outDir, "live-" + stamp + "-passes.json"), JSON.stringify(aggregate, null, 2) + "\n");
    const summaryPath = join(outDir, "live-" + stamp + "-passes.md");
    writeFileSync(summaryPath, renderPassesMarkdown(aggregate) + "\n");
    console.log("pass summary: " + summaryPath);
    for (const scenario of aggregate.scenarios) {
      console.log(
        "  " + scenario.id + ": mean " + scenario.mean.toFixed(3) + ", min " + scenario.min +
          ", max " + scenario.max + " (" + (scenario.stable ? "stable" : "change") + ")",
      );
    }
  }
  if (updateBaseline) {
    const score = passes === 1
      ? aggregate.passScores[0] ?? 0
      : Math.round((aggregate.passScores.reduce((total, value) => total + value, 0) / passes) * 1000) / 1000;
    mkdirSync(LIVE_BASELINES_DIR, { recursive: true });
    writeFileSync(BASELINE_PATH, JSON.stringify({ score, generatedAt: new Date().toISOString() }, null, 2) + "\n");
    console.log("live baseline updated: " + BASELINE_PATH);
  }
  return allPassesOk ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runLiveMain(process.argv.slice(2));
}
