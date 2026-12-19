import type { ClientRoute } from "./client-route-types.ts";

export const CLIENT_OFFLINE_BRIEF_ROUTES: readonly ClientRoute[] = [
  // 2026-12-14: the offline brief (#6579, lot 2 of #5951) for the desktop's
  // store (server/routes/bot-offline-brief.ts). The gate is checked in the
  // handler: the caller's own bots, refused else.
  { methods: ["GET"], path: /^\/api\/bots\/[\w-]+\/offline-brief$/ },
];