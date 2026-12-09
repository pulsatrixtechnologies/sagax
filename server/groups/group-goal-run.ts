import type { GroupDefaultResponder } from "../store.ts";
import {
  formatLedgersForInstructions,
  ledgerLines,
  TASK_LEDGER_LIMITS,
  type GroupGoalLedgers,
} from "./group-goal-ledgers.ts";


// Odd by design: coordinator/worker alternation must always leave the final
// bounded turn to the coordinator for an honest completion decision.
export const GROUP_GOAL_MAX_TURNS = 13;
export const GROUP_GOAL_CONTROL_OPEN = "<openmaus-goal>";
export const GROUP_GOAL_CONTROL_CLOSE = "</openmaus-goal>";
/** A close tag the model sometimes escapes; it ends an envelope exactly like the plain one. */
const ESCAPED_GOAL_CONTROL_CLOSE = "<\\/openmaus-goal>";

/** The lead's decision for one round. `plan` and `facts` are its own task
 * ledger lines (#5656): optional, read tolerantly, and never able to fail the
 * decision by themselves. */
export type GroupGoalDecision =
  | { status: "continue"; next: string; instruction: string; step?: string; detail?: string; plan?: string[]; facts?: string[] }
  | { status: "completed" | "needs-input" | "blocked"; detail: string };

export interface GoalRunMember {
  id: string;
  name: string;
  hidden?: boolean;
  chiefOfStaff?: boolean;
}

export interface ParsedGroupGoalDecision {
  visibleText: string;
  decision: GroupGoalDecision | null;
}

/** Turn-scoped events normally identify themselves. A coordinator completion
 * can omit that field after its guard was already bound by turn.started; keep
 * the bound identity so its public transcript message still settles cleanly. */
export function groupGoalCompletionTurnId(
  eventTurnId: string | undefined,
  boundTurnId: string | undefined,
): string | undefined {
  return eventTurnId ?? boundTurnId;
}

const bounded = (value: unknown, max: number): string =>
  typeof value === "string" ? value.trim().slice(0, max) : "";

export function visibleCoordinatorText(text: string): string {
  let visible = text;
  for (;;) {
    // An envelope ends at the earliest plain or escaped close tag, so an escaped
    // envelope is stripped exactly like a plain one and any visible text after it is kept.
    let closeAt = -1;
    let closeLen = 0;
    for (const close of [GROUP_GOAL_CONTROL_CLOSE, ESCAPED_GOAL_CONTROL_CLOSE]) {
      const at = visible.indexOf(close);
      if (at >= 0 && (closeAt < 0 || at < closeAt)) {
        closeAt = at;
        closeLen = close.length;
      }
    }
    if (closeAt < 0) break;
    const openAt = visible.lastIndexOf(GROUP_GOAL_CONTROL_OPEN, closeAt);
    if (openAt < 0) {
      visible = `${visible.slice(0, closeAt)}${visible.slice(closeAt + closeLen)}`;
      continue;
    }
    visible = `${visible.slice(0, openAt)}${visible.slice(closeAt + closeLen)}`;
  }
  // Never expose a half-written control marker or JSON fragment.
  const danglingOpen = visible.indexOf(GROUP_GOAL_CONTROL_OPEN);
  if (danglingOpen >= 0) visible = visible.slice(0, danglingOpen);
  return visible.replaceAll(GROUP_GOAL_CONTROL_CLOSE, "").replaceAll(ESCAPED_GOAL_CONTROL_CLOSE, "").trim();
}

/** The first balanced {...} object at the start of s (after whitespace), or null if none is complete. */
function leadingJsonObject(s: string): string | null {
  let i = 0;
  while (i < s.length && /\s/.test(s[i] as string)) i++;
  if (s[i] !== "{") return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let k = i; k < s.length; k++) {
    const c = s[k] as string;
    if (inString) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === "\"") inString = false;
    } else if (c === "\"") inString = true;
    else if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) return s.slice(i, k + 1);
    }
  }
  return null;
}

