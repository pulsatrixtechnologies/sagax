import { botOpensTo, type Bot } from "@/state/store";
import { ownBots, type Session } from "./session";
import type { LocaleKey } from "@/locales";

export const pickMessages = {
  secure: "quickBar.pick.secure",
  timeout: "quickBar.pick.timeout",
  unavailable: "quickBar.pick.unavailable",
} as const satisfies Record<string, LocaleKey>;

// Recompute on navigation, account changes and roster updates. Both the
// call and composer use the existing conversation, without opening a thread.
export function pickTarget(
  session: Session | null, bots: Bot[], viewer: string, account: string,
  revision: number, roomId: string | null, showThreads: boolean,
) {
  if (roomId !== null || !session || viewer !== session.viewer) return null;
  const bot = ownBots(bots, viewer).find(candidate => candidate.id === session.botId);
  if (!bot || botOpensTo(bot, showThreads) !== session.threadId) return null;
  return { kind: "privateBot", account, viewer, botId: bot.id, threadId: session.threadId, revision };
}
