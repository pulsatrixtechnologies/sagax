// A turn never ends silent (M-20261129-059). On a server (2026-11-29) a bot's
// turn ended with no words and no step; the person and the AI client waiting
// on it (await_turn: "The turn finished without text") learned nothing.
// When a direct turn ends with nothing in its conversation that says what
// happened (no words, no failed-turn row, no Stopped row, no usage-limit
// line, nothing the person must answer), the server writes one failed-turn
// row with the best cause it holds: the existing error surface the app draws
// and await_turn reads (status failed, error). Pure: the harness
// (server/runtime-events/turn-completed.ts) gives it the facts.
import { isStoppedTurnName } from "../../shared/client-cancel.ts";
import { engineExitedLine } from "../../shared/engine-exit-words.ts";
import { failedTurnCause } from "../../shared/failed-turn.ts";
import type { WireMessage } from "../../shared/wire.ts";

type Row = Pick<WireMessage, "role" | "kind" | "text" | "tool" | "attachments">;

/** The words of an ok turn whose engine answered nothing at all. */
export const NOTHING_ANSWERED_CAUSE = "The bot's engine ended this turn without an answer and without an error. Send your message again.";
/** A failed turn whose engine gave no reason. */
export const NO_REASON_CAUSE = "This turn ended without an answer and its engine gave no reason. Send your message again.";

/** The rows written since the person's (or the requester's) last message:
 * what this turn left in the conversation. */
function rowsOfTurn(rows: readonly Row[]): Row[] {
  const start = rows.findLastIndex((row) => row.role === "user");
  return rows.slice(start + 1).filter((row) => row.role === "bot" && row.kind !== "digest");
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
  if (!/\s/.test(cause)) return `This turn ended without an answer (the engine stopped with "${cause}"). Send your message again.`;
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
  /** The engine's name for a stop token that means it exited. */
  engine?: string;
}

/** The cause of the failed-turn row a turn that ended silent gets, or null
 * when the conversation already says what happened (or someone else will). */
export function silentTurnCause(input: SilentTurnInput): string | null {
  if (input.stopped || input.handedOn || input.harnessCause) return null;
  const own = rowsOfTurn(input.rows);
  if (input.ok) return own.length ? null : NOTHING_ANSWERED_CAUSE;
  return own.some(says) ? null : causeWords(input.failureCause, input.engine);
}
