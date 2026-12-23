import { z } from "zod";

import { canonicalJson } from "../../shared/canonical-json.ts";
import { ROUTINE_WATCH_LIMITS, ROUTINE_WATCH_OPS, type RoutineWatchPrecheck } from "../../shared/routine-watch.ts";
import type { RoutineRunProactive } from "./routine-run-types.ts";
import { watchToolRefusal } from "./routine-watch-tools.ts";
import { watchRepairHint } from "./watch-tool-resolution.ts";

/** A routine's optional pre-check: a deterministic test the scheduler runs
 * before a scheduled run starts any model turn. When it says there is
 * nothing to do, the run is recorded as `nothing_to_report`: no turn, no
 * message, no notification. Absent: every due run starts a turn as before.
 *
 * Two kinds:
 * - `condition` reads facts the scheduler already holds (its own run
 *   receipts): no command, no file, no network.
 * - `watch` (2026-10-26) reads something that may change: a file or folder
 *   of the bot's folder, the output of a command run where the bot works,
 *   or a read-only MCP tool with fixed arguments (server/routines/routine-watch.ts).
 *   It runs beside the scheduler pass, never inside it, under its own
 *   bounds (ROUTINE_WATCH_LIMITS), and wakes the turn only on a change or
 *   a condition. Writes and sends are refused (routine-watch-tools.ts). */

const MAX_MINUTES = 7 * 24 * 60;

const elapsedSinceReport = z.object({
  kind: z.literal("condition"),
  /** Wake only when at least `minMinutes` passed since the last run that
   * reported (completed), or when none ever did. */
  test: z.literal("elapsed_since_report"),
  minMinutes: z.number().int().min(1).max(MAX_MINUTES),
}).strict();

const everyNth = z.object({
  kind: z.literal("condition"),
  /** Wake on every `every`-th due occurrence: after `every - 1` quiet runs
   * since the last report, the next one starts a turn. */
  test: z.literal("every_nth"),
  every: z.number().int().min(2).max(1000),
}).strict();

const conditionSchema = z.discriminatedUnion("test", [elapsedSinceReport, everyNth]);

const L = ROUTINE_WATCH_LIMITS;
const jsonPath = z.string().trim().min(1).max(200);
const relativePath = z.string().trim().max(L.pathMaxChars).refine((path) => !path.includes("\0"), "Choose a valid path");

const watchSource = z.discriminatedUnion("type", [
  z.object({ type: z.literal("files"), path: relativePath, recursive: z.boolean().optional(), readBytes: z.number().int().min(1).max(L.maxOutputBytes).optional(), pattern: z.string().min(1).max(L.pathMaxChars).optional() }).strict(),
  z.object({ type: z.literal("command"), command: z.string().trim().min(1).max(L.commandMaxChars) }).strict(),
  z.object({
    type: z.literal("tool"),
    tool: z.string().trim().min(1).max(200),
    args: z.record(z.string(), z.unknown()).optional()
      .refine((args) => args === undefined || JSON.stringify(args).length <= L.argsMaxChars, "The tool's arguments are too long"),
  }).strict(),
]);

const watchCondition = z.discriminatedUnion("test", [
  z.object({
    test: z.literal("json_path"),
    path: jsonPath,
    op: z.enum(ROUTINE_WATCH_OPS),
    value: z.union([z.string().max(500), z.number().finite(), z.boolean()]).optional(),
  }).strict().refine((condition) => condition.op === "exists" || condition.value !== undefined, "Choose the value to compare with"),
  z.object({ test: z.literal("contains"), text: z.string().min(1).max(500), negate: z.boolean().optional() }).strict(),
  z.object({ test: z.literal("exit_code"), op: z.enum(["eq", "ne"]), value: z.number().int().min(0).max(255) }).strict(),
]);

