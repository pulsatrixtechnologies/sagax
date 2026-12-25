// The person's own session, and an application they let act for them (#9826).
// Kept out of client-allow.ts so that table stays within its size.
import type { ClientRoute } from "./client-route-types.ts";

export const CLIENT_SESSION_ROUTES: readonly ClientRoute[] = [
  { methods: ["GET"], path: /^\/api\/auth\/session$/ },
  { methods: ["GET"], path: /^\/api\/me\/sessions$/ },
  { methods: ["DELETE"], path: /^\/api\/me\/sessions\/[\w-]+$/ },
  // authorize an application, and the route that application calls
  { methods: ["POST"], path: /^\/api\/(?:me\/applications|app\/agents\/[a-z_]+)$/ },
];
