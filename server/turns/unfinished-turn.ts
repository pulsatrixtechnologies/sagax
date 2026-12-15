// A turn that ends without doing what it said (2026-11-02, "I click a button,
// it says it is doing something and never comes back").
//
// Two shapes end a person's turn silently:
// - "announced": the last thing the bot wrote announces an action ("I'll
//   open it", "Je vais regarder", "Let me check") and no tool call came
//   after it.
// - "after_tools": the bot called tools after its last words (or had no
//   words at all) and the turn ended on those calls, with nothing said.
//
// The reference design always closes a turn with an answer. So does Sagax:
// such a turn is continued once, automatically, with a short internal note
// to do it now or say plainly that it cannot. Bounded: one note per person's
// turn (the continued turn is never continued again), never after a question
// to the person, a card or widget the person must answer, a stop or a loop
// the loop guard is handling. Since #5658 a turn that ended not ok because a
// tool failed is continued once too, and an automated turn (a routine run, a
// bot-to-bot turn, a webhook) is continued too on an announcement without
// action. A not ok turn is never continued on its own rows: a usage limit, a
// setup failure or a refused call is not a tool's failure, whoever the turn
// was for (decideUnfinishedTurn).
// Recorded in the step journal (tool `sagax.unfinished_turn`, class `guard`).
import { isEngineLimitWords } from "../../shared/engine-limit-words.ts";
import { failedTurnCause } from "../../shared/failed-turn.ts";
import { toolFailureText } from "../../shared/tool-failure-text.ts";
import type { WireMessage as Message } from "../../shared/wire.ts";

export type UnfinishedKind = "announced" | "after_tools" | "tool_failure";

/** Rows that hand the turn to the person: their answer is the next step. */
const ASKS_THE_PERSON = new Set(["options", "widget", "app", "access", "secret", "productKey", "call"]);