/** Validate one decision object against the goal protocol; null when it is not a usable decision. */
function parseDecisionPayload(payload: string): GroupGoalDecision | null {
  const object = leadingJsonObject(payload);
  if (!object) return null;
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(object) as Record<string, unknown>;
  } catch {
    return null;
  }
  // Only minor prose may follow the first decision object. A second decision object or a
  // control marker means the reply contradicts itself (a correction that cancels the first),
  // so reject rather than silently take the first object.
  const rest = payload.slice(object.length);
  if (
    rest.includes(GROUP_GOAL_CONTROL_OPEN) ||
    rest.includes(GROUP_GOAL_CONTROL_CLOSE) ||
    rest.includes(ESCAPED_GOAL_CONTROL_CLOSE) ||
    rest.includes("{")
  ) {
    return null;
  }
  const status = raw.status;
  const detail = bounded(raw.detail, 500);
  if (status === "continue") {
    const next = bounded(raw.next, 100);
    const instruction = bounded(raw.instruction, 2_000);
    if (!next || !instruction) return null;
    // The task ledger rides the same envelope: optional, and a malformed list
    // costs the ledger a line, never the round (#5656).
    const [step] = ledgerLines([raw.step], TASK_LEDGER_LIMITS.step, 1);
    const plan = ledgerLines(raw.plan, TASK_LEDGER_LIMITS.step, TASK_LEDGER_LIMITS.plan);
    const facts = ledgerLines(raw.facts, TASK_LEDGER_LIMITS.fact, TASK_LEDGER_LIMITS.facts);
    return {
      status,
      next,
      instruction,
      ...(step ? { step } : {}),
      ...(detail ? { detail } : {}),
      ...(plan.length ? { plan } : {}),
      ...(facts.length ? { facts } : {}),
    };
  }
  if (status === "completed" || status === "needs-input" || status === "blocked") {
    if (!detail) return null;
    return { status, detail };
  }
  return null;
}

/** True when the open tag at index sits at the start of its line (only whitespace precedes it). */
function isAtLineStart(text: string, index: number): boolean {
  for (let i = index - 1; i >= 0; i--) {
    const c = text[i] as string;
    if (c === "\n" || c === "\r") return true;
    if (!/\s/.test(c)) return false;
  }
  return true;
}

/** The last complete envelope wins, so a quoted example earlier in the reply cannot steer the run. */
export function parseGroupGoalDecision(text: string): ParsedGroupGoalDecision {
  const visibleText = visibleCoordinatorText(text);
  const fail = (): ParsedGroupGoalDecision => ({ visibleText, decision: null });

  // An envelope ends at the later of the plain or escaped close tag.
  const closeAt = Math.max(
    text.lastIndexOf(GROUP_GOAL_CONTROL_CLOSE),
    text.lastIndexOf(ESCAPED_GOAL_CONTROL_CLOSE),
  );
  const openAt = closeAt < 0 ? -1 : text.lastIndexOf(GROUP_GOAL_CONTROL_OPEN, closeAt);
  if (openAt >= 0 && closeAt > openAt) {
    const payload = text.slice(openAt + GROUP_GOAL_CONTROL_OPEN.length, closeAt);
    const decision = parseDecisionPayload(payload);
    if (decision) return { visibleText, decision };
  }

  // Truncation recovery: the close tag never arrived (EOF), or the chosen envelope carried
  // trailing prose. Recover only from a single unambiguous open tag on its own line whose
  // following text is exactly one complete, valid decision object, so a quoted example
  // (an open tag preceded by prose on the same line) or a second envelope cannot steer
  // the run.
  const open = text.lastIndexOf(GROUP_GOAL_CONTROL_OPEN);
  if (open >= 0 && open === text.indexOf(GROUP_GOAL_CONTROL_OPEN) && isAtLineStart(text, open)) {
    const decision = parseDecisionPayload(text.slice(open + GROUP_GOAL_CONTROL_OPEN.length));
    if (decision) return { visibleText, decision };
  }
  return fail();
}

/** Explicit room lead (or an Auto room's fallback) wins. Otherwise prefer
 * an in-room Primary Bot, then the first active member. A goal run never recruits
 * somebody outside the room. */
export function selectGroupGoalCoordinator<Member extends GoalRunMember>(
  members: Member[],
  responder: GroupDefaultResponder,
): Member | null {
  const active = members.filter((member) => !member.hidden);
  const lead = responder.kind === "member" ? responder.botId : responder.kind === "auto" ? responder.fallbackBotId : undefined;
  if (lead) {
    const explicit = active.find((member) => member.id === lead);
    if (explicit) return explicit;
  }
  return active.find((member) => member.chiefOfStaff) ?? active[0] ?? null;
}

