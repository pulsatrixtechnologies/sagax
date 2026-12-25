/** GET /api/internal/org-members (#9743) bound to the server: the app's
 * directory, for the person the calling turn speaks for. The host is read
 * when a request comes in, never when the route is built. */
import type { InternalRouteHandler } from "../routes/internal-route.ts";
import { createInternalOrgMembersRoutes } from "../routes/internal-org-members.ts";

export type Host = Record<string, any>;

/** `principal`: the turn's own person, as the connectors tool reads it. */
export function createOrgMembersRoutes(getHost: () => Host, principal: (botId: string, threadId: string) => string): InternalRouteHandler {
  const organization = () => getHost().IDENTITY.kind === "perspicax";
  return createInternalOrgMembersRoutes({
    organization,
    ownsThread: (botId, threadId) => Boolean(getHost().connectorThread(botId, threadId)),
    principal,
    confined: (threadId) => getHost().cloudGuestDriven(threadId) || getHost().botmailConfined(threadId),
    member: (id) => id === getHost().localPrincipalId() || getHost().resolveOrgGrantee(id).ok,
    people: () => {
      const { IDENTITY, perspicaxDirectory, principals, orgDirectoryEntries } = getHost();
      if (!organization() || !perspicaxDirectory) return [];
      return orgDirectoryEntries(IDENTITY.issuer, perspicaxDirectory.people(), (iss: string, sub: string) => principals.bySubject(iss, sub));
    },
    teams: () => getHost().orgDirectoryTeams(),
  });
}