// An announcement opens the last sentence: the bot says what it is about to
// do. "Let me know", "I'll be here", "Je reste disponible" and offers ("If
// you want, I'll ...", "Si tu veux, je vais ...") are not announcements.
const ANNOUNCE_EN = /^(?:ok(?:ay)?[,.!]?\s+|sure[,.!]?\s+|got it[,.!]?\s+|alright[,.!]?\s+)?(?:i(?:'|’)ll|i will|i(?:'|’)m going to|i am going to|let me|i(?:'|’)m (?:now )?(?:opening|checking|looking|searching|finding|pulling|running|starting|fetching|creating|updating|loading))\b(?!\s+know\b)(?!\s+(?:be|stay|wait|keep)\b)/i;
const ANNOUNCE_FR = /^(?:ok[,.!]?\s+|d(?:'|’)accord[,.!]?\s+|parfait[,.!]?\s+|bien re[çc]u[,.!]?\s+)?(?:je vais|je m(?:'|’)en occupe|laisse[- ]moi|je (?:lance|regarde|cherche|v[ée]rifie|r[ée]cup[eè]re|pr[ée]pare|cr[ée]e|ouvre|m(?:'|’)occupe)|j(?:'|’)(?:ouvre|y vais|v[ée]rifie)|un instant)\b(?!\s+(?:rester|attendre|patienter)\b)/i;

/** The last sentence of a reply, without markdown decoration. */
function lastSentence(text: string): string {
  const lines = text.trim().split(/\n+/).map((line) => line.replace(/^[\s>*\-#\d.)]+/, "").replace(/[*_`]+/g, "").trim()).filter(Boolean);
  const last = lines.at(-1) ?? "";
  const parts = last.split(/(?<=[.!?…])\s+(?=\S)/);
  return (parts.at(-1) ?? last).trim();
}

/** Whether a reply ends by announcing an action it has not taken yet. A
 * question to the person is never one. */
export function endsWithAnnouncement(text: string): boolean {
  const sentence = lastSentence(text);
  if (!sentence || /\?\s*["»)]?$/.test(sentence)) return false;
  // "I'll find the draft and open it." and "Opening it now..." both read as
  // an action under way; anything longer than a short line is an answer.
  if (sentence.length > 240) return false;
  return ANNOUNCE_EN.test(sentence) || ANNOUNCE_FR.test(sentence);
}

/** How a finished turn left the person, given the turn's own rows in order
 * (digest excluded). null: it answered, asked, or handed over a card. */
export function unfinishedTurnKind(rows: readonly Pick<Message, "role" | "kind" | "text" | "tool">[]): UnfinishedKind | null {
  const own = rows.filter((row) => row.role === "bot" && row.kind !== "digest");
  if (own.some((row) => ASKS_THE_PERSON.has(row.kind))) return null;
  const lastText = own.findLastIndex((row) => row.kind === "text" && Boolean(row.text?.trim()));
  const toolAfter = own.slice(lastText + 1).some((row) => row.kind === "activity" && Boolean(row.tool?.name));
  if (lastText >= 0) {
    const text = own[lastText]!.text!;
    if (!toolAfter) return endsWithAnnouncement(text) ? "announced" : null;
    // words, then tools, then nothing: a question before the tools still
    // waits on the person's answer
    if (/\?\s*["»)]?$/.test(lastSentence(text))) return null;
    return "after_tools";
  }
  return toolAfter ? "after_tools" : null;
}

type Row = Parameters<typeof unfinishedTurnKind>[0][number];
type ToolRow = NonNullable<Row["tool"]>;

/** How a tool call's row ended, for decideUnfinishedTurn. */
type ToolOutcome = "ok" | "failed" | "unknown";

/** A failed tool call a retry can answer: one the engine ran and marked
 * failed. Not a notice row (a setup or placement message, a failed-turn row,
 * "error: …") and not a call refused before it ran: a rule, a grant, a role,
 * a confidential thread; nor an engine that could not start or an account
 * refused, a usage limit or a spend the person has to top up. */
function toolOutcome(tool: ToolRow): ToolOutcome {
  const name = tool.name?.trim() ?? "";
  if (tool.ok === true) return "ok";
  if (tool.ok !== false) return "unknown";
  if (!name || failedTurnCause(name) !== null || name.startsWith("notice:")) return "unknown";
  if (tool.setup || tool.claudeUpdate || tool.place || tool.limitResetsAt !== undefined) return "unknown";
  if (/^(?:not run|refused)\b/i.test(name) || tool.ruleNotice || tool.roleNotice) return "unknown";
  const words = toolFailureText(tool.output);
  if (words && isEngineLimitWords(words)) return "unknown";
  return "failed";
}

/** The last tool call of a finished turn, by its row: one still running, or
 * one the turn ended around, reads "unknown". */
function lastToolOutcome(rows: readonly Pick<Message, "role" | "kind" | "text" | "tool">[]): ToolOutcome {
  const calls = rows.filter((row) => row.role === "bot" && row.kind === "activity" && typeof row.tool?.name === "string" && row.tool.name.trim());
  return calls.length ? toolOutcome(calls.at(-1)!.tool!) : "unknown";
}

/** The internal note the continued turn gets. Never shown as the person's
 * words; it names no tool and grants nothing. */
export function unfinishedTurnPrompt(kind: UnfinishedKind): string {
  const said = kind === "announced"
    ? "Your last message announced an action, but the turn ended before you did it."
    : kind === "after_tools"
      ? "You called tools, but the turn ended without a word to the person."
      : "A tool failed, and the turn ended around that failure before you could react to it.";
  return [
    `[Sagax note, not from the person] ${said}`,
    "Resume the unfinished work. Read the latest tool result before retrying; verify any change that might already have succeeded.",
    "Correct the inputs or look up the exact tool name and schema. Finish the authorized steps and report the verified result. Ask only for a decision or input you actually need.",
    "Do not announce it again.",
  ].join(" ");
}

/** One continuation per person's message: the thread remembers the message
 * it continued for, so the continued turn (and any later turn answering the
 * same message) is never continued again. A new message from the person
 * starts over. */
export function createUnfinishedTurnGuard(limit = 5_000) {
  const continuedFor = new Map<string, string>();
  return {
    continued(threadId: string, personMessageId: string): boolean {
      return continuedFor.get(threadId) === personMessageId;
    },
    mark(threadId: string, personMessageId: string): void {
      continuedFor.delete(threadId);
      continuedFor.set(threadId, personMessageId);
      if (continuedFor.size > limit) continuedFor.delete(continuedFor.keys().next().value!);
    },
  };
}

export interface UnfinishedTurnContext {
  ok: boolean;
  stopped: boolean;
  /** What stopped a not ok turn, as the caller read it (turnFailureCause):
   * the runtime's own error or the engine's stop token. tool_failure means
   * the turn failed because a tool failed, so a turn that failed for any
   * other reason (a usage limit, a sign-in refusal, a lost network) is never
   * continued as one, whoever the turn was for. Undefined when the caller
   * holds no cause; the rows decide then. */
  failureCause?: string;
  /** routine run, bot-to-bot, webhook: not a person waiting in the chat */
  automated: boolean;
  voiceCall: boolean;
  /** finish-until or a working goal relaunches the turn on its own */
  relaunches: boolean;
  /** this turn was itself the continuation */
  wasContinuation: boolean;
}

/** Whether to continue a settled turn, and as what. A turn that ended ok is
 * read on its own rows; one that ended not ok is continued as "tool_failure"
 * only when a tool failed and nothing else stopped the turn: the caller's own
 * cause (context.failureCause) is read first, and the turn's rows when no
 * cause came with it. A not ok turn never falls back to the rows' reading
 * (announced, after_tools): a usage limit, a setup failure or a refused call
 * is not a tool's failure, whoever the turn was for. */
export function decideUnfinishedTurn(rows: Parameters<typeof unfinishedTurnKind>[0], context: UnfinishedTurnContext): UnfinishedKind | null {
  if (context.stopped || context.voiceCall || context.relaunches || context.wasContinuation) return null;
  const kind = unfinishedTurnKind(rows);
  if (context.ok && !context.automated) return kind;
  if (!context.ok) {
    if (lastToolOutcome(rows) !== "failed") return null;
    return context.failureCause?.trim() ? null : "tool_failure";
  }
  return context.automated ? kind : null;
}
