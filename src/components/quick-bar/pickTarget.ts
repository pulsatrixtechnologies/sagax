import { botOpensTo, type Bot } from "@/state/store";
import { ownBots } from "./session";
import type { PickTarget } from "./protocol";
import type { Session } from "./session-state";

// Recompute on navigation, account changes and roster updates. Both the
// call and composer use the existing conversation, without opening a thread.
export function pickTarget(
  session: Session | null, bots: Bot[], viewer: string, account: string,
  revision: number, roomId: string | null, showThreads: boolean,
): PickTarget | null {
  if (roomId !== null || !session || viewer !== session.viewer) return null;
  const bot = ownBots(bots, viewer).find(candidate => candidate.id === session.botId);
  if (!bot || botOpensTo(bot, showThreads) !== session.threadId) return null;
  return { kind: "privateBot", account, viewer, botId: bot.id, threadId: session.threadId, revision };
}