const watchSchema = z.object({
  kind: z.literal("watch"),
  source: watchSource,
  wakeOn: z.enum(["change", "match"]).optional(),
  condition: watchCondition.optional(),
  track: z.object({
    items: jsonPath.optional(),
    key: z.string().trim().min(1).max(100).optional(),
    fields: z.array(z.string().trim().min(1).max(100)).min(1).max(20).optional(),
  }).strict().optional(),
  firstRun: z.enum(["baseline", "wake"]).optional(),
  whenAsleep: z.enum(["skip", "wake"]).optional(),
}).strict().superRefine((watch, context) => {
  if (watch.wakeOn === "match" && !watch.condition) {
    context.addIssue({ code: "custom", message: "Waking on every match needs a condition" });
  }
  if (watch.condition?.test === "exit_code" && watch.source.type !== "command") {
    context.addIssue({ code: "custom", message: "An exit code exists only for a command" });
  }
  if (watch.track && watch.source.type === "files" && !watch.source.readBytes) {
    context.addIssue({ code: "custom", message: "A file watch already compares file by file" });
  }
  if (watch.source.type === "files" && !watch.source.readBytes && watch.condition && watch.condition.test !== "json_path") {
    context.addIssue({ code: "custom", message: "A file watch tests exists, count or bytes" });
  }
  if (watch.source.type === "tool") {
    const refusal = watchToolRefusal(watch.source.tool, watch.source.args);
    if (refusal && !/^(?:mcp__)?(?:sagax[-_]environment|environment)[-_]+glob(?:_files)?$/.test(watch.source.tool)) {
      const builtin = /^(?:mcp__)?(?:sagax|agents|environment)[-_]/.test(watch.source.tool);
      context.addIssue({ code: "custom", message: builtin ? refusal + " Use files or command for the bot’s environment." : refusal });
    }
  }
});

/** 2026-11-05 (#2018): a check Sagax runs as code, by name, before a turn
 * (options.evaluateCode in routines.ts). No LLM call per tick: the turn
 * starts only when the check finds work. `daily_brief` (#3456) is the
 * bot's brief: the check reads and delivers it itself and never starts a
 * turn (server/proactive/brief-routine.ts). `end_of_day_review` and
 * `weekly_review` (#4250 S8) are the person's reviews: the check reads the
 * run log and the person's waiting items, posts the review and never starts a turn
 * (server/proactive/review-routines.ts). `flow_watch` (#4250, S5) is a
 * Pulsatrix Flow watch the person turned on: the check resolves the watch
 * and reads it through the routine watch engine (server/proactive/flow-watches.ts).
 * `heartbeat` (#4250, S5) runs the probes of the bot's HEARTBEAT.md
 * checklist (server/heartbeat/heartbeat.ts). */
export const ROUTINE_CODE_CHECKS = ["claude_artifact_comments", "daily_brief", "end_of_day_review", "weekly_review", "flow_watch", "heartbeat"] as const;
export const ROUTINE_CODE_CHECK_TIMEOUT_MS = 180_000;
const codeSchema = z.object({
  kind: z.literal("code"),
  check: z.enum(ROUTINE_CODE_CHECKS),
}).strict();

export const routinePrecheckSchema = z.union([conditionSchema, watchSchema, codeSchema]);

export type RoutineConditionPrecheck = z.infer<typeof conditionSchema>;
export type RoutineCodePrecheck = z.infer<typeof codeSchema>;
export type RoutinePrecheck = RoutineConditionPrecheck | RoutineWatchPrecheck | RoutineCodePrecheck;

/** What the scheduler knows when a run is due. */
export interface RoutinePrecheckFacts {
  now: number;
  /** finishedAt of the routine's latest completed run, if any. */
  lastReportAt?: number;
  /** nothing_to_report runs since that completed run (or since ever). */
  quietRunsSinceReport: number;
}

export type RoutinePrecheckVerdict =
  /** `note`: what a watch saw change, for the woken run (bounded, data).
   * `proactive` (#4250, S5): the wake identity of a code check that stands
   * for a proactive kind (a Flow watch, the checklist): the run carries it
   * as a proactive wake did (its topic, its watches, the reads its yes
   * covers), so its feedback, its exits and its attention stay the same.
   * `confined`: what it found was left by a confined turn, so the run is
   * confined (server/index-leaves/botmailConfined.ts). */
  | { wake: true; note?: string; proactive?: RoutineRunProactive; confined?: true }
  | { wake: false; reason: string };

/** Hard cap for one evaluation, so a pre-check never holds the scheduler. */
export const ROUTINE_PRECHECK_TIMEOUT_MS = 5_000;

