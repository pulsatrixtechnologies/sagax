// The person's records a turn may open. One registrar, set when the Memory
// hub is wired, so a turn and a tool share that hub and never a second store.
// The conversation is part of the question: a turn in a conversation that
// belongs to someone other than the bot's own person opens nothing.
import type { PersonRecords } from "./record-store.ts";

type Opener = (botId: string, threadId: string) => PersonRecords | null;

let opener: Opener | null = null;

/** Called once, from the Memory wiring. A later call replaces it. */
export function registerTurnRecords(next: Opener): void {
  opener = next;
}

/** The records of the person behind this bot, for a turn in this
 * conversation, or null when none are wired or the conversation is not theirs. */
export function recordsForTurnBot(botId: string, threadId: string): PersonRecords | null {
  return opener ? opener(botId, threadId) : null;
}
