/** GET /api/internal/org-usage (#9762) bound to the server: the usage ledger,
 * for the person the calling turn works for. The host is read when a request
 * comes in, never when the route is built. */
import { teamPeopleOf } from "../org/org-admin-routes.ts";
import type { InternalRouteHandler } from "../routes/internal-route.ts";
import { createInternalOrgUsageRoutes, type OrgUsageReader } from "../routes/internal-org-usage.ts";
import { createOrgMembersRoutes } from "./orgMembersRoutes.ts";
import { surfaceLedger } from "../usage/surface-usage.ts";
import { readUsage } from "../usage/usage-ledger.ts";

export type Host = Record<string, any>;

/** `principal`: the person the turn works for (people/turn-person.ts). A
 * routine that runs as someone reads as that person, never as the bot's
 * owner, and a room turn nobody asked for is nobody's. */
export function createOrgUsageRoutes(getHost: () => Host, principal: (threadId: string, botId: string) => string | undefined): InternalRouteHandler {
  const reader = (id: string): OrgUsageReader | null => {
    const { principals, localPrincipalId, resolveOrgGrantee, principalCan } = getHost();
    if (id !== localPrincipalId() && !resolveOrgGrantee(id).ok) return null;
    const person = principals.byId(id);
    if (!person || person.consoleDisabled) return null;
    const organization: boolean = principalCan(id, "usage.view");
    const teams: { id: string; manager?: boolean }[] = person.teams ?? [];
    const managed = teams.filter((team) => team.manager);
    // who reads the whole organization and manages no team reads the teams they are in
    const mine = managed.length || !organization ? managed : teams;
    const team = mine.length
      ? new Set([id, ...teamPeopleOf(principals.list(), mine.map((entry) => entry.id))])
      : null;
    return { principalId: id, ...(person.email ? { email: person.email } : {}), organization, team };
  };
  return createInternalOrgUsageRoutes({
    organization: () => getHost().IDENTITY.kind === "perspicax",
    ownsThread: (botId, threadId) => Boolean(getHost().connectorThread(botId, threadId)),
    principal: (threadId, botId) => principal(threadId, botId) ?? "",
    confined: (threadId) => getHost().cloudGuestDriven(threadId) || getHost().botmailConfined(threadId),
    reader,
    rows: (range) => readUsage(getHost().DATA_DIR, range),
    shared: (rows, range, id) => surfaceLedger(rows, range, id, (months) => readUsage(getHost().DATA_DIR, months)),
    monthlyLimitUsd: () => getHost().spendState(getHost().cfg, getHost().DATA_DIR)?.monthlyUsd ?? null,
    personName: (id) => getHost().adminPerson(id).name,
  });
}

/** What a bot reads of the organization for its person: its people
 * (list_org_members) and its usage (org_usage). */
export function createOrgReadRoutes(getHost: () => Host, connectors: (botId: string, threadId: string) => string, person: (threadId: string, botId: string) => string | undefined): InternalRouteHandler[] {
  return [createOrgMembersRoutes(getHost, connectors), createOrgUsageRoutes(getHost, person)];
}
