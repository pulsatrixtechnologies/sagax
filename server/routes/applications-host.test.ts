// #9826: what the wiring decides by itself. A bot is in an application's space
// only when both the bot and the team are the person's, and a call never
// carries an administrator's reach, whoever authorized the application.
import { describe, expect, it } from "vitest";

import type { AgentCaller } from "../agent-api.ts";
import type { MemberPerson } from "../org/org-member-routes.ts";
import { createApplicationHostRoutes } from "./applications-host.ts";
import type { RouteContext } from "./table.ts";

const TEAMS = [
  { id: "sec_ada", name: "Support", ownerPrincipalId: "pr_ada" },
  { id: "sec_blair", name: "Support", ownerPrincipalId: "pr_blair" },
];
// a bot's stored team is not proof of whose bot it is
const BOTS = [
  { id: "bot-ada", owner: "pr_ada", section: "Support", sectionId: "sec_ada" },
  { id: "bot-blair-in-adas-team", owner: "pr_blair", section: "Support", sectionId: "sec_ada" },
  { id: "bot-ada-in-blairs-team", owner: "pr_ada", section: "Support", sectionId: "sec_blair" },
];

function world(organization: boolean) {
  const calls: AgentCaller[] = [];
  const people: MemberPerson[] = [];
  const route = createApplicationHostRoutes(() => ({
    sessions: { isLive: () => true },
    principals: { byId: (id: string) => ({ id, subject: { sub: `sub-${id}` } }) },
    store: { sections: ["Support"], bot: (id: string) => BOTS.find((bot) => bot.id === id) },
    sectionChannels: organization ? { byId: (id: string) => TEAMS.find((team) => team.id === id) ?? null } : null,
    effectiveBotOwner: (bot: { owner: string }) => bot.owner,
    adminPerson: () => ({ name: "Ada" }),
    agentCallerForMember: (person: MemberPerson) => {
      people.push(person);
      return { kind: "person", id: person.principalId, admin: person.admin };
    },
    agentApi: { call: async (caller: AgentCaller) => { calls.push(caller); return { status: 200, body: { ok: true } }; } },
  }));
  const ask = async (agentId: string, spaceId = "sec_ada") => {
    let status = 0;
    await route({
      req: {}, res: { on: () => undefined }, path: "/api/app/agents/get_agent", method: "POST",
      auth: { kind: "session", scopes: ["client"], session: {
        id: "app-1", label: "Nimbus", principalId: "pr_ada",
        application: { space: { ...(organization ? { id: spaceId } : {}), name: "Support" }, actions: ["agents.read"] },
      } },
      json: (_res: unknown, sent: number) => { status = sent; },
      readBody: async () => ({ agent_id: agentId }),
    } as unknown as RouteContext);
    return status;
  };
  return { ask, calls, people };
}

describe.each([["an organization server", true], ["a personal server", false]] as const)("an application on %s", (_name, organization) => {
  it("reaches the person's own bot in the team, not someone else's bot placed in it", async () => {
    const w = world(organization);
    expect(await w.ask("bot-ada")).toBe(200);
    expect(await w.ask("bot-blair-in-adas-team")).toBe(404);
    expect(w.calls).toHaveLength(1);
  });

  it("acts as a member, never as an administrator", async () => {
    const w = world(organization);
    await w.ask("bot-ada");
    expect(w.people).toEqual([expect.objectContaining({ principalId: "pr_ada", admin: false })]);
    expect(w.calls).toEqual([expect.objectContaining({ admin: false, via: "application", application: "app-1" })]);
  });
});

it("does not reach the person's bot through a team of someone else", async () => {
  const w = world(true);
  expect(await w.ask("bot-ada-in-blairs-team", "sec_blair")).toBe(404);
  expect(w.calls).toEqual([]);
});
