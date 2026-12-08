import type { ClientRoute } from "./client-route-types.ts";

export const CLIENT_APPROVAL_ROUTES: ReadonlyArray<ClientRoute> = [
  // 2026-10-14: a person's own approval rules; the handlers keep them to
  // the person (and the bot's owner).
  { methods: ["GET", "POST"], path: /^\/api\/approval-rules$/ },
  { methods: ["POST"], path: /^\/api\/approval-rules\/preview$/ },
  { methods: ["GET", "PUT"], path: /^\/api\/approval-rules\/default$/ },
  { methods: ["PUT"], path: /^\/api\/approval-rules\/default\/[\w-]+$/ },
  { methods: ["PATCH", "DELETE"], path: /^\/api\/approval-rules\/[\w-]+$/ },
];
