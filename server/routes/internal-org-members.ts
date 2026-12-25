// GET /api/internal/org-members: the `list_org_members` tool of the agents
// server (#9743).
//
// The people are the ones GET /api/org/directory lists in the app, through
// the same function (perspicax-org-routes.ts orgDirectoryEntries). Whoever
// asks is the person the turn speaks for, read from the capability the
// internal block already checked: never from the request. Someone who could
// not open the directory in the app gets nobody. It only reads.
import { NO_ORGANIZATION } from "../org/org-routes.ts";
import type { OrgDirectoryEntry, OrgDirectoryTeam } from "../perspicax/perspicax-org-routes.ts";
import type { InternalRouteHandler } from "./internal-route.ts";
import { PASS } from "./table.ts";

export interface OrgMembersRouteDeps {
  organization(): boolean;
  ownsThread(botId: string, threadId: string): boolean;
  /** The person the turn speaks for (principal id), "" for nobody. */
  principal(botId: string, threadId: string): string;
  /** A turn an outside message drives: no member of the organization asks. */
  confined(threadId: string): boolean;
  /** This person may open the organization's directory now. */
  member(principalId: string): boolean;
  people(): readonly OrgDirectoryEntry[];
  teams(): readonly OrgDirectoryTeam[];
}

export function createInternalOrgMembersRoutes(deps: OrgMembersRouteDeps): InternalRouteHandler {
  return async ({ res, path, method, json, capability }) => {
    if (!(method === "GET" && path === "/api/internal/org-members")) return PASS;
    const { botId, threadId } = capability;
    if (!deps.ownsThread(botId, threadId)) return json(res, 403, { error: "source conversation does not belong to sender" });
    if (!deps.organization()) return json(res, 404, { ...NO_ORGANIZATION });
    const viewer = deps.confined(threadId) ? "" : deps.principal(botId, threadId).trim().toLowerCase();
    if (!viewer || !deps.member(viewer)) {
      return json(res, 403, { error: "No active member of the organization speaks in this turn, so its members cannot be listed.", code: "not_a_member" });
    }
    const teams = deps.teams();
    return json(res, 200, {
      people: deps.people().map((person) => ({
        name: person.name,
        login: person.login,
        ...(person.email ? { email: person.email } : {}),
        ...(person.label ? { label: person.label } : {}),
        role: person.role,
        disabled: person.disabled,
        ...(person.service ? { service: true } : {}),
        ...(person.principalId.toLowerCase() === viewer ? { you: true } : {}),
        teams: teams
          .filter((team) => team.managers.includes(person.principalId) || team.members.includes(person.principalId))
          .map((team) => ({ name: team.name, manager: team.managers.includes(person.principalId) })),
      })),
    });
  };
}
