// The small routes of what one person keeps for themselves, each bound to the
// person of the request: their visit signature, their OpenAPI document and
// their iCloud calendar (#9803). No admin right in any of them.
import { webBotAuthScope, type WebBotAuthStore } from "../auth/web-bot-auth.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { checkIcloudAccount, IcloudCalendars } from "../calendar/icloud-connection.ts";
import { openApiScope, type OpenApiStore } from "../mcp/openapi-connector.ts";
import type { PersonConnections } from "../people/person-connections.ts";
import { createIcloudCalendarRoutes } from "../routes/icloud-calendar.ts";
import { createOpenApiRoutes } from "../routes/openapi-connector.ts";
import { sessionPrincipal } from "../routes/person-connections.ts";
import type { RouteHandler } from "../routes/table.ts";
import { createWebBotAuthRoutes } from "../routes/web-bot-auth.ts";
import { guardedHttp } from "../triggers/trigger-pollers.ts";

export interface PersonOwnRouteDeps {
  organization: boolean;
  webBotAuthStore: WebBotAuthStore;
  openApiStore: OpenApiStore;
  personConnections: PersonConnections;
  /** The person a request acts for, or null when it names nobody. */
  person(auth: RequestAuth): string | null;
  /** Whether this person's account is still here. */
  active(principalId: string): boolean;
}

export function createPersonOwnRoutes(deps: PersonOwnRouteDeps): RouteHandler[] {
  return [
    createWebBotAuthRoutes({
      store: deps.webBotAuthStore,
      scope: (auth) => webBotAuthScope(deps.organization, sessionPrincipal(auth)),
    }),
    createOpenApiRoutes({
      store: deps.openApiStore,
      scope: (auth) => openApiScope(deps.organization, sessionPrincipal(auth)),
    }),
    createIcloudCalendarRoutes({
      calendars: new IcloudCalendars({
        connections: deps.personConnections,
        check: (account) => checkIcloudAccount(account, guardedHttp(false)),
        active: deps.active,
      }),
      person: deps.person,
    }),
  ];
}
