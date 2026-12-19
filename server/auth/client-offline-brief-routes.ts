import type { ClientRoute } from "./client-route-types.ts";

export const CLIENT_OFFLINE_BRIEF_ROUTES: readonly ClientRoute[] = [
  // 2026-12-14: the offline brief (#6579, lot 2 of #5951) for the desktop's
  // store (server/routes/bot-offline-brief.ts). The bot.use gate is checked
  // in the handler: their own bots and the bots shared with them, 404 else.
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/offline-brief$/ },
];