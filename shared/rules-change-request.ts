/**
 * Durable payload on a rules-change confirmation card (rules_update).
 *
 * [M-20261224-016, J-49] A member who only has use access to a shared bot
 * cannot have its rules changed without a card: the change the member asked
 * for in conversation waits on the bot's owner, and the card says who asked.
 * Confirm applies the change through the same rules write the bot's own
 * rules_update uses (no parallel system); Cancel drops it. Documents and
 * memory stay free, and the owner and members with edit-or-above access
 * change rules as before, with no card.
 */
export interface RulesChangeRequestCardData {
  version: 1;
  requestId: string;
  /** The bot whose rules change. */
  botId: string;
  /** The conversation the change was asked in (the member's own). */
  threadId: string;
  /** Whose answer applies it: the bot's owner. */
  ownerId: string;
  /** Who asked: the member driving the turn. */
  requestedBy: string;
  requestedByName: string;
  action: "append" | "replace" | "remove";
  text?: string;
  oldText?: string;
  /** The rule set, as rules_update takes it. */
  set?: string;
  createdAt: number;
  /** Set when the owner's Confirm applied the change. */
  appliedAt?: number;
  /** Set once the conversation that asked has read the outcome. */
  toldAt?: number;
}

declare module "./wire.ts" {
  interface OptionCardData {
    /** A durable rules change a use-only member asked a shared bot for
     * (rules_update): the bot's owner confirms or cancels it. */
    rulesChangeRequest?: RulesChangeRequestCardData;
  }
}