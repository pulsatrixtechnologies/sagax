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
// Every line a model wrote (the lead's plan and facts, a teammate's reply)
// enters the ledger through quoteInNote, as the runtime envelope quotes
// (server/runtime/envelope.ts): one line, secrets masked, no bracket that
// could open a note of its own. A teammate's reply is kept apart from the
// lead's facts: it is that teammate's own account, not verification, and it
// never counts toward completion by itself (review of #5708).
//
// Everything here is pure: schema, bounds, one update applied, and the two
// renderings. No files, no engine, no store, so the loop reads as data.

import { COORDINATE_MESSAGE_MAX_CHARS } from "../../shared/turn-limits.ts";
import { quoteInNote } from "../peers/peer-provenance.ts";

/** Rounds in a row that repeat an assignment before the harness asks for a new
 * plan. Two, so the replan lands where the run used to stop dead. */
export const GROUP_GOAL_STALL_ROUNDS = 2;
/** New plans one run is allowed before the goal is reported blocked. */
export const GROUP_GOAL_MAX_REPLANS = 2;
/** A changed plan excuses handing one assignment out up to this many times.
 * Past it the repeat is a stall whatever the plan says: before #5656 the
 * third hand-out of one assignment blocked the goal outright. */
export const GROUP_GOAL_PLAN_EXCUSED_HANDOUTS = 2;

/** Bounds of the block the lead re-reads every turn. Kept small on purpose: a
 * ledger bigger than the turns it saves is not a ledger. */
export const TASK_LEDGER_LIMITS = {
  facts: 12,
  fact: 200,
  plan: 8,
  step: 160,
  /** A 13-turn run has at most six teammate turns: all of them fit. */
  reports: 6,
  report: 200,
  name: 100,
} as const;

/** One teammate's reply, as the lead reads it on its next round. */
export interface TeammateReport {
  from: string;
  said: string;
}

export interface TaskLedger {
  /** What the lead established, oldest first, one line each. */
  facts: string[];
  /** The lead's current plan, in order. Replaced, not appended, when the lead
   * sends one: a plan that only grows is a to-do list, not a plan. */
  plan: string[];
  /** What each teammate came back with, oldest first: their own account,
   * never a fact until the lead checked it. */
  reports?: TeammateReport[];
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
  return { facts: [], plan: [], reports: [] };
}

export function emptyProgressLedger(): ProgressLedger {
  return { stallRounds: 0, replans: 0, inLoop: false };
}

export function emptyGroupGoalLedgers(): GroupGoalLedgers {
  return { task: emptyTaskLedger(), progress: emptyProgressLedger() };
}

/** One line of prose quoted the way a note quotes (quoteInNote): no line
 * break or run of spaces, secrets masked before the clip, brackets turned
 * into parentheses, at most `max` characters. */
function clipLine(value: unknown, max: number): string {
  return typeof value === "string" ? quoteInNote(value, max) : "";
}

/** One line of plain text, clipped: for the brief fields, which stay the
 * caller's own words because they are the direction the teammate works from
 * (the brief is plain text in the envelope too). */