/** Resolve a model-selected teammate without letting fuzzy or duplicate
 * names choose the wrong person. IDs always work; names work only if unique. */
export function resolveGroupGoalMember(reference: string, members: GoalRunMember[]): GoalRunMember | null {
  const wanted = reference.trim().replace(/^@/, "").toLocaleLowerCase();
  if (!wanted) return null;
  const active = members.filter((member) => !member.hidden);
  const idMatch = active.find((member) => member.id.toLocaleLowerCase() === wanted);
  if (idMatch) return idMatch;
  const nameMatches = active.filter((member) => member.name.toLocaleLowerCase() === wanted);
  return nameMatches.length === 1 ? nameMatches[0]! : null;
}

export function groupGoalCoordinatorInstructions(args: {
  goal: string;
  members: GoalRunMember[];
  turn: number;
  maxTurns: number;
  remainingTurns: number;
  /** A harness observation the coordinator must act on this turn — e.g. a
   * teammate stayed busy past the wait cap. Returned as data rather than
   * ending the run, so the lead can reassign or report blocked itself. */
  note?: string;
  /** Magentic-style task + progress ledgers for this round (#5656). Left out,
   * the lead falls back to the conversation as its ledger. */
  ledgers?: GroupGoalLedgers;
  /** True when the harness dropped a repeated assignment and wants a new plan. */
  replan?: boolean;
}): string {
  const roster = args.members
    .filter((member) => !member.hidden)
    .map((member) => `${member.name} (${member.id})`)
    .join(", ");
  return [
    "You are the lead coordinator for a bounded team goal run.",
    `Goal: ${args.goal}`,
    `Available room members: ${roster}.`,
    `This is team turn ${args.turn} of ${args.maxTurns}; ${args.remainingTurns} turn(s) remain after this one.`,
    ...(args.note ? [`Harness note: ${args.note}`] : []),
    args.ledgers
      ? formatLedgersForInstructions(args.ledgers, { replan: args.replan })
      : "Use the conversation as the progress ledger.",
    "Decide whether the goal is genuinely complete, needs the human, is blocked, or needs one named teammate next.",
    "Do not continue merely to generate discussion. Do not claim completion unless the requested deliverable or answer is present in the conversation or in the facts you established. A teammate's report is that teammate's own account, not verification: it never completes the goal by itself.",
    "Write a brief human-facing update or final answer, then end with exactly one private control envelope on its own line.",
    `${GROUP_GOAL_CONTROL_OPEN}{"status":"continue","next":"Exact member id from the roster","instruction":"Concrete next assignment","step":"Exact plan step this assignment carries out","detail":"Short progress note","plan":["Your ordered steps"],"facts":["What you established or checked yourself"]}${GROUP_GOAL_CONTROL_CLOSE}`,
    `"plan" and "facts" are optional: send "plan" whenever your plan changes, "facts" whenever you establish something new. Never list as a fact what nobody verified.`,
    "Include step only if the assignment carries out that exact entry in the standing plan.",
    `Or use status "completed", "needs-input", or "blocked" with a non-empty "detail" and omit next/instruction/plan/facts.`,
    "Never mention, quote, or explain the control envelope in your human-facing text.",
  ].join("\n");
}

export function groupGoalWorkerInstructions(args: {
  goal: string;
  coordinatorName: string;
  assignment: string;
  turn: number;
  maxTurns: number;
}): string {
  return [
    `You are a specialist contributing to a bounded team goal run led by ${args.coordinatorName}.`,
    `Goal: ${args.goal}`,
    `Your assignment: ${args.assignment}`,
    `This is team turn ${args.turn} of ${args.maxTurns}.`,
    "Do the assigned work now and put concrete results, evidence, or a clear blocker in your reply.",
    `Address your result to ${args.coordinatorName}. Do not invent a new orchestration protocol or emit an openmaus-goal control envelope.`,
  ].join("\n");
}

export function groupGoalAssignmentKey(memberId: string, instruction: string): string {
  return `${memberId}:${instruction.trim().toLocaleLowerCase().replace(/\s+/g, " ")}`;
}
