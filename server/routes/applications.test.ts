// #9826: what the application route checks itself, with the server faked: the
// credential and the team are read again before a call's answer leaves, and a
// bot's temporary copy of a session authorizes nothing.
import { describe, expect, it } from "vitest";

import type { AgentApiAnswer } from "../agent-api.ts";
import type { ApplicationAction } from "../auth/application-access.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { createApplicationRoutes, type ApplicationCaller, type ApplicationRouteDeps } from "./applications.ts";
import type { RouteContext } from "./table.ts";

function world(during: (state: { live: boolean; team: string }) => void = () => undefined, script?: (tool: string) => AgentApiAnswer) {
  const state = { live: true, team: "Support" };
  const calls: ApplicationCaller[] = [];
  const issued: unknown[] = [];
  const authorized: unknown[] = [];
  const route = createApplicationRoutes({
    sessions: {
      issueApplication: (input) => {
        issued.push(input);
        return { token: "t", session: { id: "app-1", label: input.name } } as unknown as ReturnType<ApplicationRouteDeps["sessions"]["issueApplication"]>;
      },
      isLive: () => state.live,
    },
    personOf: () => "pr_ada",
    ownSpace: (_person, name) => ({ name }),
    inSpace: (_person, space, agentId) => agentId === "bot-a" && space.name === state.team,
    call: async (caller, tool): Promise<AgentApiAnswer> => {
      calls.push(caller);
      during(state);
      return script?.(tool) ?? { status: 200, body: tool === "list_agents" ? { agents: [{ id: "bot-a" }] } : { agent_id: "bot-a", reply: "the answer" } };
    },
    onAuthorized: (_auth, session) => authorized.push(session),
  });
  const ask = async (path: string, session: Record<string, unknown>, body: unknown) => {
    let answer: { status: number; body: any } | null = null;
    await route({
      req: {}, res: { on: () => undefined, setHeader: () => undefined }, path, method: "POST",
      auth: { kind: "session", session, scopes: ["client"] } as unknown as RequestAuth,
      json: (_res: unknown, status: number, sent: unknown) => { answer = { status, body: sent }; },
      readBody: async () => body,
    } as unknown as RouteContext);
    return answer!;
  };
  const app = (tool: string, body: unknown, actions: ApplicationAction[] = ["agents.read", "agents.send"]) =>
    ask(`/api/app/agents/${tool}`, { id: "app-1", label: "Nimbus", principalId: "pr_ada", application: { space: { name: "Support" }, actions } }, body);
  return { ask, app, calls, issued, authorized };
}

describe("an application's call that waits on a turn", () => {
  it("answers nothing once the person revoked it meanwhile", async () => {
    for (const [tool, body] of [["await_turn", { agent_id: "bot-a", handle: "h" }], ["read_latest_page", { agent_id: "bot-a" }], ["list_agents", {}]] as const) {
      expect((await world().app(tool, body)).status, tool).toBe(200);
      const answer = await world((state) => { state.live = false; }).app(tool, body);
      expect(answer, tool).toMatchObject({ status: 401, body: { code: "session_revoked" } });
      expect(JSON.stringify(answer.body), tool).not.toMatch(/the answer|bot-a/);
    }
  });

  it("answers nothing about an agent that left its team meanwhile", async () => {
    const leaves = (state: { team: string }) => { state.team = "Finance"; };
    const answer = await world(leaves).app("await_turn", { agent_id: "bot-a", handle: "h" });
    expect(answer).toMatchObject({ status: 404, body: { code: "unknown_agent" } });
    expect(JSON.stringify(answer.body)).not.toContain("the answer");
    expect((await world(leaves).app("list_agents", {})).body).toEqual({ agents: [] });
  });

  it("answers nothing of it either when the answer names no agent", async () => {
    const script = (): AgentApiAnswer => ({ status: 200, body: { reply: "the answer" } });
    expect(await world(undefined, script).app("await_turn", { agent_id: "bot-a", handle: "h" })).toEqual({ status: 200, body: { reply: "the answer" } });
    const answer = await world((state) => { state.team = "Finance"; }, script).app("await_turn", { agent_id: "bot-a", handle: "h" });
    expect(answer).toMatchObject({ status: 404, body: { code: "unknown_agent" } });
    expect(JSON.stringify(answer.body)).not.toContain("the answer");
  });
});

it("refuses an answer that names an agent outside its team", async () => {
  const w = world(undefined, () => ({ status: 400, body: { code: "handle_agent_mismatch", agent_id: "bot-other", thread_id: "thread-other", details: { agent_id: "bot-other" } } }));
  const answer = await w.app("await_turn", { agent_id: "bot-a", handle: "h" });
  expect(answer).toMatchObject({ status: 404, body: { code: "unknown_agent" } });
  expect(JSON.stringify(answer.body)).not.toMatch(/bot-other|thread-other/);
});

it("holds an application without agents.read to the prompts it sent", async () => {
  const w = world();
  await w.app("await_turn", { agent_id: "bot-a", handle: "h" }, ["agents.send"]);
  await w.app("await_turn", { agent_id: "bot-a", handle: "h" }, ["agents.read"]);
  expect(w.calls.map((caller) => caller.ownHandlesOnly)).toEqual([true, false]);
});

it("is authorized from the person's own session, never from a bot's temporary copy of it", async () => {
  const body = { name: "Nimbus", space: "Support", actions: ["agents.read"] };
  const w = world();
  expect(await w.ask("/api/me/applications", { id: "s-2", principalId: "pr_ada", ephemeral: true }, body)).toMatchObject({ status: 403, body: { code: "person_required" } });
  expect([w.issued, w.authorized]).toEqual([[], []]);
  expect((await w.ask("/api/me/applications", { id: "s-1", principalId: "pr_ada" }, body)).status).toBe(201);
  expect([w.issued.length, w.authorized.length]).toEqual([1, 1]);
});
