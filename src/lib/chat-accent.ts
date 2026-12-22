// The accent of a 1:1 conversation on a theme that offers the choice (the
// reference design's family of the interface presets, #8695): the person's
// messages and the picked choice's key take the bot's own colour ("bot", the
// default), or stay black ("black"). Cards stay neutral. A theme offers the choice by naming its
// black in its own block (`--skin-accent-black: #rrggbb`); every other skin
// keeps its bubble rule as it was (botBubbleVars and `--skin-user-bubble`).
//
// The setting is the person's own, kept with the other synced preferences
// (shared/user-preferences.ts); no approval and no administrator stands
// between the person and it.
import { botBubbleVars } from "./bubble-colors";
import { useOwnUserBubble, useSkinAccentBlack } from "./color-scheme";
import { localChoice } from "./local-choice";

export const CHAT_ACCENT_KEY = "sagax.chatAccent.v1";
export const CHAT_ACCENTS = ["bot", "black"] as const;
export type ChatAccent = (typeof CHAT_ACCENTS)[number];

export const chatAccent = localChoice<ChatAccent>(CHAT_ACCENT_KEY, CHAT_ACCENTS, "bot");

/**
 * The bubble properties a 1:1 conversation sets on its root.
 *
 * @param color     the bot's colour (`#rrggbb`)
 * @param accent    the person's choice
 * @param black     the worn theme's black when it offers the choice, else null
 * @param ownBubble the worn skin keeps its own bubble (`--skin-user-bubble: own`)
 */
export function chatAccentVars(color: string | null | undefined, accent: ChatAccent, black: string | null, ownBubble: boolean): Record<string, string> {
  if (!black) return botBubbleVars(color, ownBubble);
  // the bot's colour in light and in dark; a colour that is not `#rrggbb` falls back to the theme's black
  const own = accent === "bot" ? botBubbleVars(color) : {};
  return Object.keys(own).length > 0 ? own : botBubbleVars(black);
}

export interface ChatAccentStyle {
  /** The bubble properties, for the conversation's root. */
  style: Record<string, string>;
  /** Whether the worn theme offers the choice (`data-chat-accent` on the root: the picked choice's key, src/styles.css). */
  offered: boolean;
}

/** The accent of a conversation with one bot, followed live (the skin worn, the person's choice). */
export function useChatAccentStyle(color: string | null | undefined): ChatAccentStyle {
  const ownBubble = useOwnUserBubble();
  const black = useSkinAccentBlack();
  const accent = chatAccent.use();
  return { style: chatAccentVars(color, accent, black, ownBubble), offered: black !== null };
}
