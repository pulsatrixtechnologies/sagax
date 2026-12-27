import type { ServerResponse } from "node:http";
import { describe, expect, it } from "vitest";
import type { UsageRow } from "../usage/usage-ledger.ts";
import { createInternalOrgUsageRoutes, type OrgUsageReader } from "./internal-org-usage.ts";
import { PASS } from "./table.ts";

const PATH = "/api/internal/org-usage";
const NOW = new Date("2026-06-11T00:00:00.000Z");

function row(at: string, principalId: string | null, costUsd: number | null, more: Partial<UsageRow> = {}): UsageRow {
  return {
    at, botId: `b_${principalId}`, botName: `${principalId?.slice(3) ?? "old"} bot`, threadId: `t_${principalId}`, instanceId: "claude", driverKind: "claudeAgent", model: "nimbus-1",
    input: 100, output: 10, costUsd, trigger: principalId ? { kind: "user", principalId } : { kind: "owner" }, ...(principalId ? { ownerPrincipalId: principalId } : {}), ...more,
  } as UsageRow;
}

/** Ada administers, Mona manages Studio (Ben), Cleo is in no team. */
const ROWS: UsageRow[] = [
  row("2026-05-20T10:00:00.000Z", "pr_ben", 7),
  row("2026-06-02T10:00:00.000Z", "pr_ada", 40),
  row("2026-06-03T10:00:00.000Z", "pr_mona", 5),
  row("2026-06-04T10:00:00.000Z", "pr_ben", 3),
  row("2026-06-05T10:00:00.000Z", "pr_ben", null, { model: "unlisted" }),
  row("2026-06-06T10:00:00.000Z", "pr_cleo", 2),
  // Cleo asks Ben's bot; a routine of Ada's bot that runs as Ben
  row("2026-06-07T10:00:00.000Z", "pr_cleo", 1, { botId: "b_pr_ben", botName: "ben bot", ownerPrincipalId: "pr_ben" }),
  row("2026-06-08T10:00:00.000Z", "pr_ben", 4, { botId: "b_pr_ada", botName: "ada bot", ownerPrincipalId: "pr_ada", trigger: { kind: "routine", routineId: "r1", runAsPrincipalId: "pr_ben" } }),
  // nobody known asked for it
  row("2026-06-09T10:00:00.000Z", null, 5),
];
const READERS: Record<string, OrgUsageReader> = {
  pr_ada: { principalId: "pr_ada", organization: true, team: null },
  pr_mona: { principalId: "pr_mona", organization: false, team: new Set(["pr_mona", "pr_ben"]) },
  pr_ben: { principalId: "pr_ben", organization: false, team: null },
  pr_cleo: { principalId: "pr_cleo", organization: false, team: null },
};
const SPEAKERS: Record<string, string> = { ada: " PR_ADA ", mona: "pr_mona", ben: "pr_ben", cleo: "pr_cleo", gone: "pr_gone", nobody: "", mail: "pr_ada" };

function route(options: { organization?: boolean; cap?: number | null; now?: Date; readers?: Record<string, OrgUsageReader> } = {}) {
  const cap = options.cap === undefined ? 100 : options.cap;
  const handler = createInternalOrgUsageRoutes({
    organization: () => options.organization ?? true,
    ownsThread: (botId, threadId) => botId === "b1" && Object.hasOwn(SPEAKERS, threadId),
    principal: (threadId) => SPEAKERS[threadId] ?? "",
    confined: (threadId) => threadId === "mail",
    reader: (id) => (options.readers ?? READERS)[id] ?? null,
    rows: (range) => ROWS.filter((entry) => Date.parse(entry.at) >= range.from.getTime() && Date.parse(entry.at) <= range.to.getTime()),
    shared: (rows) => rows,
    monthlyLimitUsd: () => cap,
    personName: (id) => (id === "pr_cleo" ? "" : id.slice(3)),
    now: () => options.now ?? NOW,
  });
  return async (threadId: string, input: { botId?: string; method?: string; path?: string; query?: string } = {}) => {
    let status = 0;
    let body: any;
    const result = await handler({
      res: {} as ServerResponse, path: input.path ?? PATH, method: input.method ?? "GET",
      url: new URL(`http://127.0.0.1${PATH}${input.query ?? ""}`),
      json: ((_res: ServerResponse, code: number, value: unknown) => { status = code; body = value; }) as never,
      capability: { botId: input.botId ?? "b1", threadId, generation: "g" },
      readBody: async () => ({}),
    });
    return { result, status, body };
  };
}

