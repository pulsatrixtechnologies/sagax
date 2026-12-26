/** What a row that holds a caller's words carries (`WireMessage`). */
export interface CallerRowFields {
  /** #4236: a bot row of a phone call (a hand-over, a handed bot's call
   * summary) whose text, after its first line and a blank line, is the
   * caller's words. Every client shows `text` as is; the model reads those
   * words inside the untrusted markers (server/bots/bot-inbound-telephony.ts
   * callRowContext). */
  callerData?: boolean;
  /** On the row of a message left at a phone line's public reception, the key of that message's card
   * (server/bots/public-reception.ts receptionHolds). The server alone writes it. */
  receptionKey?: string;
}
