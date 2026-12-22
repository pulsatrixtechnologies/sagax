// A turn never ends silent (M-20261129-059). On a server (2026-11-29) a bot's
// turn ended with no words and no step; the person and the AI client waiting
// on it (await_turn: "The turn finished without text") learned nothing.
// When a direct turn ends with nothing in its conversation that says what
// happened (no words, no failed-turn row, no Stopped row, no usage-limit
// line, no reaction of its own on the person's message, and no composer line
// already saying it with its own action), the server writes one failed-turn
// row with the best cause it holds: the existing error surface the app draws
// and await_turn reads (status failed, error). Pure: the harness
// (server/runtime-events/turn-completed.ts) gives it the facts.
// One answer lives outside the turn's rows and is not silent: a reaction the
// bot placed with react_to_message (docs/messages-reactions.md: a plain
// thanks gets a reaction and no text). It counts only when it belongs to this
// turn: a chip from an earlier turn is not this turn's answer. A refused
// sign-in is not a message-bar line. The chat's reconnect line, when one was
// written, is that statement and already sits in the rows.
import { isStoppedTurnName } from "../../shared/client-cancel.ts";
import { engineExitedLine } from "../../shared/engine-exit-words.ts";
import { failedTurnCause } from "../../shared/failed-turn.ts";
import { botReactionActorId, normalizeReactions } from "../../shared/reactions.ts";
import {
  engineTokenCause,
  NO_REASON_CAUSE,
  NOTHING_ANSWERED_CAUSE,
} from "../../shared/turn-cause-words.ts";
import type { WireMessage } from "../../shared/wire.ts";
import { isOutsideLine } from "../../shared/outside-line.ts";

export { NO_REASON_CAUSE, NOTHING_ANSWERED_CAUSE };

type Row = Pick<WireMessage, "role" | "kind" | "text" | "tool" | "attachments" | "reactions"> & {
  /** The row's id, only read to match the chip this turn's tool placed. Rows
   * written by hand in a test may leave it out. */
  id?: string;
};

/** Where and when this bot's react_to_message last put a chip down
 * (server/routes/internal-memory.ts, held in server/index.ts): the message it
 * landed on, the emoji, the moment. */
export interface PlacedReaction {
  messageId?: string;
  emoji?: string;
  at?: number;
}

/** The rows written since the person's (or the requester's) last message:
 * what this turn left in the conversation. */
function rowsOfTurn(rows: readonly Row[]): Row[] {
  const start = rows.findLastIndex((row) => row.role === "user" && !isOutsideLine(row));
  return rows.slice(start + 1).filter((row) => row.role === "bot" && row.kind !== "digest");
}

/** Whether this turn's bot answered by reacting to the person's message
 * (react_to_message): the chip on that message is what the person gets, and
 * a turn that only reacts writes no reply bubble on purpose.
 * Only a chip this turn placed answers it. A resend (an empty-answer retry, a
 * signed-out backup, the person's own "send it again") reuses the same person
 * message, so a chip from the turn before would pass for an empty retry and
 * the person would read nothing at all. The row's `at` says when the emoji
 * first landed on that message, which an earlier reader's chip can hold even
 * when this bot joined it later, so the tool's own stamp for that same
 * message settles that case. With no start for this turn (a restart mid-turn),
 * the chip's age cannot be read and it gets no credit. */
function reactedToPersonMessage(
  rows: readonly Row[],
  botId: string | undefined,
  turnStartedAt: number | undefined,
  placedReaction: PlacedReaction | null | undefined,
): boolean {
  if (!botId) return false;
  const asked = rows.findLast((row) => row.role === "user" && !isOutsideLine(row));
  if (!asked?.reactions) return false;
  const mine = normalizeReactions(asked.reactions)
    .filter((reaction) => reaction.actors.some((actor) => actor.id === botReactionActorId(botId)));
  if (!mine.length) return false;
  const started = turnStartedAt ?? Number.POSITIVE_INFINITY;
  if (mine.some((reaction) => reaction.at >= started)) return true;
  return Boolean(placedReaction && placedReaction.at !== undefined &&
    placedReaction.at >= started && placedReaction.messageId === asked.id);
}

/** Whether a row says why the turn ended, or answers it: words, an
 * attachment, a failed-turn or Stopped row, a usage-limit line, a card. */
function says(row: Row): boolean {
  if (row.kind === "text") return Boolean(row.text?.trim()) || Boolean(row.attachments?.length);
  if (row.kind !== "activity") return true;
  const name = typeof row.tool?.name === "string" ? row.tool.name : "";
  return failedTurnCause(name) !== null || isStoppedTurnName(name) || Boolean(row.tool?.limitFailover);
}

/** One readable cause from the turn's last error or the engine's stop token:
 * a sentence stays as written; a bare token ("exit_before_result") is said. */
function causeWords(failureCause: string | undefined, engine: string | undefined): string {
  const cause = failureCause?.trim() ?? "";
  if (!cause) return NO_REASON_CAUSE;
  // the app and await_turn already word an engine that ended before replying
  if (cause === "exit_before_result") return engineExitedLine(engine || "engine", "");
  if (!/\s/.test(cause)) return engineTokenCause(cause);
  return cause;
}

export interface SilentTurnInput {
  ok: boolean;
  /** A Stop (the person's, or the engine's own cancelled ack): its Stopped
   * row, or the harness's own row when it stopped the turn, says it. */
  stopped: boolean;
  /** The conversation's rows, oldest first. */
  rows: readonly Row[];
  /** Something else answers or reports this turn: a usage-limit takeover, a
   * resend (empty answer, signed-out backup, a sign-in renew), a turn parked
   * for a computer or moving to another one, a step cap's continuation, a
   * restart, a failure already reported, a routine run's own report. */
  handedOn: boolean;
  /** The harness stopped the turn for a cause it writes itself. */
  harnessCause?: string;
  /** The turn's last error, else the engine's stop token. */
  failureCause?: string;
  /** A peer stopped at a usage limit after sending a partial reply. */
  replyIncomplete?: boolean;
  /** The engine's name for a stop token that means it exited. */
  engine?: string;
  /** The bot this turn ran, so its own reaction on the person's message can
   * be read in `rows`. Absent: no reaction is counted. */
  botId?: string;
  /** When this turn began (ms, its own turn.started stamp). A reaction that
   * landed before this belongs to an earlier turn. Absent: no reaction of the
   * row's own age is counted. */
  turnStartedAt?: number;
  /** This bot's last react_to_message, as the server recorded it: it names the
   * message and the moment, which settles the case where an earlier reader's
   * chip holds the row's `at`. */
  placedReaction?: PlacedReaction | null;
  /** The composer already says this turn's end with its own action: a
   * configuration conflict or an engine that was not ready
   * (shared/send-state.ts, #2013). A refused sign-in is not one of those lines. */
  composerSays?: boolean;
}

/** The cause of the failed-turn row a turn that ended silent gets, or null
 * when the conversation already says what happened (or someone else will). */
export function silentTurnCause(input: SilentTurnInput): string | null {
  if (input.stopped || input.handedOn || input.harnessCause) return null;
  const own = rowsOfTurn(input.rows);
  if (input.ok) {
    if (own.length || reactedToPersonMessage(input.rows, input.botId, input.turnStartedAt, input.placedReaction)) return null;
    return NOTHING_ANSWERED_CAUSE;
  }
  if (own.some((row) => (!input.replyIncomplete || row.kind !== "text") && says(row)) || input.composerSays) return null;
  return causeWords(input.failureCause, input.engine);
}
