// What a bot waits on, on either side of the wait: the open card a person has
// to answer (WaitingOnCard, 2026-11-09, #3159), and the teammate whose work is
// still outstanding (WireTeammateWait, 2026-12-02). Both are read by the
// sidebar's waiting line and answered by a click on the row, so they live
// together here and travel on the wire through shared/wire.ts, as the other
// wire shapes do (shared/wire-live.ts, shared/wire-outbound.ts).
// Pure: shapes only, no store and no clock.

/** An open card a bot waits on (WireBot.waitingOn). */
export interface WaitingOnCard {
  threadId: string;
  messageId: string;
  /** One line: the question, or the approval in plain words. */
  text: string;
}

/** One teammate a bot's conversation waits on (WireBot.waitingOnTeammates). */
export interface WireTeammateWait {
  /** The teammate's id: where a click on the wait goes. */
  botId: string;
  /** The teammate's name, as the sidebar shows it. */
  name: string;
  /** One short line on the work still owed: what this bot asked that teammate
   * for (the hand-off's first line). Absent: no brief to read. */
  work?: string;
  /** The conversation that holds that work, on the teammate. Absent: an
   * older server, or a hand-off with no conversation of its own. */
  threadId?: string;
}
