import type { ServerResponse } from "node:http";
import { describe, expect, it } from "vitest";
import type { OrgDirectoryEntry } from "../perspicax/perspicax-org-routes.ts";
import { createInternalOrgMembersRoutes } from "./internal-org-members.ts";
import { PASS } from "./table.ts";

const ORG_MEMBERS_INTERNAL_PATH = "/api/internal/org-members";
const PEOPLE: OrgDirectoryEntry[] = [
  { principalId: "pr_ada", name: "Ada", login: "ada", email: "ada@acme.test", role: "admin", disabled: false, avatarUrl: "/api/people/pr_ada/avatar?v=1", manageUrl: "https://id.acme.test/console/users/1" },
  { principalId: "pr_ben", name: "Ben", login: "ben", role: "member", disabled: false, label: "Night shift" },
  { principalId: "pr_cleo", name: "Cleo", login: "cleo", role: "member", disabled: true },
  { principalId: "pr_backup", name: "Backup", login: "backup", role: "member", disabled: false, service: true },
];
const TEAMS = [{ id: "tm_1", name: "Studio", managers: ["pr_ada"], members: ["pr_ben"] }, { id: "tm_2", name: "Empty", managers: [], members: [] }];

/** Bot b1 owns the threads; the speaker of each is named here. */
const SPEAKERS: Record<string, string> = { ada: " PR_ADA ", ben: "pr_ben", cleo: "pr_cleo", other: "pr_other_org", nobody: "", mail: "pr_ada" };

function route(organization = true) {
  const handler = createInternalOrgMembersRoutes({
    organization: () => organization,
    ownsThread: (botId, threadId) => botId === "b1" && Object.hasOwn(SPEAKERS, threadId),
    principal: (_botId, threadId) => SPEAKERS[threadId] ?? "",
    confined: (threadId) => threadId === "mail",
    member: (id) => id === "pr_ada" || id === "pr_ben",
    people: () => PEOPLE,
    teams: () => TEAMS,
  });
  return async (threadId: string, input: { botId?: string; method?: string; path?: string; query?: string } = {}) => {
    let status = 0;
    let body: any;
    const result = await handler({
      res: {} as ServerResponse,
      path: input.path ?? ORG_MEMBERS_INTERNAL_PATH,
      method: input.method ?? "GET",
      url: new URL(`http://127.0.0.1${ORG_MEMBERS_INTERNAL_PATH}${input.query ?? ""}`),
      json: ((_res: ServerResponse, code: number, value: unknown) => { status = code; body = value; }) as never,
      capability: { botId: input.botId ?? "b1", threadId, generation: "g" },
      readBody: async () => ({}),
    });
    return { result, status, body };
  };
}

describe("GET /api/internal/org-members (#9743)", () => {
  it("returns every person the directory lists, with their teams, and marks who is asking", async () => {
    const { status, body } = await route()("ada");
    expect(status).toBe(200);
    expect(body.people).toEqual([
      { name: "Ada", login: "ada", email: "ada@acme.test", role: "admin", disabled: false, you: true, teams: [{ name: "Studio", manager: true }] },
      { name: "Ben", login: "ben", label: "Night shift", role: "member", disabled: false, teams: [{ name: "Studio", manager: false }] },
      { name: "Cleo", login: "cleo", role: "member", disabled: true, teams: [] },
      { name: "Backup", login: "backup", role: "member", disabled: false, service: true, teams: [] },
    ]);
  });

  it("carries no id, console page or avatar", async () => {
    expect(JSON.stringify((await route()("ada")).body)).not.toMatch(/pr_|tm_|console|avatar/);
  });

  it("marks the person who speaks, not the bot's owner", async () => {
    const { body } = await route()("ben");
    expect(body.people.filter((person: any) => person.you).map((person: any) => person.login)).toEqual(["ben"]);
  });

  it.each(["cleo", "other", "nobody", "mail"])("lists nobody when the turn has no active member of the organization: %s", async (threadId) => {
    const { status, body } = await route()(threadId);
    expect(status).toBe(403);
    expect(body).toEqual({ error: expect.any(String), code: "not_a_member" });
  });

  it("ignores a person named in the request", async () => {
    expect((await route()("other", { query: "?principalId=pr_ada&person=pr_ada" })).status).toBe(403);
  });

  it("refuses a conversation that is not the bot's", async () => {
    expect((await route()("ada", { botId: "b2" })).status).toBe(403);
    expect((await route()("guessed")).status).toBe(403);
  });

  it("answers no_organization on a server without one", async () => {
    expect(await route(false)("ada")).toMatchObject({ status: 404, body: { code: "no_organization" } });
  });

  it("only reads, and passes on every other path", async () => {
    expect((await route()("ada", { method: "POST" })).result).toBe(PASS);
    expect((await route()("ada", { path: `${ORG_MEMBERS_INTERNAL_PATH}/x` })).result).toBe(PASS);
  });
});