describe("GET /api/internal/org-usage (#9762)", () => {
  it("answers the same question with each person's own reach", async () => {
    const ask = route();
    const [ada, mona, ben] = await Promise.all(["ada", "mona", "ben"].map(async (who) => (await ask(who, { query: "?scope=organization" })).body));
    // administrator: every row of the month, the unattributed one too
    expect(ada).toMatchObject({ scope: "organization", total: { turns: 8, costUsd: 60 } });
    // manager: their team, by the console's rule (speaker, run-as or bot owner in reach)
    expect(mona).toMatchObject({ scope: "team", asked: "organization", total: { turns: 5, costUsd: 13 } });
    // member: the turns Settings > Usage shows them, never another person's turn on their bot
    expect(ben).toMatchObject({ scope: "own", asked: "organization", total: { turns: 3, costUsd: 7, unpriced: 1 } });
    expect(ben.people).toBeUndefined();
    expect(JSON.stringify(ben)).not.toMatch(/mona|cleo|limit/i);
    expect(JSON.stringify(mona)).not.toMatch(/limit/i);
  });

  it("says who spent, and never an id", async () => {
    const { body } = await route()("ada");
    expect(body.people).toEqual([
      { name: "ada", turns: 1, costUsd: 40 }, { name: "ben", turns: 3, costUsd: 7 }, { name: "mona", turns: 1, costUsd: 5 }, { name: "Unknown person", turns: 2, costUsd: 3 },
    ]);
    expect(JSON.stringify(body)).not.toMatch(/pr_|b_|t_/);
  });

  it("narrows to a team or to oneself when asked", async () => {
    const readers = { ...READERS, pr_ada: { principalId: "pr_ada", organization: true, team: new Set(["pr_ada", "pr_cleo"]) } };
    expect((await route({ readers })("ada", { query: "?scope=team" })).body).toMatchObject({ scope: "team", total: { costUsd: 47 } });
    expect((await route()("mona", { query: "?scope=own" })).body).toMatchObject({ scope: "own", total: { costUsd: 5 } });
    // no team to show: said, never widened to the organization
    expect((await route()("ada", { query: "?scope=team" })).body).toMatchObject({ scope: "own", asked: "team" });
  });

  it("projects the month at its pace, against the limit only for who may read it", async () => {
    // $60 in 10 of 30 days: $180, past $100 at day 16.7
    expect((await route()("ada")).body.month).toEqual({ month: "2026-06", spentUsd: 60, projectedUsd: 180, limitUsd: 100, limitReachedOn: "2026-06-17" });
    expect((await route({ cap: 200 })("ada")).body.month).toEqual({ month: "2026-06", spentUsd: 60, projectedUsd: 180, limitUsd: 200 });
    expect((await route({ cap: 50 })("ada")).body.month).toMatchObject({ limitUsd: 50, exceeded: true });
    expect((await route({ cap: null })("ada")).body.month).toEqual({ month: "2026-06", spentUsd: 60, projectedUsd: 180 });
    expect((await route()("ben")).body.month).toEqual({ month: "2026-06", spentUsd: 7, projectedUsd: 21 });
    // less than a day in: no pace to read
    expect((await route({ now: new Date("2026-06-01T05:00:00.000Z") })("ada")).body.month).not.toHaveProperty("projectedUsd");
  });

  it("reads another period, the projection staying this month's", async () => {
    const { body } = await route()("ben", { query: "?from=2026-05-01&to=2026-05-31" });
    expect(body).toMatchObject({ from: "2026-05-01", to: "2026-05-31", total: { turns: 1, costUsd: 7 }, month: { month: "2026-06", spentUsd: 7 } });
    expect((await route()("ben", { query: "?from=2026-06-31" })).status).toBe(400);
    expect((await route()("ben", { query: "?scope=everyone" })).status).toBe(400);
  });

  it.each(["gone", "nobody", "mail"])("gives nothing when no active member speaks: %s", async (threadId) => {
    expect(await route()(threadId)).toMatchObject({ status: 403, body: { code: "not_a_member" } });
  });

  it("reads the person from the turn only, for the bot's own conversation", async () => {
    expect((await route()("ben", { query: "?principalId=pr_ada&fromThreadId=ada" })).body.scope).toBe("own");
    expect((await route()("ada", { botId: "b2" })).status).toBe(403);
    expect((await route()("guessed")).status).toBe(403);
    expect(await route({ organization: false })("ada")).toMatchObject({ status: 404, body: { code: "no_organization" } });
    expect((await route()("ada", { method: "POST" })).result).toBe(PASS);
  });
});
