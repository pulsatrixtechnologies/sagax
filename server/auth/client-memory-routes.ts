import type { ClientRoute } from "./client-route-types.ts";

export const CLIENT_MEMORY_ROUTES: readonly ClientRoute[] = [
  // Personal records are resolved exclusively from the caller.
  { methods: ["GET"], path: /^\/api\/me\/memory-records(?:\/(?:list|search|sources|changes|migration))?$/ },
  { methods: ["POST"], path: /^\/api\/me\/memory-records\/(?:migration|undo|record-fact)$/ },
  { methods: ["GET", "POST", "PUT", "DELETE"], path: /^\/api\/me\/memory-records\/record$/ },
];
