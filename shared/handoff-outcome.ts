// How a teammate's work ended, as DATA on its result row (the "<teammate>
// replied" row a hand-off brings back, in the conversation that asked and in
// the teammate's own). The row's stored name stays the English line older
// apps read; every app that knows this record says it in the reader's own
// language instead (the chat row, the sidebar line, the phone).
//
// Nothing here is parsed from a sentence: the status is the runtime's, the
// reason is the runtime's outcome code or its expiry cause, the wait is the
// limit that ran out, and the question that waited is named by the id of
// its message in the work thread, never copied: its words are read from
// that thread by whoever may read it.

export const HANDOFF_OUTCOME_STATUSES = ["completed", "failed", "cancelled", "expired"] as const;
export type HandoffOutcomeStatus = (typeof HANDOFF_OUTCOME_STATUSES)[number];

/** Why it did not complete. An expiry's cause, else the runtime's outcome. */
export const HANDOFF_OUTCOME_REASONS = [
  "no_answer", "question_gone", "never_started", "not_resumed",
  "stalled", "interrupted", "budget", "provider_error", "denied", "refused", "stopped", "incomplete",
] as const;
export type HandoffOutcomeReason = (typeof HANDOFF_OUTCOME_REASONS)[number];

export interface HandoffOutcome {
  status: HandoffOutcomeStatus;
  reason?: HandoffOutcomeReason;
  /** The wait that ran out, in ms, when the reason is `no_answer`. */
  waitMs?: number;
  /** The teammate's work thread. */
  threadId: string;
  /** The message of the work thread that asked the person the question the
   * work waited on (the teammate's line, or its card). */
  questionMessageId?: string;
  /** The bot that asked for the work. */
  askedBy?: { botId: string; name: string };
}

/** What the runtime knows of a settled hand-off (a HandoffView's fields). */
export interface SettledHandoffFacts {
  status: string;
  outcome?: string;
  outcomeCause?: { code: string; waitMs?: number };
  threadId: string;
}

const isStatus = (value: unknown): value is HandoffOutcomeStatus => (HANDOFF_OUTCOME_STATUSES as readonly unknown[]).includes(value);
const isReason = (value: unknown): value is HandoffOutcomeReason => (HANDOFF_OUTCOME_REASONS as readonly unknown[]).includes(value);

/** The record a result row carries, from the runtime's own fields. Undefined
 * for work that has not settled. */
export function handoffOutcomeOf(
  child: SettledHandoffFacts,
  extra: { questionMessageId?: string; askedBy?: { botId: string; name: string } } = {},
): HandoffOutcome | undefined {
  if (!isStatus(child.status)) return undefined;
  const cause = child.outcomeCause;
  const reason = child.status === "completed" ? undefined
    : cause && isReason(cause.code) ? cause.code
      : child.status !== "expired" && isReason(child.outcome) ? child.outcome : undefined;
  const waitMs = reason === "no_answer" && typeof cause?.waitMs === "number" && Number.isFinite(cause.waitMs) && cause.waitMs > 0 ? cause.waitMs : undefined;
  const asked = reason === "no_answer" || reason === "question_gone";
  return {
    status: child.status,
    ...(reason ? { reason } : {}),
    ...(waitMs !== undefined ? { waitMs } : {}),
    threadId: child.threadId,
    ...(asked && extra.questionMessageId ? { questionMessageId: extra.questionMessageId } : {}),
    ...(extra.askedBy ? { askedBy: extra.askedBy } : {}),
  };
}

/** The record of a stored row, read defensively: a row written before the
 * record existed, or with a status this app does not know, has none and
 * keeps reading as its stored words. */
export function storedHandoffOutcome(tool: object | undefined): HandoffOutcome | undefined {
  const raw = (tool as { outcome?: unknown } | undefined)?.outcome as Partial<HandoffOutcome> | undefined;
  if (!raw || typeof raw !== "object" || !isStatus(raw.status) || typeof raw.threadId !== "string" || !raw.threadId) return undefined;
  const askedBy = raw.askedBy && typeof raw.askedBy.botId === "string" && typeof raw.askedBy.name === "string" ? raw.askedBy : undefined;
  return {
    status: raw.status,
    ...(isReason(raw.reason) ? { reason: raw.reason } : {}),
    ...(typeof raw.waitMs === "number" && Number.isFinite(raw.waitMs) && raw.waitMs > 0 ? { waitMs: raw.waitMs } : {}),
    threadId: raw.threadId,
    ...(typeof raw.questionMessageId === "string" && raw.questionMessageId ? { questionMessageId: raw.questionMessageId } : {}),
    ...(askedBy ? { askedBy: { botId: askedBy.botId, name: askedBy.name } } : {}),
  };
}

/** Whether the person can still give the answer the work waited on: it
 * expired on a question nobody answered, and the question is known. */
export function handoffAwaitedAnswer(outcome: HandoffOutcome | undefined): outcome is HandoffOutcome & { questionMessageId: string } {
  return outcome?.status === "expired" && outcome.reason === "no_answer" && Boolean(outcome.questionMessageId);
}
