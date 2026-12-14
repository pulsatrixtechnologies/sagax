import type { ClientRoute } from "./client-route-types.ts";

export const CLIENT_MEMORY_ROUTES: readonly ClientRoute[] = [
  // The person's own memory sync token for the desktop's Settings > Memory
  // (server/memory/perspicax-memory-sync-token.ts): the session's own sub only.
  { methods: ["GET", "POST"], path: /^\/api\/me\/memory-sync-token$/, feature: "orgDirectory" },
  // Memory manager (2026-11-02): sources catalog for every signed-in person;
  // Perspicax note proxy is session + own identity only (handler).
  { methods: ["GET"], path: /^\/api\/memory-manager\/sources$/ },
  // #4460: a person's own team memory on an organization server (the
  // handler answers the caller's own memory there; elsewhere it stays an
  // admin's), and moving an entry to a tier of the organization console
  { methods: ["GET", "POST"], path: /^\/api\/team-memory$/ },
  { methods: ["PATCH", "DELETE"], path: /^\/api\/team-memory\/[\w-]+$/ },
  { methods: ["POST"], path: /^\/api\/team-memory\/[\w-]+\/publish$/ },
  { methods: ["GET", "POST", "PUT", "DELETE"], path: /^\/api\/me\/memory(?:\/(?:tree|entry|folder|bulk|tags|archived|trash(?:\/(?:undo|empty))?))?$/, feature: "orgDirectory" },
  // Personal records are resolved exclusively from the caller.
  { methods: ["GET"], path: /^\/api\/me\/memory-records(?:\/(?:list|search|sources|changes|migration))?$/ },
  { methods: ["POST"], path: /^\/api\/me\/memory-records\/(?:migration|undo|record-fact)$/ },
  { methods: ["GET", "POST", "PUT", "DELETE"], path: /^\/api\/me\/memory-records\/record$/ },
];
