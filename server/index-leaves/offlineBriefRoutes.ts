// The offline brief's wiring (#6579, lot 2 of #5951): soul, rules, the memory
// head, the skill names and the model of one bot, secrets masked, for the
// desktop to keep on this computer. Registered at the same point index.ts
// used to register it (server/host/README.md rule 4).
import type { RouteHandler } from "../routes/table.ts";
import { createBotOfflineBriefRoutes, type OfflineBriefRouteDeps } from "../routes/bot-offline-brief.ts";
import type { Viewer } from "../auth/authz.ts";
import type { RequestAuth } from "../auth/request-auth.ts";

export type Host = Record<string, any>;

/** The brief's deps, read from the host: the bot record, the operator at this
 * computer and the authz viewer behind a request. */
function offlineBriefDeps(host: Host): OfflineBriefRouteDeps {
  return {
    bot: (id: string) => host.store.bot(id),
    localOperatorId: () => host.localPrincipalId(),
    viewerOf: (auth: RequestAuth) => host.authzViewerFor(auth) as Viewer | undefined,
  };
}

/** The route, registered on ROUTES where index.ts registers its other bot
 * routes. One ROUTES.push, as server/routes/README.md asks. */
export function wireOfflineBriefRoutes(host: Host): void {
  host.ROUTES.push(createBotOfflineBriefRoutes(offlineBriefDeps(host)) as RouteHandler);
}