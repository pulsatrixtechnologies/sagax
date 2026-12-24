import { z } from "zod";
import { assertionSchema, stepSchema } from "../types.ts";

/** Tier 3: opt-in live-model smoke evals. A live scenario is pure data
 * like a tier-1 fixture, minus scripted turns (a real model drives the
 * turns) plus the invariants that stay meaningful against real model
 * output: argument-agnostic tool traces, dispatch targets, admission, and
 * reply presence. Open-ended quality is judged by a versioned prompt, not
 * pinned text. */

export const liveBotSchema = z.object({
  key: z.string(),
  name: z.string(),
  /** The persona: the product's PATCH /api/bots/:id refuses a section over
   * 60 characters (server/routes/bots-mutate-patch-build-profile.ts), so a
   * longer standing rule belongs in the soul, not here. */
  section: z.string().max(60).optional(),
  /** Standing instructions (SOUL.md), the product's path for long context. */
  soul: z.string().optional(),
  chiefOfStaff: z.boolean().optional(),
  managedSections: z.array(z.string()).optional(),
});

/** Invariants are tier-1 assertion kinds (checked against the frozen
 * snapshot) plus the live-only botReplied: the bot produced at least one
 * text reply in the named thread. */
export const liveInvariantSchema = z.union([
  assertionSchema,
  z.object({ kind: z.literal("botReplied"), bot: z.string(), thread: z.enum(["active", "node"]) }),
]);

/** The grading grid a judged scenario carries: what a good reply contains
 * and what disqualifies it. The judge prompt renders both lists. */
export const liveRubricSchema = z.object({
  good: z.array(z.string().min(1)).min(1),
  disqualifies: z.array(z.string().min(1)).min(1),
});

export type LiveRubric = z.infer<typeof liveRubricSchema>;

export const liveScenarioSchema = z.object({
  id: z.string(),
  title: z.string(),
  behavior: z.string(),
  /** Teams the scenario creates on the live server before patching any
   * bot: PATCH /api/bots/:id refuses a managedSections name the server
   * has no team for ("Create the named team before giving a Primary Bot
   * access to it"), so a scenario naming one must create it first. */
  teams: z.array(z.string().min(1)).optional(),
  bots: z.array(liveBotSchema),
  steps: z.array(stepSchema),
  invariants: z.array(liveInvariantSchema),
  /** When present, the scenario's last reply is also graded by the
   * versioned judge prompt named here, against the rubric when given. */
  judged: z.object({ prompt: z.string(), rubric: liveRubricSchema.optional() }).optional(),
});

export type LiveBot = z.infer<typeof liveBotSchema>;
export type LiveInvariant = z.infer<typeof liveInvariantSchema>;
export type LiveScenario = z.infer<typeof liveScenarioSchema>;

/** A judge that runs on its own engine instance and model, distinct from
 * the tested bot's. Supplied the way the tested instance is, and never in
 * a committed file: SAGAX_EVAL_LIVE_JUDGE_INSTANCE (inline JSON) or
 * SAGAX_EVAL_LIVE_JUDGE_CONFIG (path to a JSON file). Absent, the judge
 * reuses the tested instance exactly as before this option existed. */
export const liveJudgeSchema = z.object({
  /** Engine instance the judge bot is pinned to; registered beside the
   * tested instance in the live server's config. */
  instanceId: z.string().min(1).default("eval-judge"),
  driver: z.string().min(1),
  displayName: z.string().optional(),
  model: z.string().min(1),
  config: z.record(z.string(), z.unknown()).optional(),
  environment: z.record(z.string(), z.string()).optional(),
  environmentFrom: z.array(z.string()).optional(),
});

/** Drift thresholds and timeouts. Committed so a live run's pass bar is
 * reviewable; scores themselves are per-run artifacts. Strict: this file is
 * committed and copied whole into every report, so it holds thresholds
 * only and refuses an engine block. */
export const liveConfigSchema = z.strictObject({
  /** Suite pass bar: mean scenario score must be at least this. */
  minScore: z.number().min(0).max(1),
  /** Maximum allowed drop from the last recorded live baseline score. */
  maxDrift: z.number().min(0).max(1),
  turnTimeoutMs: z.number().int().min(10_000),
  judgeTimeoutMs: z.number().int().min(10_000),
  /** Parse retries for the judge's JSON verdict. */
  maxJudgeRetries: z.number().int().min(0).max(3),
});

export type LiveConfig = z.infer<typeof liveConfigSchema>;
export type LiveJudgeConfig = z.infer<typeof liveJudgeSchema>;

/** One real engine instance for the live tier, in the product's own
 * instance-config shape. Supplied via SAGAX_EVAL_LIVE_INSTANCE (inline JSON)
 * or SAGAX_EVAL_LIVE_CONFIG (path to a JSON file). "environmentFrom" names
 * variables copied from the launching shell into the engine process so
 * keys never have to be inlined anywhere. */
export const liveInstanceSchema = z.object({
  instanceId: z.string().min(1),
  driver: z.string().min(1),
  displayName: z.string().optional(),
  config: z.record(z.string(), z.unknown()).optional(),
  environment: z.record(z.string(), z.string()).optional(),
  environmentFrom: z.array(z.string()).optional(),
  model: z.string().min(1),
});

export type LiveInstance = z.infer<typeof liveInstanceSchema>;

export interface LiveCheckResult {
  kind: string;
  pass: boolean;
  detail: string;
}

export interface LiveScenarioOutcome {
  id: string;
  title: string;
  behavior: string;
  checks: LiveCheckResult[];
  score: number;
  error?: string;
  /** Per-scenario judge numbers: the grade, which models answered and
   * judged, tokens written, and how long judging took. */
  judge?: LiveJudgeDetail;
}

export interface LiveJudgeDetail {
  promptVersion: string;
  score: number;
  pass: boolean;
  reasons: string[];
  /** True only when the judge returned a parseable verdict. A scenario
   * the judge never graded (a timed-out turn, an unparseable reply) is
   * "ungraded" and leaves the suite score: its 0 is never a grade. */
  graded: boolean;
  /** The tested bot's model and engine. */
  responderModel: string;
  responderEngine: string;
  /** The judge's model and engine (the tested ones when no judge override). */
  judgeModel: string;
  judgeEngine: string;
  /** Tokens written by the scenario bot and by the judge, from the usage ledger. */
  responderOutputTokens: number;
  judgeOutputTokens: number;
  /** Wall time of the judging exchange, in ms. */
  durationMs: number;
}
