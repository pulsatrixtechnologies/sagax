// GET /api/bots/:id/offline-brief (#6579): the offline brief this computer
// keeps of one bot, with the date it was saved and its hash. The route
// refreshes first, so Settings never shows a brief older than the bot: the
// saved one is rebuilt from the record and the workspace, and saved again
// when its content changed (server/bots/offline-brief.ts).
//
// The handler refuses anyone but the bots the caller can use: a caller gets
// only their own bots and the ones shared with them.

import { PASS, type RouteHandler } from "./table.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import type { Store } from "../store.ts";
import { refreshOfflineBrief } from "../bots/offline-brief.ts";

export interface BotOfflineBriefRouteDeps {
  store: Pick<Store, "bot">;
  /** The signed-in person can use this bot. */
  owns: (auth: RequestAuth, botId: string) => boolean;
  /** The bot's assigned skill names; absent: the record's own. */
  skills?: (botId: string) => readonly string[];
}

export function createBotOfflineBriefRoutes(deps: BotOfflineBriefRouteDeps): RouteHandler {
  return async ({ res, path, method, auth, json }) => {
    const match = /^\/api\/bots\/([^/]+)\/offline-brief$/.exec(path);
    if (!match || method !== "GET") return PASS;
    const botId = decodeURIComponent(match[1]!);
    if (!deps.owns(auth, botId)) return json(res, 403, { error: "Sign in as the bot's person." });
    const bot = deps.store.bot(botId);
    if (!bot) return json(res, 404, { error: "Unknown bot." });
    return json(res, 200, refreshOfflineBrief(bot, deps.skills?.(botId)));
  };
}