function plainLine(value: unknown, max: number): string {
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

/** Merge the lead's facts and plan, and the teammates' reports. Every list
 * de-duplicates; facts and reports accumulate and the newest ones are kept,
 * a plan sent replaces the plan that stands and a plan not sent leaves it
 * alone. */
export function updateTaskLedger(
  previous: TaskLedger,
  patch: { facts?: readonly string[]; plan?: readonly string[]; reports?: readonly TeammateReport[] },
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
  const reports: TeammateReport[] = [];
  for (const given of [...(previous.reports ?? []), ...(patch.reports ?? [])]) {
    const from = clipLine(given?.from, TASK_LEDGER_LIMITS.name);
    const said = clipLine(given?.said, TASK_LEDGER_LIMITS.report);
    if (!from || !said || reports.some((report) => report.from === from && report.said === said)) continue;
    reports.push({ from, said });
  }
  return {
    facts: facts.slice(-TASK_LEDGER_LIMITS.facts),
    plan: uniquePlan.slice(0, TASK_LEDGER_LIMITS.plan),
    reports: reports.slice(-TASK_LEDGER_LIMITS.reports),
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
  /** How many times this exact assignment has been handed out, this round
   * included. Past GROUP_GOAL_PLAN_EXCUSED_HANDOUTS a new plan no longer
   * excuses it. */
  handedOut?: number;
  /** The assignment is the one the harness dropped to ask for a new plan, and
   * no other assignment has run since. Handed out again, it is a full stall at
   * once, plan or no plan: the lead was told to assign something different
   * (review of #5708). */
  dropped?: boolean;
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
 * changed its plan is not stalling even if it hands one assignment out a
 * second time; a lead that repeats an assignment without one, hands it out a
 * third time, or hands out again the assignment the harness dropped, is.
 * Replan before the turn ceiling is spent, block once the replans are spent:
 * a team stuck on one assignment ends blocked with its reason well before
 * the 13-turn wall, never paused at it. */
export function progressAfterRound(previous: ProgressLedger, round: ProgressRound): ProgressRoundResult {
  const speaker = typeof round.speaker === "string" ? clipLine(round.speaker, TASK_LEDGER_LIMITS.name) : previous.lastSpeaker;
  const named = speaker ? { lastSpeaker: speaker } : {};
  const excused = Boolean(round.planChanged) && (round.handedOut ?? 0) <= GROUP_GOAL_PLAN_EXCUSED_HANDOUTS;
  if (!round.dropped && (!round.repeated || excused)) {
    return { progress: { ...previous, ...named, stallRounds: 0, inLoop: false }, verdict: "continue" };
  }
  const stallRounds = round.dropped
    ? Math.max(previous.stallRounds + 1, GROUP_GOAL_STALL_ROUNDS)
    : previous.stallRounds + 1;
  if (stallRounds < GROUP_GOAL_STALL_ROUNDS) {
    return { progress: { ...previous, ...named, stallRounds, inLoop: true }, verdict: "continue" };
  }
  if (previous.replans < GROUP_GOAL_MAX_REPLANS) {
    return {
      progress: { ...previous, ...named, stallRounds: 0, replans: previous.replans + 1, inLoop: true },
      verdict: "replan",
    };
  }
  return { progress: { ...previous, ...named, stallRounds, inLoop: true }, verdict: "blocked" };
}

/** The block the lead reads on its next turn. Never more than the bounds
 * above, so the ledger stays cheaper than the turns it saves. */
export function formatLedgersForInstructions(ledgers: GroupGoalLedgers, opts?: { replan?: boolean }): string {
  const { task, progress } = ledgers;
  // Quoted again here, where the lines enter the lead's instructions, so a
  // ledger built by hand cannot skip the gate updateTaskLedger applies.
  const plan = (task.plan ?? []).map((step) => clipLine(step, TASK_LEDGER_LIMITS.step)).filter(Boolean);
  const facts = (task.facts ?? []).map((fact) => clipLine(fact, TASK_LEDGER_LIMITS.fact)).filter(Boolean);
  const reports = (task.reports ?? [])
    .map((report) => ({ from: clipLine(report?.from, TASK_LEDGER_LIMITS.name), said: clipLine(report?.said, TASK_LEDGER_LIMITS.report) }))
    .filter((report) => report.from && report.said);
  const lastSpeaker = clipLine(progress.lastSpeaker, TASK_LEDGER_LIMITS.name);
  const lines = [
    plan.length ? "Your plan (rewrite it in the envelope when it changes):" : "Your plan: none written yet.",
    ...plan.map((step, at) => `  ${at + 1}. ${step}`),
    facts.length ? "Facts you established:" : "Facts you established: none yet.",
    ...facts.map((fact, at) => `  ${at + 1}. ${fact}`),
    ...(reports.length
      ? [
          "Teammate reports (each one that teammate's own account, not verification: a report alone never completes the goal):",
          ...reports.map((report, at) => `  ${at + 1}. ${report.from} said: "${report.said}"`),
        ]
      : []),
    `Progress: ${progress.inLoop ? "the last rounds circled" : "making ground"},`
      + ` stalls ${progress.stallRounds}/${GROUP_GOAL_STALL_ROUNDS},`
      + ` new plans used ${progress.replans}/${GROUP_GOAL_MAX_REPLANS}`
      + (lastSpeaker ? `, last assigned ${lastSpeaker}` : "") + ".",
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
    .map(([key, label]) => [label, plainLine(fields[key], BRIEF_FIELD_MAX)] as const)
    .filter(([, value]) => Boolean(value));
  if (!given.length) return body;
  // What the block costs besides the values: each "Label: ", the line breaks
  // between fields and the blank line above the request. Left out, four full
  // fields took a valid 15,755-character request to 16,047 and the route
  // refused the call (review of #5708).
  const labels = given.reduce((sum, [label]) => sum + label.length + 2, 0);
  const room = COORDINATE_MESSAGE_MAX_CHARS - body.length - 2 - (given.length - 1) - labels;
  if (room < BRIEF_MIN_ROOM) return body;
  const share = Math.max(1, Math.floor(room / given.length));
  const block = given.map(([label, value]) => `${label}: ${value.slice(0, share)}`).join("\n");
  return `${block}\n\n${body}`;
}
