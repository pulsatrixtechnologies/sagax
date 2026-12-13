// The person's records a turn may open. One registrar, set when the Memory
// hub is wired, so a turn and a tool share that hub and never a second store.
import type { PersonRecords } from "./record-store.ts";

type Opener = (botId: string) => PersonRecords | null;

let opener: Opener | null = null;

/** Called once, from the Memory wiring. A later call replaces it. */
export function registerTurnRecords(next: Opener): void {
  opener = next;
}

/** The records of the person behind this bot, or null when none are wired. */
export function recordsForTurnBot(botId: string): PersonRecords | null {
  return opener ? opener(botId) : null;
}
