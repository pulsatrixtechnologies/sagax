// The two ledgers one bounded team goal run keeps (#5656, D-20261128-017 point 5).
//
// Magentic-One orchestrates with two written artifacts instead of a transcript: a
// task ledger (the facts established so far, the current plan) and a progress
// ledger (is the team making ground or circling the same spot). Sagax's goal run
// had neither: the conversation was the ledger, and a lead that repeated itself
// died at the 13-turn wall.
//
// The lead writes the task ledger in its own control envelope (`plan`, `facts`),
// so no new tool and no form appears anywhere (#3463 rule: an orchestrator names
// its plan through the optional fields of its hand-over path). The harness writes
// the progress ledger once per round from what actually happened: an assignment
// repeated, a teammate answered, the plan changed. At two stalled rounds it asks
// for a NEW plan instead of ending the run; after its replans are spent it blocks,
// saying what repeated.
//
// The state lives on the run for the life of the run (server/index-types.ts
// GroupTurnOperation.goalRun.ledgers). What survives a fresh session is the
// durable per-conversation registry (#5655), not this.
//
// Everything here is pure: schema, bounds, one update applied, and the two
// renderings. No files, no engine, no store, so the loop reads as data.

import { COORDINATE_MESSAGE_MAX_CHARS } from "../../shared/turn-limits.ts";

/** Rounds in a row that repeat an assignment before the harness asks for a new
 * plan. Two, so the replan lands where the run used to stop dead. */
export const GROUP_GOAL_STALL_ROUNDS = 2;
/** New plans one run is allowed before the goal is reported blocked. */
export const GROUP_GOAL_MAX_REPLANS = 2;

/** Bounds of the block the lead re-reads every turn. Kept small on purpose: a
 * ledger bigger than the turns it saves is not a ledger. */
export const TASK_LEDGER_LIMITS = {
  facts: 12,
  fact: 200,
  plan: 8,
  step: 160,
} as const;

export interface TaskLedger {
  /** What is known, oldest first: the lead's own facts plus what each teammate
   * came back with, one line each. */
  facts: string[];
  /** The lead's current plan, in order. Replaced, not appended, when the lead
   * sends one: a plan that only grows is a to-do list, not a plan. */
  plan: string[];
}

export interface ProgressLedger {
  /** Rounds in a row that repeated an assignment or made no ground. */
  stallRounds: number;
  /** New plans this run has already been asked for. */
  replans: number;
  /** True while the last rounds circled the same assignment. */
  inLoop: boolean;
  /** Who last took an assignment, for the block's one progress line. */
  lastSpeaker?: string;
  /** Hash of the plan the lead last sent, so a real change of plan counts as ground. */
  lastPlanHash?: string;
}

export interface GroupGoalLedgers {
  task: TaskLedger;
  progress: ProgressLedger;
}

export function emptyTaskLedger(): TaskLedger {
  return { facts: [], plan: [] };
}

export function emptyProgressLedger(): ProgressLedger {
  return { stallRounds: 0, replans: 0, inLoop: false };
}

export function emptyGroupGoalLedgers(): GroupGoalLedgers {
  return { task: emptyTaskLedger(), progress: emptyProgressLedger() };
}

/** One line of prose: no control characters, no run of spaces, clipped. */
function clipLine(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/[\r\n\t]+/g, " ").replace(/ {2,}/g, " ").trim().slice(0, max) : "";
}

/** The numbering or bullet a model often puts inside a list item, so the
 * rendering's own numbering is not doubled. */
const LEADING_NUMBER = /^\s*(?:[-*•]|\d+[.)])\s+/;

/** Ledger lines a call asked for, read tolerantly: a list of strings, or one
 * string the model wrote line by line. Items that are not text are dropped
 * rather than failing the whole decision: an optional ledger field must never
 * cost the run its coordination (#5652 keeps that job to required fields). */
export function ledgerLines(value: unknown, max: number, maxItems: number): string[] {
  const given = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split("\n")
      : [];
  const lines: string[] = [];
  for (const item of given) {
    const line = clipLine(typeof item === "string" ? item.replace(LEADING_NUMBER, "") : item, max);
    if (!line || lines.includes(line)) continue;
    lines.push(line);
    if (lines.length >= maxItems) break;
  }
  return lines;
}

/** Merge the lead's facts and plan. Both lists de-duplicate; facts accumulate
 * and the newest ones are kept, a plan sent replaces the plan that stands and
 * a plan not sent leaves it alone. */
export function updateTaskLedger(
  previous: TaskLedger,
  patch: { facts?: readonly string[]; plan?: readonly string[] },
): TaskLedger {
  const facts: string[] = [];
  for (const given of [...(previous.facts ?? []), ...(patch.facts ?? [])]) {
    const fact = clipLine(given, TASK_LEDGER_LIMITS.fact);
    if (!fact || facts.includes(fact)) continue;
    facts.push(fact);
  }
  const plan = patch.plan
    ? patch.plan.map((step) => clipLine(step, TASK_LEDGER_LIMITS.step)).filter(Boolean)
    : (previous.plan ?? []);
  const uniquePlan = plan.filter((step, at) => plan.indexOf(step) === at);
  return {
    facts: facts.slice(-TASK_LEDGER_LIMITS.facts),
    plan: uniquePlan.slice(0, TASK_LEDGER_LIMITS.plan),
  };
}