export class RoutinePrecheckError extends Error {}

/** A scheduled watch could not start the server environment it reads. */
export class RoutineWatchWakeError extends Error {}

export type SettledPrecheck =
  | { ok: true; verdict: RoutinePrecheckVerdict }
  | { ok: false; error: string; wakeFailed?: true };

export function precheckFailure(error: unknown, watch = false): Extract<SettledPrecheck, { ok: false }> {
  if (error instanceof RoutineWatchWakeError) return { ok: false, error: error.message, wakeFailed: true };
  const detail = error instanceof Error ? error.message : String(error);
  return { ok: false, error: `Pre-check failed, the run did not start: ${detail}${watch ? " " + watchRepairHint : ""}` };
}

/** Validate a pre-check from a request; throws a readable error (a watch's
 * own reason when it has one, say a tool that writes). */
export function parseRoutinePrecheck(value: unknown): RoutinePrecheck {
  const parsed = routinePrecheckSchema.safeParse(value);
  if (parsed.success) return parsed.data as RoutinePrecheck;
  const custom = parsed.error.issues.flatMap((issue) => issue.code === "invalid_union"
    ? (issue as { errors?: Array<Array<PrecheckIssue>> }).errors?.flat() ?? []
    : [issue as PrecheckIssue]).find((issue) => issue.code === "custom");
  const customPath = custom?.path?.map(String) ?? [];
  const watch = isWatchRequest(value);
  if (custom && !(watch && customPath.length)) {
    throw new RoutinePrecheckError(`Choose a valid pre-check for this routine: ${custom.message}`);
  }
  if (watch) {
    const problem = custom ? `${fieldText(customPath)}: ${custom.message}` : watchFieldProblem(value);
    throw new RoutinePrecheckError(`Choose a valid watch: ${problem}. This is not a valid pre-check for this routine. ${WATCH_SHAPE}`);
  }
  throw new RoutinePrecheckError("Choose a valid pre-check for this routine");
}

type PrecheckIssue = { code: string; message: string; path?: PropertyKey[] };

const WATCH_SHAPE = "A source has {type: files|command|tool, ...}, a condition has {test, op, value?}.";

function isWatchRequest(value: unknown): boolean {
  return typeof value === "object" && value !== null && (value as { kind?: unknown }).kind === "watch";
}

/** #6254: the first field the watch schema refuses, so the caller can fix the call. */
function watchFieldProblem(value: unknown): string {
  const checked = watchSchema.safeParse(value);
  const issue = checked.success ? undefined : checked.error.issues[0];
  if (!issue) return "the watch is invalid";
  const path = issue.path.map(String);
  if (issue.code === "unrecognized_keys") {
    const keys = (issue as { keys?: string[] }).keys ?? [];
    const where = path.length ? ` in ${path.join(".")}` : "";
    return `${keys.join(", ")} is not a field of a watch${where}`;
  }
  if (path.length === 0) return "the watch is invalid";
  return fieldText(path);
}

function fieldText(path: string[]): string {
  return path.length === 1 ? `${path[0]} is invalid` : `${path[0]} is invalid (${path.join(".")})`;
}

/** #4250 (S5): the code checks the release before #4250 does not know.
 * That release drops a pre-check it cannot read and would then start a
 * model turn at each due time of these routines (every 15 minutes for some
 * watches), beside its own loop and timer. On disk they are written as a
 * file watch every release reads and that never wakes: it waits for a file
 * of the bot's folder that nothing creates. This release reads it back as
 * its code check. Kept for one release. */
const CHECKS_UNKNOWN_BEFORE = new Set<string>(["flow_watch", "heartbeat"]);
const STORED_CHECK_FOLDER = ".sagax-code-check";

/** The pre-check as written to disk (see CHECKS_UNKNOWN_BEFORE). */
export function storedRoutinePrecheck(precheck: RoutinePrecheck): RoutinePrecheck {
  if (precheck.kind !== "code" || !CHECKS_UNKNOWN_BEFORE.has(precheck.check)) return precheck;
  return {
    kind: "watch",
    source: { type: "files", path: `${STORED_CHECK_FOLDER}/${precheck.check}` },
    wakeOn: "match",
    condition: { test: "json_path", path: "exists", op: "eq", value: true },
  };
}

