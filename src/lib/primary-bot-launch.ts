// The person's own Primary Bot, once the window knows enough to choose: the
// snapshot and the person's identity are there, and the bot is one the
// sidebar lists (src/lib/selection-fallback.ts).
import { isViewersPrimaryBot } from "./primary-bot";
import { botListedInSidebar } from "./selection-fallback";
import { viewerActorId } from "./viewer";
import type { AppState, Bot } from "@/state/store";

/** The bot, undefined while it is too early to choose, null when there is none. */
export function primaryBotAtLaunch(state: Pick<AppState, "hydrated" | "config" | "bots" | "sidebarHiddenKeys">): Bot | null | undefined {
  if (!state.hydrated || !state.config) return undefined;
  const viewer = viewerActorId(state.config);
  return state.bots.find((bot) => isViewersPrimaryBot(bot, viewer) && botListedInSidebar(bot, state.sidebarHiddenKeys)) ?? null;
}
