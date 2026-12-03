// Settings > Appearance > Sidebar > "Bot panel header": how the head of the
// bot's panel is aligned. "center" (the default) centres the whole head: the
// mascot over the colour banner's lower edge, the name and its title, the
// "Private to you" line and the Activity / Library switch. "left" lines the
// same parts up on the panel's left edge. The owner, 2026-12-03: both looks
// stay, the person chooses, the centred head is the default [D-20261203-018].
// A preference of the person, for every bot: kept like the other appearance
// choices (localStorage, and per person on an organization server through
// shared/user-preferences.ts), changed by a bot through the settings tool
// (shared/settings-actions.ts, appearance.botPanelHeadAlign), applied live.
import { localChoice } from "./local-choice";

export const BOT_PANEL_HEAD_ALIGN_KEY = "sagax.botPanelHeadAlign.v1";
export const BOT_PANEL_HEAD_ALIGNS = ["center", "left"] as const;
export type BotPanelHeadAlign = (typeof BOT_PANEL_HEAD_ALIGNS)[number];

export const botPanelHeadAlignChoice = localChoice<BotPanelHeadAlign>(BOT_PANEL_HEAD_ALIGN_KEY, BOT_PANEL_HEAD_ALIGNS, "center");

export function parseBotPanelHeadAlign(value: string | null | undefined): BotPanelHeadAlign {
  return value === "left" ? "left" : "center";
}

export function setBotPanelHeadAlign(next: BotPanelHeadAlign): void {
  botPanelHeadAlignChoice.set(next);
}

/** The choice, followed live (this window, another window, a bot, another device). */
export function useBotPanelHeadAlign(): BotPanelHeadAlign {
  return botPanelHeadAlignChoice.use();
}
