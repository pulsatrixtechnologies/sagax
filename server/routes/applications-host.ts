// The application routes (#9826, ./applications.ts) wired to this server: whose
// team a space is, which bots sit in it now, and the agent API behind a call.
import type { AgentApi, AgentCaller } from "../agent-api.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import type { MemberPerson } from "../org/org-member-routes.ts";
import type { SectionChannels } from "../rooms/section-channels.ts";
import { sameTeamLink } from "../rooms/section-link.ts";
import type { Store } from "../store.ts";
import { createApplicationRoutes, type ApplicationRouteDeps } from "./applications.ts";
import type { RouteHandler } from "./table.ts";

export { applicationLine } from "../messages/written-by.ts";

interface ApplicationHost {
  sessions: ApplicationRouteDeps["sessions"];
  principals: { byId(id: string): { id: string; subject?: { sub: string } } | null | undefined };
  store: Store;
  sectionChannels: SectionChannels | null;
  agentApi: AgentApi;
  actorPrincipalId(auth: RequestAuth): string;
  effectiveBotOwner(bot: NonNullable<ReturnType<Store["bot"]>>): string;
  adminPerson(principalId: string): { name: string };
  agentCallerForMember(person: MemberPerson): AgentCaller;
  orgAudit(entry: Record<string, unknown>): void;
  orgAuditActor(auth: RequestAuth): unknown;
}

export function createApplicationHostRoutes(getHost: () => Record<string, any>): RouteHandler {
  const host = getHost() as ApplicationHost;
  return createApplicationRoutes({
    sessions: host.sessions,
    personOf: (auth) => host.principals.byId(host.actorPrincipalId(auth))?.id ?? null,
    ownSpace: (principalId, name) => {
      if (!host.sectionChannels) return host.store.sections.includes(name) ? { name } : null;
      const team = host.sectionChannels.byNameForOwner(name, principalId);
      return team ? { id: team.id, name: team.name } : null;
    },
    inSpace: (principalId, space, agentId) => {
      const bot = host.store.bot(agentId);
      if (!bot || host.effectiveBotOwner(bot).trim().toLowerCase() !== principalId) return false;
      if (!host.sectionChannels) return host.store.sections.includes(space.name) && sameTeamLink(bot, space);
      const team = space.id ? host.sectionChannels.byId(space.id) : null;
      return team?.ownerPrincipalId.trim().toLowerCase() === principalId && sameTeamLink(bot, team);
    },
    call: (caller, tool, args, signal) => {
      // never an administrator's reach, whoever authorized it
      const person: MemberPerson = {
        principalId: caller.principalId, name: host.adminPerson(caller.principalId).name,
        sub: host.principals.byId(caller.principalId)?.subject?.sub ?? "", admin: false, actor: "perspicax-mcp", client: caller.name,
      };
      return host.agentApi.call({ ...host.agentCallerForMember(person), via: "application", application: caller.id, ownHandlesOnly: caller.ownHandlesOnly }, tool, args, signal);
    },
    onAuthorized: (auth, session) => host.orgAudit({
      category: "client", action: "application.authorize", target: { kind: "session", id: session.id, name: session.label },
      after: { ...session.application }, actor: host.orgAuditActor(auth),
    }),
  });
}
