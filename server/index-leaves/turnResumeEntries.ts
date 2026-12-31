// ComputerResumeEntry and SecretResumeEntry. Pure move from server/index.ts.

/** A turn parked at the computer wait ceiling (#1651): settled, with this
 * entry registered until the seat it queued on frees. Mirrors the connector
 * and secret resume tables. */
export type ComputerResumeEntry = {
  botId: string;
  threadId: string;
  /** The seat the turn parked on; the drain fires only when it frees. */
  resource: string;
  /** The parked turn's generation. A drain that sees the thread busy under
   * THIS generation is inside the turn's own settle window (the lazy-claim
   * park registers before its interrupt lands) and must keep the entry; a
   * different generation means a newer turn superseded the parked work. */
  generation: string;
  /** The newest user message when the turn parked. A later ask replaces the
   * parked work instead of racing it, so the drain drops a superseded entry. */
  afterMessageId?: string;
  /** A room's: what the parked turn answered (turns/room-work-asker.ts). */
  work?: import("../turns/room-work-asker.ts").RoomWork;
};

export type SecretResumeEntry = {
  botId: string;
  threadId: string;
  messageId: string;
  label: string;
  outcome: "provided" | "dismissed";
  /** A vault login card's own note to the bot (server/routes/credential-vault.ts). */
  prompt?: string;
  /** A call or a purchase of a confined turn wakes the bot (botmailConfined.setOff). */
  confined?: import("../../shared/confined-by.ts").ConfinedBy;
};
