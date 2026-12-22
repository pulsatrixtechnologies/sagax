/** agentCallerForMember (#1388). Pure move from server/index.ts. */
import type { AgentCaller } from "../agent-api.ts";
import type { MemberPerson } from "../org/org-member-routes.ts";

export type Host = Record<string, any>;

export function createAgentCallerForMember(getHost: () => Host): (person: MemberPerson) => AgentCaller {
function agentCallerForMember(person: MemberPerson): AgentCaller {
  const { agentScopesFor } = getHost();
  return {
    kind: "person", id: person.principalId, name: person.name, sub: person.sub, admin: person.admin,
    scopes: agentScopesFor(person), via: person.actor === "console" ? "console" : "perspicax-mcp",
    ...(person.client ? { client: person.client } : {})
  };
}
  return agentCallerForMember;
}
