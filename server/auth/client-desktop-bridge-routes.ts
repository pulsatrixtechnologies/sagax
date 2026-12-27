import type { ClientRoute } from "./client-route-types.ts";

export const CLIENT_DESKTOP_BRIDGE_ROUTES: ReadonlyArray<ClientRoute> = [
  // Organization and solo paired workspace: the person's own desktop app bridges
  // their computer (server/desktop/desktop-bridge-routes.ts, #4856). The handler
  // answers the session's own person only and binds poll/results to a private
  // desktop secret. Never admin by default (#4471, #5585).
  // #4471: progress and mac-apps are the same desktop's reports, bound to
  // the same session and desktop secret as poll, lease and result.
  // #5585: local-models (POST) is that desktop publishing its catalog, same person.
  { methods: ["POST"], path: /^\/api\/desktop-bridge\/(?:connect|[0-9a-f-]{36}\/(?:poll|lease|progress|result|disconnect|system|mac-apps|local-models))$/ },
  { methods: ["GET"], path: /^\/api\/me\/desktop-bridge$/ },
  { methods: ["POST"], path: /^\/api\/me\/desktop-bridge\/local-vm$/ },
  // #4471: access (always, ask or never) is set on the person's own computer, like rename and remove
  // #8610: rotate revokes one of their own computers' bridge key; pick() keeps it to their own bridges
  { methods: ["POST"], path: /^\/api\/me\/desktop-bridge\/computers\/(?:rename|remove|access|order|rotate)$/ },
  // the files a computer refused, for the person whose conversation wrote them
  { methods: ["GET", "POST"], path: /^\/api\/me\/kept-files\/[a-zA-Z0-9._-]+$/ },
  { methods: ["GET"], path: /^\/api\/me\/kept-files\/[a-zA-Z0-9._-]+\/[a-f0-9]{64}$/ },
];
