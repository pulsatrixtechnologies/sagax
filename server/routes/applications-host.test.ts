// #9826: whose bots an application reaches and with whose rights, as the server wires it, with the server faked.
import { describe, expect, it } from "vitest";

import type { AgentCaller } from "../agent-api.ts";
import { applicationLine, createApplicationHostRoutes } from "./applications-host.ts";
import type { RouteContext } from "./table.ts";

type Bot = { id: string; owner: string; section?: string; sectionId?: string };

/** A server with these bots and, on an organization server, these teams (their owner by id). */
function server(bots: Bot[], teams?: Record<string, { name: string; owner: string }>) {
  const callers: AgentCaller[] = [];
  const host = {
    sessions: { isLive: () => true, issueApplication: () => { throw new Error("not asked"); } },
    principals: { byId: (id: string) => ({ id, subject: { sub: `sub-${id}` } }) },
    store: { sections: ["Support"], bot: (id: string) => bots.find((bot) => bot.id === id) },
    sectionChannels: teams ? { byId: (id: string) => (teams[id] ? { id, name: teams[id].name, ownerPrincipalId: teams[id].owner } : null) } : null,
    agentApi: { call: async (caller: AgentCaller) => { callers.push(caller); return { status: 200, body: { ok: true } }; } },
    effectiveBotOwner: (bot: Bot) => bot.owner,
    adminPerson: () => ({ name: "Ada" }),
    // as the server builds a member's caller: the person's own administrator mark is carried as given
    agentCallerForMember: (person: Record<string, unknown>) => ({ kind: "person", id: person.principalId, name: person.name, sub: person.sub, admin: person.admin, client: person.client, scopes: new Set(), via: "perspicax-mcp" }),
    orgAudit: () => undefined, orgAuditActor: () => undefined, actorPrincipalId: () => "pr_ada",
  };
  const route = createApplicationHostRoutes(() => host);
  const send = async (agentId: string, space: { id?: string; name: string }) => {
    let answer: { status: number; body: any } | undefined;
    await route({
      req: {}, res: { on: () => undefined }, path: "/api/app/agents/send_prompt", method: "POST",
      auth: { kind: "session", scopes: ["client"], session: { id: "app-1", label: "Osprey Desk", principalId: "pr_ada", application: { space, actions: ["agents.send"] } } },
      json: (_res: unknown, status: number, body: unknown) => { answer = { status, body }; },
      readBody: async () => ({ agent_id: agentId, prompt: "Hello" }),
    } as unknown as RouteContext);
    return answer!.status;
  };
  return { send, callers };
}

describe("the bots an application reaches", () => {
  it("are its person's own, whoever else has a bot in a team of that name", async () => {
    const { send, callers } = server([{ id: "mine", owner: "pr_ada", section: "Support" }, { id: "theirs", owner: "pr_blair", section: "Support" }]);
    expect(await send("mine", { name: "Support" })).toBe(200);
    expect(await send("theirs", { name: "Support" })).toBe(404);
    expect(callers).toHaveLength(1);
  });

  it("are in a team that is still its person's", async () => {
    const bots = [{ id: "mine", owner: "pr_ada", section: "Support", sectionId: "team-1" }];
    expect(await server(bots, { "team-1": { name: "Support", owner: "pr_ada" } }).send("mine", { id: "team-1", name: "Support" })).toBe(200);
    const given = server(bots, { "team-1": { name: "Support", owner: "pr_blair" } });
    expect(await given.send("mine", { id: "team-1", name: "Support" })).toBe(404);
    expect(given.callers).toEqual([]);
  });
});

it("acts as its person without an administrator's reach, and as itself in what it sends", async () => {
  const { send, callers } = server([{ id: "mine", owner: "pr_ada", section: "Support" }]);
  await send("mine", { name: "Support" });
  expect(callers[0]).toMatchObject({ id: "pr_ada", admin: false, via: "application", application: "app-1", client: "Osprey Desk", ownHandlesOnly: true });
  expect(applicationLine(callers[0]!)).toEqual({ unproven: "application", application: "Osprey Desk", unprovenBy: expect.stringMatching(/^[0-9a-f]{32}$/) });
  // the person's own AI client speaks as them: nothing is said of its line
  expect(applicationLine({ client: "Osprey Desk" })).toEqual({});
});