/** Short stable hash of a plan, for "did the lead actually change course". */
export function planHash(plan: readonly string[]): string {
  const joined = plan.map((step) => clipLine(step, TASK_LEDGER_LIMITS.step)).filter(Boolean).join("\n");
  let hash = 2166136261;
  for (let i = 0; i < joined.length; i++) {
    hash ^= joined.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

/** What the harness observed when the lead named the next teammate. */
export interface ProgressRound {
  /** The lead handed out an assignment an earlier round already handed out. */
  repeated: boolean;
  /** The lead replaced its plan with a different one this round. */
  planChanged?: boolean;
  /** Who the lead named, kept for the progress line the next round reads. */
  speaker?: string;
}

export type ReplanVerdict = "continue" | "replan" | "blocked";

export interface ProgressRoundResult {
  progress: ProgressLedger;
  verdict: ReplanVerdict;
}

/** One round of the progress ledger, and what to do about it. A lead that
 * changed its plan is not stalling even if it reuses a name; a lead that
 * repeats an assignment without one is. Replan before the turn ceiling is
 * spent, block once the replans are spent. */
export function progressAfterRound(previous: ProgressLedger, round: ProgressRound): ProgressRoundResult {
  const speaker = typeof round.speaker === "string" ? clipLine(round.speaker, 100) : previous.lastSpeaker;
  if (round.planChanged) {
    return {
      progress: { ...previous, ...(speaker ? { lastSpeaker: speaker } : {}), stallRounds: 0, inLoop: false },
      verdict: "continue",
    };
  }
  if (!round.repeated) {
    return {
      progress: { ...previous, ...(speaker ? { lastSpeaker: speaker } : {}), stallRounds: 0, inLoop: false },
      verdict: "continue",
    };
  }
  const stallRounds = previous.stallRounds + 1;
  if (stallRounds < GROUP_GOAL_STALL_ROUNDS) {
    return { progress: { ...previous, ...(speaker ? { lastSpeaker: speaker } : {}), stallRounds, inLoop: true }, verdict: "continue" };
  }
  if (previous.replans < GROUP_GOAL_MAX_REPLANS) {
    return {
      progress: { ...previous, ...(speaker ? { lastSpeaker: speaker } : {}), stallRounds: 0, replans: previous.replans + 1, inLoop: true },
      verdict: "replan",
    };
  }
  return { progress: { ...previous, ...(speaker ? { lastSpeaker: speaker } : {}), stallRounds, inLoop: true }, verdict: "blocked" };
}

/** The block the lead reads on its next turn. Never more than the bounds
 * above, so the ledger stays cheaper than the turns it saves. */
export function formatLedgersForInstructions(ledgers: GroupGoalLedgers, opts?: { replan?: boolean }): string {
  const { task, progress } = ledgers;
  const lines = [
    task.plan.length ? "Your plan (rewrite it in the envelope when it changes):" : "Your plan: none written yet.",
    ...(task.plan.length ? task.plan.map((step, at) => `  ${at + 1}. ${step}`) : []),
    task.facts.length ? "Facts so far:" : "Facts so far: none.",
    ...task.facts.map((fact, at) => `  ${at + 1}. ${fact}`),
    `Progress: ${progress.inLoop ? "the last rounds circled" : "making ground"},`
      + ` stalls ${progress.stallRounds}/${GROUP_GOAL_STALL_ROUNDS},`
      + ` new plans used ${progress.replans}/${GROUP_GOAL_MAX_REPLANS}`
      + (progress.lastSpeaker ? `, last assigned ${progress.lastSpeaker}` : "") + ".",
  ];
  if (opts?.replan) {
    lines.push(
      "The harness stopped the repeated assignment: write a NEW plan, a different decomposition or a different order,"
      + " then assign its first concrete step. Repeating the last assignment stalls the goal again.",
    );
  }
  return lines.join("\n");
}

/** Optional structured brief fields of `coordinate_bots` (#5656). */
export interface CoordinateBriefFields {
  objective?: string;
  output_format?: string;
  sources?: string;
  boundaries?: string;
}

const BRIEF_FIELD_MAX = 1_000;
/** Below this much room the brief is left out entirely rather than eating the
 * request itself: the teammate needs the ask more than the framing. */
const BRIEF_MIN_ROOM = 240;
const BRIEF_LABELS: ReadonlyArray<["objective" | "output_format" | "sources" | "boundaries", string]> = [
  ["objective", "Objective"],
  ["output_format", "Output format"],
  ["sources", "Sources"],
  ["boundaries", "Boundaries"],
];

/** Fold the structured brief fields a caller set into the message the
 * teammate actually receives, so the delivery path stays one message.
 * Bounded by the same limit the route enforces: a long request keeps its
 * words, the brief is what shrinks or drops (#5656). */
export function foldCoordinateBrief(message: string, fields: CoordinateBriefFields): string {
  const body = typeof message === "string" ? message.trim() : "";
  if (!body) return "";
  const given = BRIEF_LABELS
    .map(([key, label]) => [label, clipLine(fields[key], BRIEF_FIELD_MAX)] as const)
    .filter(([, value]) => Boolean(value));
  if (!given.length) return body;
  const room = COORDINATE_MESSAGE_MAX_CHARS - body.length - 2 - (given.length - 1);
  if (room < BRIEF_MIN_ROOM) return body;
  const share = Math.max(1, Math.floor(room / given.length));
  const block = given.map(([label, value]) => `${label}: ${value.slice(0, share)}`).join("\n");
  return `${block}\n\n${body}`;
}