/** The code check a stored never-waking file watch stands for, if it is one. */
function storedCodeCheck(value: unknown): RoutineCodePrecheck | undefined {
  const row = value as { kind?: unknown; source?: { type?: unknown; path?: unknown } } | null;
  if (!row || row.kind !== "watch" || row.source?.type !== "files" || typeof row.source.path !== "string") return undefined;
  const prefix = `${STORED_CHECK_FOLDER}/`;
  if (!row.source.path.startsWith(prefix)) return undefined;
  const check = row.source.path.slice(prefix.length);
  if (!CHECKS_UNKNOWN_BEFORE.has(check)) return undefined;
  const stored = storedRoutinePrecheck({ kind: "code", check } as RoutineCodePrecheck);
  return canonicalJson(stored) === canonicalJson(value) ? { kind: "code", check } as RoutineCodePrecheck : undefined;
}

/** A stored pre-check, or undefined when it does not read (dropped, so a
 * damaged value never blocks a routine forever nor runs something unknown). */
export function loadRoutinePrecheck(value: unknown): RoutinePrecheck | undefined {
  const code = storedCodeCheck(value);
  if (code) return code;
  const parsed = routinePrecheckSchema.safeParse(value);
  return parsed.success ? parsed.data as RoutinePrecheck : undefined;
}

export function isCodePrecheck(precheck: RoutinePrecheck | undefined): precheck is RoutineCodePrecheck {
  return precheck?.kind === "code";
}

export function isWatchPrecheck(precheck: RoutinePrecheck | undefined): precheck is RoutineWatchPrecheck {
  return precheck?.kind === "watch";
}

/** Pure: decide a `condition` from the facts. Throws on a pre-check it
 * cannot read, a watch included (it needs the wired evaluator). */
export function evaluateRoutinePrecheck(precheck: RoutinePrecheck, facts: RoutinePrecheckFacts): RoutinePrecheckVerdict {
  const checked = conditionSchema.safeParse(precheck);
  if (!checked.success) throw new RoutinePrecheckError("The routine's pre-check is not valid");
  const check = checked.data;
  if (check.test === "elapsed_since_report") {
    if (facts.lastReportAt === undefined) return { wake: true };
    const elapsed = facts.now - facts.lastReportAt;
    if (elapsed >= check.minMinutes * 60_000) return { wake: true };
    return { wake: false, reason: `Less than ${check.minMinutes} min since the last report` };
  }
  if (facts.quietRunsSinceReport + 1 >= check.every) return { wake: true };
  return { wake: false, reason: `Quiet run ${facts.quietRunsSinceReport + 1} of ${check.every}` };
}

/** Run an evaluator (the pure one, or a wired one) under the hard timeout.
 * Errors and timeouts reject: the caller fails the run, never starts a turn. */
export async function runRoutinePrecheck(
  evaluate: () => Promise<RoutinePrecheckVerdict> | RoutinePrecheckVerdict,
  timeoutMs = ROUTINE_PRECHECK_TIMEOUT_MS,
): Promise<RoutinePrecheckVerdict> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new RoutinePrecheckError(`The pre-check did not answer within ${Math.round(timeoutMs / 1000)} s`)), timeoutMs);
  });
  try {
    const verdict = await Promise.race([Promise.resolve().then(evaluate), timeout]);
    if (!verdict || typeof verdict !== "object" || typeof verdict.wake !== "boolean") {
      throw new RoutinePrecheckError("The pre-check gave no answer");
    }
    if (verdict.wake) {
      const note = typeof verdict.note === "string" ? verdict.note.slice(0, ROUTINE_WATCH_LIMITS.maxNoteChars) : "";
      const proactive = { ...(verdict.proactive ? { proactive: structuredClone(verdict.proactive) } : {}), ...(verdict.confined ? { confined: true as const } : {}) };
      return note ? { wake: true, note, ...proactive } : { wake: true, ...proactive };
    }
    return { wake: false, reason: String(verdict.reason ?? "Nothing to report").slice(0, 200) };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
