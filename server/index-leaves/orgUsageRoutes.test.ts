import type { ServerResponse } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TurnSpeaker } from "../engines/engine-access.ts";
import { createTurnPerson, createTurnPersonFacts } from "../people/turn-person.ts";
import { createOrgUsageRoutes } from "./orgUsageRoutes.ts";

const PEOPLE = [
  { id: "pr_ada", name: "Ada", orgRole: "admin", teams: [{ id: "ops" }] },
  { id: "pr_mona", name: "Mona", teams: [{ id: "studio", manager: true }] },
  { id: "pr_ben", name: "Ben", teams: [{ id: "studio" }] },
  { id: "pr_cleo", name: "Cleo", teams: [{ id: "ops" }] },
  { id: "pr_off", name: "Off", consoleDisabled: { at: 1, by: "pr_ada" } },
];
const VIEWERS = new Set(["pr_ada", "pr_cleo"]); // Ada administers, Cleo's profile includes usage.view
const at = new Date().toISOString();
let dataDir = "";

beforeAll(() => {
  dataDir = mkdtempSync(join(tmpdir(), "sagax-org-usage-leaf-"));
  mkdirSync(join(dataDir, "usage"));
  writeFileSync(join(dataDir, "usage", `${at.slice(0, 7)}.jsonl`), ([["pr_ada", 40], ["pr_mona", 5], ["pr_ben", 3], ["pr_cleo", 2]] as const).map(([id, costUsd]) => JSON.stringify({
    at, botId: `b-${id}`, botName: "Helper", threadId: `t-${id}`, instanceId: "claude", driverKind: "claudeAgent", model: "m", input: 1, output: 1, costUsd, trigger: { kind: "user", principalId: id }, ownerPrincipalId: id,
  })).join("\n") + "\n");
});
afterAll(() => rmSync(dataDir, { recursive: true, force: true }));

/** Ada's bot, in her own conversation or in a group, with this turn's speaker. */
async function ask(speaker: TurnSpeaker, query = "", group = false) {
  const bot = { id: "b1", ownerUserId: "pr_ada" };
  const deps = { effectiveBotOwner: () => "pr_ada", bot: () => bot, botByThread: () => (group ? null : bot), taskByThread: () => null, turnSpeaker: () => speaker };
  const facts = createTurnPersonFacts(createTurnPerson(deps), { ...deps, organization: () => true, isOrgAdmin: (id) => id === "pr_ada", soloPerson: () => undefined });
  const byId = (id: string) => PEOPLE.find((person) => person.id === id);
  const handler = createOrgUsageRoutes(() => ({
    IDENTITY: { kind: "perspicax" }, DATA_DIR: dataDir, cfg: {}, connectorThread: () => ({ bot }), cloudGuestDriven: () => false, botmailConfined: () => false,
    localPrincipalId: () => "pr_local", resolveOrgGrantee: (id: string) => ({ ok: Boolean(byId(id)) }), principals: { byId, list: () => PEOPLE },
    principalCan: (id: string, key: string) => key === "usage.view" && VIEWERS.has(id), adminPerson: (id: string) => ({ name: byId(id)?.name ?? id }), spendState: () => ({ monthlyUsd: 500 }),
  }), facts.turnPersonAt);
  let answer: { status: number; body: any } = { status: 0, body: null };
  await handler({
    res: {} as ServerResponse, path: "/api/internal/org-usage", method: "GET", url: new URL(`http://127.0.0.1/api/internal/org-usage${query}`),
    json: ((_res: ServerResponse, status: number, body: unknown) => { answer = { status, body }; }) as never,
    capability: { botId: "b1", threadId: "t1", generation: "g" }, readBody: async () => ({}),
  });
  return answer;
}

describe("whose usage a turn reads (#9762)", () => {
  it("follows the person who speaks on an administrator's bot, never the bot's owner", async () => {
    expect((await ask({ origin: "person", principalId: "pr_ada" })).body).toMatchObject({ scope: "organization", total: { costUsd: 50 }, month: { limitUsd: 500 } });
    expect((await ask({ origin: "person", principalId: "pr_ben" })).body).toMatchObject({ scope: "own", total: { costUsd: 3 } });
    // a routine of the administrator's bot that runs as a member, and a teammate's hop for them
    expect((await ask({ origin: "owner-routine", principalId: "pr_ben" })).body).toMatchObject({ scope: "own", total: { costUsd: 3 } });
    expect((await ask({ origin: "peer", principalId: "pr_ben" })).body).toMatchObject({ scope: "own", total: { costUsd: 3 } });
  });

  it("gives a turn nobody known asked for nothing", async () => {
    expect((await ask({ origin: "person" })).status).toBe(403);
    expect((await ask({ origin: "operator" }, "", true)).status).toBe(403);
    expect((await ask({ origin: "person", principalId: "pr_off" })).status).toBe(403);
  });

  it("reads a manager's team, and the organization with usage.view", async () => {
    expect((await ask({ origin: "person", principalId: "pr_mona" })).body).toMatchObject({ scope: "team", total: { costUsd: 8 } });
    expect((await ask({ origin: "person", principalId: "pr_cleo" })).body).toMatchObject({ scope: "organization", total: { costUsd: 50 } });
    // who reads everything and manages no team: the team they are in
    expect((await ask({ origin: "person", principalId: "pr_ada" }, "?scope=team")).body).toMatchObject({ scope: "team", total: { costUsd: 42 } });
  });
});
