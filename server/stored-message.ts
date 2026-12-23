import type { RunStatusNote } from "../shared/person-attention.ts";
import type { RoutineRunCardData } from "../shared/routine-run.ts";
import type { LimitFailoverLine } from "../shared/limit-failover.ts";

/** One stored message, as the dependencies hand it over. */
export interface StoredMessage {
  id: string;
  role: string;
  kind?: string;
  text?: string;
  at: number;
  sender?: string | null;
  /** a linked group's line (shared/outside-line.ts) */
  via?: "telegram";
  /** `limitFailover`: the usage-limit line this row is (#3530). */
  tool?: { name?: string; ok?: boolean; output?: string; limitFailover?: LimitFailoverLine } | null;
  /** false: the row ended a failed turn (a limit's words an engine said too). */
  turnSucceeded?: boolean;
  /** #6089: the cause of a sign-in refusal the composer reported for this
   * prompt (the chat holds no row for it, #2013). */
  requestSignInFailure?: string;
  /** A handed-over request (phase request): a delegation's anchor. */
  roomRequest?: { id: string; phase: "request" | "result" };
  /** image: an attached image the agent API can hand over
   * (read_transcript_attachment, #3203); inline: carried by a tag in the
   * text, so it is not listed again in files. */
  attachments?: Array<{ name?: string; path?: string; image?: boolean; inline?: boolean }> | null;
  /** A send that waited in the server queue: the id its 202 answered
   * (the handle's anchor), stored on the line when its own turn starts. */
  queueId?: string;
  /** The bot that sent this prompt (send_prompt or a delegation). */
  peerBotId?: string;
  /** #2922: a person's line that answers a card (the card message's id):
   * part of the turn it unblocked, not a new prompt. */
  replyToId?: string;
  /** #3007: a question card. `answered` once the person answered it;
   * `late` when no engine holds the question (a harness ask_choice): the
   * answer then comes back as the person's next line, a turn of its own. */
  question?: { answered: boolean; late: boolean };
  /** #3515: a routine run's card: its line is said again from it in the
   * reader's language (routineRunFallbackText). */
  routineRun?: RoutineRunCardData;
  /** #3515: the failed or partial status line the row ended on, as data. */
  runStatus?: RunStatusNote;
}
