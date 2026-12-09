// The Apple Watch display cards of the account snapshot (#6827, lot 1).
//
// A card here is what the watch shows in front of a kept bot's hub. The one
// thing a bot can leave behind today is a wait it set with wait_until and
// that is still open: the card confirms what the bot is watching for, in the
// bot's name, opening that bot's chat. The watch's own decoder is the only
// limit check (ios/Sources/CompanionCore/WatchDisplayCard.swift): a card it
// cannot read is dropped there, never by this builder.
import type { WaitRecord } from "../waits/waits.ts";

/** A wait as the manager holds it: the card is built from this and nothing more. */
export type { WaitRecord };

/** What a wait needs to become a card: the record and whether its chat is the bot's own 1:1 thread. */
export interface WatchCardWait {
  id: string;
  botId: string;
  threadId: string;
  label: string;
  /** Open waits only: one that ended is on its way out, its card settled or about to be. */
  ending?: unknown;
}

/** The confirmation a still-open wait leaves on the watch. */
export function watchWaitCard(wait: WatchCardWait): Record<string, unknown> {
  return {
    id: `wait-${wait.id}`,
    botId: wait.botId,
    template: "hero",
    title: wait.label,
    subtitle: "Watch set",
    footnote: "Tap to open the chat.",
    action: { kind: "button", label: "Talk", intent: "openChat" },
  };
}

/**
 * The snapshot's `watchCards` (#6827): one card per still-open wait in a
 * 1:1 chat the person can open, in the order the waits were made. A card
 * whose text this version cannot draw is left out; the watch would drop it
 * anyway, and the rest of the snapshot must stay readable.
 */
export function watchCardsFor(bots: ReadonlySet<string>, waits: readonly WatchCardWait[]): Record<string, unknown>[] {
  const cards: Record<string, unknown>[] = [];
  for (const wait of waits) {
    if (wait.ending || !bots.has(wait.botId)) continue;
    const card = watchWaitCard(wait);
    const title = typeof card.title === "string" ? card.title.trim() : "";
    if (title && title.length <= 120) cards.push({ ...card, title });
  }
  return cards;
}