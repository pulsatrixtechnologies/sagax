// Settings > Usage for every member (2026-10-15): GET /api/me/usage answers
// the caller's own turns and nothing else; the whole ledger (/api/usage)
// stays an admin read.
import { mkdtempSync, rmSync } from "node:fs";
import { appendFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { json, readBody } from "../harness/http.ts";
import { requiredScope, routePermission, type RequestAuth } from "../auth/request-auth.ts";
import { appendUsage, type UsageRow, type UsageTrigger } from "../usage/usage-ledger.ts";
import { createUsageRoutes, ownUsageViewer } from "./usage.ts";
import { dispatchRoutes } from "./table.ts";

const ADA = "pr_00000001-0000-4000-8000-000000000000";
const BOB = "pr_00000002-0000-4000-8000-000000000000";
const RANGE = "from=2026-10-01&to=2026-10-15";

describe("GET /api/me/usage", () => {
  let dataDir: string;
  const servers: Server[] = [];
  beforeEach(async () => {
    dataDir = mkdtempSync(join(tmpdir(), "sagax-me-usage-"));
    const turn = (botId: string, costUsd: number, trigger: UsageTrigger, access?: UsageRow["access"], projectCode?: string) => appendUsage(dataDir, {
      at: "2026-10-14T12:00:00.000Z",
      botId,
      botName: botId,
      threadId: `t-${botId}`,
      instanceId: "claude",
      driverKind: "claudeAgent",
      model: "claude-test",
      input: 10,
      output: 5,
      costUsd,
      access,
      trigger,
      ...(projectCode ? { projectCode } : {}),
    });
    await turn("ada-bot", 1, { kind: "user", principalId: ADA, email: "ada@example.test" }, "owner-key", "Aurora");
    await turn("ada-bot", 2, { kind: "user", principalId: ADA, email: "ada@example.test" }, "subscription");
    await turn("ada-routine", 0.5, { kind: "routine", routineId: "r1", runAsPrincipalId: ADA });
    await turn("bob-bot", 40, { kind: "user", principalId: BOB, email: "bob@example.test" });
    await turn("bob-routine", 7, { kind: "routine", routineId: "r2", runAsPrincipalId: BOB });
    await turn("server-bot", 100, { kind: "owner" });
  });
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
    rmSync(dataDir, { recursive: true, force: true });
  });

  async function serve(organization = true, extra: Partial<Parameters<typeof createUsageRoutes>[0]> = {}) {
    const routes = [createUsageRoutes({
      dataDir,
      prices: () => null,
      budget: () => ({ capUsd: 500, spentUsd: 150.5 }) as never,
      currency: () => "USD",
      organization: () => organization,
      ...extra,
    })];
    const server = createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://localhost");
      const who = req.headers["x-who"] as string | undefined;
      const auth = (who === "loopback"
        ? { kind: "loopback", scopes: ["admin", "client"] }
        : { kind: "session", via: "cookie", scopes: req.headers["x-admin"] ? ["admin", "client"] : ["client"], session: who ? { principalId: who } : {} }) as unknown as RequestAuth;
      const handled = await dispatchRoutes(routes, { req, res, url, path: url.pathname, method: req.method ?? "GET", auth, json, readBody });
      if (!handled) json(res, 404, { from: "inline" });
    });
    servers.push(server);
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return async (path: string, who?: string, admin = false) => {
      const response = await fetch(`${base}${path}`, { headers: { ...(who ? { "x-who": who } : {}), ...(admin ? { "x-admin": "1" } : {}) } });
      const text = await response.text();
      let body: any = null;
      try { body = JSON.parse(text); } catch { /* the CSV */ }
      return { status: response.status, body, text };
    };
  }

  it("is open to a member's client session; the whole ledger stays admin", () => {
    expect(requiredScope("GET", "/api/me/usage")).toBe("client");
    expect(requiredScope("GET", "/api/me/usage", { orgDirectory: true })).toBe("client");
    expect(requiredScope("GET", "/api/usage")).toBe("admin");
    expect(requiredScope("GET", "/api/usage.csv", { orgDirectory: true })).toBe("admin");
    expect(requiredScope("POST", "/api/me/usage")).toBe("admin");
  });

  it("gives a member their own turns and the routines run as them", async () => {
    const api = await serve();
    const mine = await api(`/api/me/usage?${RANGE}&groupBy=bot`, ADA);
    expect(mine.status).toBe(200);
    expect(mine.body.total.turns).toBe(3);
    expect(mine.body.total.costUsd).toBeCloseTo(3.5);
    expect(mine.body.total.apiCostUsd).toBe(1);
    expect(mine.body.groups.find((group: { label: string }) => group.label === "ada-bot")?.apiCostUsd).toBe(1);
    expect(mine.body.groups.find((group: { label: string }) => group.label === "ada-routine")).not.toHaveProperty("apiCostUsd");
    expect(mine.body.groups.map((group: { label: string }) => group.label).sort()).toEqual(["ada-bot", "ada-routine"]);
  });

  it("never gives a member another person's turns, whatever they ask", async () => {
    const api = await serve();
    for (const query of [`${RANGE}&groupBy=bot`, `${RANGE}&groupBy=model`, `${RANGE}&groupBy=day`, `${RANGE}&groupBy=engine`, `${RANGE}&mine=0`, `${RANGE}&principalId=${BOB}`, `${RANGE}&email=bob@example.test`]) {
      const answer = await api(`/api/me/usage?${query}`, ADA);
      expect(answer.status, query).toBe(200);
      const text = JSON.stringify(answer.body);
      expect(text, query).not.toContain("bob");
      expect(text, query).not.toContain(BOB);
      expect(text, query).not.toContain("server-bot");
      expect(answer.body.total.turns, query).toBe(3);
    }
    // a breakdown by person has nothing to break down, and would name people
    expect((await api(`/api/me/usage?${RANGE}&groupBy=user`, ADA)).status).toBe(400);
    // nor does it carry the installation's cap and spend
    expect((await api(`/api/me/usage?${RANGE}`, ADA)).body.budget).toBeUndefined();
    // Bob reads his own, not Ada's
    const bob = await api(`/api/me/usage?${RANGE}&groupBy=bot`, BOB);
    expect(bob.body.total.turns).toBe(2);
    expect(JSON.stringify(bob.body)).not.toContain("ada");
  });

  it("refuses a session that names nobody on an organization server", async () => {
    const api = await serve(true);
    const refused = await api(`/api/me/usage?${RANGE}`, undefined);
    expect(refused.status).toBe(403);
    expect(refused.body.total).toBeUndefined();
    expect(ownUsageViewer({ kind: "session", via: "bearer", scopes: ["client"], session: {} as never }, true)).toBeNull();
  });

  // My profile v2 lot 13 (M-20261207-034): the figures the Analytics tab reads and the ledger's groups do not
  // carry. The hours are the person's own turns' durationMs; the bot share is over their own turns only.
  it("adds the hours the person's bots worked and each bot's share, over their own turns only", async () => {
    await appendUsage(dataDir, {
      at: "2026-10-13T09:00:00.000Z", botId: "ada-bot", botName: "Ada", threadId: "t-ada-long", instanceId: "claude", driverKind: "claudeAgent",
      model: "claude-test", input: 10, output: 5, costUsd: 1, durationMs: 3_600_000 * 2 + 1_800_000, trigger: { kind: "user", principalId: ADA, email: "ada@example.test" },
    });
    const api = await serve();
    const mine = await api(`/api/me/usage?${RANGE}&groupBy=bot`, ADA);
    expect(mine.status).toBe(200);
    // the turns that carry no duration are left out of the hours; 2.5 h is the one that does
    expect(mine.body.hoursSaved).toBeCloseTo(2.5);
    expect(mine.body.turnsByBot).toEqual([
      { botId: "ada-bot", botName: "ada-bot", turns: 3 },
      { botId: "ada-routine", botName: "ada-routine", turns: 1 },
    ]);
    expect(mine.body.hoursByBot).toEqual([2.5, null]);
    // another person's turns never ride along
    const text = JSON.stringify(mine.body);
    expect(text).not.toContain("bob");
    expect(text).not.toContain("server-bot");
    // a range with no turn at all: no hours, no bot, never a zero that reads as data
    const empty = await api("/api/me/usage?from=2026-09-01&to=2026-09-15&groupBy=bot", ADA);
    expect(empty.body.hoursSaved).toBeNull();
    expect(empty.body.turnsByBot).toEqual([]);
    expect(empty.body.hoursByBot).toEqual([]);
  });

  it("gives the solo owner's paired device the owner's turns", async () => {
    const api = await serve(false);
    const owner = await api(`/api/me/usage?${RANGE}&groupBy=bot`, undefined);
    expect(owner.status).toBe(200);
    expect(owner.body.groups.map((group: { label: string }) => group.label)).toEqual(["server-bot"]);
    expect(ownUsageViewer({ kind: "loopback", scopes: ["admin", "client"] }, true)).toEqual({ kind: "operator" });
  });

  it("still gives an admin the whole organization on /api/usage", async () => {
    const api = await serve();
    const all = await api(`/api/usage?${RANGE}&groupBy=user`, ADA, true);
    expect(all.status).toBe(200);
    expect(all.body.total.turns).toBe(6);
    expect(all.body.budget).toEqual({ capUsd: 500, spentUsd: 150.5 });
    const viaLoopback = await api(`/api/usage?${RANGE}&groupBy=bot`, "loopback");
    expect(viaLoopback.body.total.turns).toBe(6);
  });

  // GAP-7a of #9211: groupBy=project reads the code recorded on each row at
  // turn time; rows without one fall to Unassigned. Both product routes accept it.
  it("groups by the recorded project code on both usage routes", async () => {
    const api = await serve();
    const mine = await api(`/api/me/usage?${RANGE}&groupBy=project`, ADA);
    expect(mine.status).toBe(200);
    expect(mine.body.groups).toMatchObject([
      { key: "unassigned", turns: 2, costUsd: 2.5 },
      { key: "project:Aurora", label: "Aurora", turns: 1, costUsd: 1 },
    ]);
    expect(mine.body.total.costUsd).toBeCloseTo(3.5);
    const all = await api(`/api/usage?${RANGE}&groupBy=project`, ADA, true);
    expect(all.status).toBe(200);
    expect(all.body.groups.map((group: { label: string }) => group.label).sort()).toEqual(["Aurora", "Unassigned"]);
    expect(all.body.total.turns).toBe(6);
  });

  it("checks its dates and grouping", async () => {
    const api = await serve();
    expect((await api("/api/me/usage?from=2026-10-15&to=2026-10-01", ADA)).status).toBe(400);
    expect((await api(`/api/me/usage?${RANGE}&groupBy=nope`, ADA)).status).toBe(400);
  });

  it("serves the usage statistics (#2609): whole ledger behind usage.view, a member's own turns and threads only", async () => {
    expect(requiredScope("GET", "/api/me/usage/stats")).toBe("client");
    expect(requiredScope("GET", "/api/usage/stats")).toBe("admin");
    expect(routePermission("GET", "/api/usage/stats", { orgDirectory: true })).toBe("usage.view");
    await appendFile(join(dataDir, "usage", "spans-2026-10.jsonl"), [
      { t: "a", s: "1", n: "execute_tool mcp__cw__q", k: 1, a: Date.UTC(2026, 9, 14), b: Date.UTC(2026, 9, 14) + 5, st: 1, at: { "sagax.tool.kind": "mcp", "gen_ai.tool.name": "mcp__cw__q", "sagax.mcp.server": "cw", "sagax.thread.id": "t-ada-bot" } },
      { t: "b", s: "2", n: "execute_tool Bash", k: 1, a: Date.UTC(2026, 9, 14), b: Date.UTC(2026, 9, 14), st: 1, at: { "sagax.tool.kind": "builtin", "gen_ai.tool.name": "Bash", "sagax.thread.id": "t-bob-bot" } },
    ].map((line) => JSON.stringify(line)).join("\n") + "\n");
    const api = await serve();
    const all = await api(`/api/usage/stats?${RANGE}`, ADA, true);
    expect(all.status).toBe(200);
    expect(all.body.totals).toMatchObject({ turns: 6, toolCalls: 2, mcpCalls: 1 });
    expect(all.body.bySource.map((group: { key: string }) => group.key).sort()).toEqual(["owner", "routine", "user"]);
    const mine = await api(`/api/me/usage/stats?${RANGE}`, ADA);
    expect(mine.status).toBe(200);
    expect(mine.body.totals).toMatchObject({ turns: 3, toolCalls: 1, mcpCalls: 1 });
    expect(JSON.stringify(mine.body)).not.toContain("bob");
    expect(JSON.stringify(mine.body)).not.toContain("Bash");
    expect((await api(`/api/me/usage/stats?${RANGE}`, undefined)).status).toBe(403);
    expect((await api("/api/usage/stats?from=bad&to=2026-10-15", ADA, true)).status).toBe(400);
  });

  it("lot S1: a one-day range of the whole ledger (and its CSV) carries another person's chat for the whole month", async () => {
    const { surfaceLedger } = await import("../usage/surface-usage.ts");
    const { readUsage } = await import("../usage/usage-ledger.ts");
    const chat = (at: string, costUsd: number) => appendUsage(dataDir, {
      at, botId: "sb", botName: "Desk", threadId: `t-${at}`, instanceId: "claude", driverKind: "claudeAgent", model: "claude-test",
      input: 10, output: 5, costUsd, trigger: { kind: "user", principalId: BOB }, ownerPrincipalId: BOB, surface: true,
    });
    await chat("2026-10-03T09:00:00.000Z", 3);
    await chat("2026-10-14T09:00:00.000Z", 5);
    const api = await serve(true, { ledgerFor: (rows, auth, range) => surfaceLedger(rows, range, (auth as { session?: { principalId?: string } }).session?.principalId ?? null, (months) => readUsage(dataDir, months)) });
    const oneDay = await api("/api/usage?from=2026-10-14&to=2026-10-14&groupBy=bot", ADA, true);
    const folded = (oneDay.body.groups as Array<{ label: string; costUsd: number }>).find((group) => group.label === "Chat");
    expect(folded?.costUsd).toBe(8);
    expect(JSON.stringify(oneDay.body)).not.toContain("Desk");
    // the CSV: one line for the chat, the month's spend, no conversation
    const csv = (await api("/api/usage.csv?from=2026-10-14&to=2026-10-14", ADA, true)).text;
    expect(csv).not.toContain("t-2026-10-14");
    expect(csv).not.toContain("Desk");
    expect(csv.split("\n").filter((line) => line.includes("Chat"))).toHaveLength(1);
  });

  it("lot S1: the whole ledger's stats leave out the tool calls of the conversations it folds (another person's surface bot)", async () => {
    await appendFile(join(dataDir, "usage", "spans-2026-10.jsonl"), [
      { t: "a", s: "1", n: "execute_tool Bash", k: 1, a: Date.UTC(2026, 9, 14), b: Date.UTC(2026, 9, 14), st: 1, at: { "sagax.tool.kind": "builtin", "gen_ai.tool.name": "Bash", "sagax.thread.id": "t-bob-bot" } },
      { t: "b", s: "2", n: "execute_tool Read", k: 1, a: Date.UTC(2026, 9, 14), b: Date.UTC(2026, 9, 14), st: 1, at: { "sagax.tool.kind": "builtin", "gen_ai.tool.name": "Read", "sagax.thread.id": "t-ada-bot" } },
    ].map((line) => JSON.stringify(line)).join("\n") + "\n");
    const api = await serve(true, { hiddenThreads: () => new Set(["t-bob-bot"]) });
    const all = await api(`/api/usage/stats?${RANGE}`, ADA, true);
    expect(all.body.totals).toMatchObject({ toolCalls: 1 });
    expect(JSON.stringify(all.body)).not.toContain("Bash");
    expect(JSON.stringify(all.body)).toContain("Read");
  });
});

describe("GET /api/usage/traces", () => {
  let dataDir: string;
  const servers: Server[] = [];
  beforeEach(async () => {
    dataDir = mkdtempSync(join(tmpdir(), "sagax-traces-"));
    const turn = (botId: string, threadId: string, at: string, over: Partial<{ costUsd: number | null; durationMs: number; trigger: UsageTrigger }>) =>
      appendUsage(dataDir, {
        at, botId, botName: botId, threadId, instanceId: "claude", driverKind: "claudeAgent",
        model: "claude-test", input: 10, output: 5, cachedInput: 4,
        costUsd: over.costUsd ?? 0.01, durationMs: over.durationMs ?? 1000,
        trigger: over.trigger ?? { kind: "owner" },
        ...(over.costUsd !== null ? { costSource: "reported" as const } : {}),
      });
    // One job: two turns on the same thread, same trigger.
    await turn("scout", "t-a", "2026-10-14T12:00:00.000Z", { costUsd: 0.01, durationMs: 2000 });
    await turn("scout", "t-a", "2026-10-14T12:01:00.000Z", { costUsd: 0.02, durationMs: 3000 });
    // A routine run on another thread (a distinct, newer job).
    await turn("scout", "t-b", "2026-10-14T13:00:00.000Z", { costUsd: 0.05, durationMs: 4000, trigger: { kind: "routine", routineId: "r1", label: "Morning digest" } });
  });
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
    rmSync(dataDir, { recursive: true, force: true });
  });
  async function serve() {
    const routes = [createUsageRoutes({ dataDir, prices: () => null, budget: () => null, currency: () => "USD", organization: () => true })];
    const server = createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://localhost");
      const auth = { kind: "loopback", scopes: ["admin", "client"] } as unknown as RequestAuth;
      const handled = await dispatchRoutes(routes, { req, res, url, path: url.pathname, method: req.method ?? "GET", auth, json, readBody });
      if (!handled) json(res, 404, { from: "inline" });
    });
    servers.push(server);
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return async (path: string) => {
      const response = await fetch(`${base}${path}`);
      return { status: response.status, body: await response.json() as any };
    };
  }

  it("stays owner/usage.view scope, never a client read", () => {
    expect(requiredScope("GET", "/api/usage/traces")).toBe("admin");
    expect(requiredScope("GET", "/api/usage/traces", { orgDirectory: true })).toBe("admin");
  });

  it("returns per-job traces newest first with time and cost rolled up", async () => {
    const api = await serve();
    const res = await api("/api/usage/traces?from=2026-10-14&to=2026-10-14");
    expect(res.status).toBe(200);
    expect(res.body.jobs).toHaveLength(2);
    // newest job (the routine run) first
    expect(res.body.jobs[0].triggerKind).toBe("routine");
    expect(res.body.jobs[0].routineId).toBe("r1");
    const conversation = res.body.jobs[1];
    expect(conversation.turns).toBe(2);
    expect(conversation.durationMs).toBe(5000);
    expect(conversation.costUsd).toBeCloseTo(0.03, 6);
    // human label, no raw thread id in the label
    expect(conversation.botName).toBe("scout");
    expect(conversation.threadId).toBe("t-a");
  });

  it("sorts the whole period before the page (#6633)", async () => {
    const api = await serve();
    const res = await api("/api/usage/traces?from=2026-10-14&to=2026-10-14&sort=cost&dir=asc&limit=1&offset=0");
    expect(res.status).toBe(200);
    expect(res.body.jobs).toHaveLength(1);
    // The cheaper conversation is older, so newest-first would have hidden it.
    expect(res.body.jobs[0].triggerKind).toBe("owner");
    expect(res.body.jobs[0].costUsd).toBeCloseTo(0.03, 6);
    expect(res.body.page).toEqual({ offset: 0, limit: 1 });
    expect(res.body.total.jobs).toBe(2);
  });

  it("checks its dates", async () => {
    const api = await serve();
    expect((await api("/api/usage/traces?from=2026-10-15&to=2026-10-01")).status).toBe(400);
  });
});

describe("GET /api/me/usage/traces", () => {
  let dataDir: string;
  const servers: Server[] = [];
  beforeEach(async () => {
    dataDir = mkdtempSync(join(tmpdir(), "sagax-me-traces-"));
    const turn = (botId: string, threadId: string, at: string, costUsd: number, durationMs: number, trigger: UsageTrigger) =>
      appendUsage(dataDir, {
        at, botId, botName: botId, threadId, instanceId: "claude", driverKind: "claudeAgent",
        model: "claude-test", input: 10, output: 5, cachedInput: 4, costUsd, costSource: "reported", durationMs, trigger,
      });
    // Ada's own conversation (two turns, one job) and a routine run as Ada.
    await turn("ada-bot", "t-ada", "2026-10-14T12:00:00.000Z", 1, 2000, { kind: "user", principalId: ADA, email: "ada@example.test" });
    await turn("ada-bot", "t-ada", "2026-10-14T12:01:00.000Z", 2, 3000, { kind: "user", principalId: ADA, email: "ada@example.test" });
    await turn("ada-routine", "t-ada-r", "2026-10-14T13:00:00.000Z", 0.5, 1000, { kind: "routine", routineId: "r1", label: "Morning digest", runAsPrincipalId: ADA });
    // Bob's turns and the machine's own turn: never Ada's.
    await turn("bob-bot", "t-bob", "2026-10-14T12:00:00.000Z", 40, 9000, { kind: "user", principalId: BOB, email: "bob@example.test" });
    await turn("server-bot", "t-owner", "2026-10-14T12:00:00.000Z", 100, 5000, { kind: "owner" });
  });
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
    rmSync(dataDir, { recursive: true, force: true });
  });
  async function serve(organization = true) {
    const routes = [createUsageRoutes({ dataDir, prices: () => null, budget: () => null, currency: () => "USD", organization: () => organization })];
    const server = createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://localhost");
      const who = req.headers["x-who"] as string | undefined;
      const auth = (who === "loopback"
        ? { kind: "loopback", scopes: ["admin", "client"] }
        : { kind: "session", via: "cookie", scopes: ["client"], session: who ? { principalId: who } : {} }) as unknown as RequestAuth;
      const handled = await dispatchRoutes(routes, { req, res, url, path: url.pathname, method: req.method ?? "GET", auth, json, readBody });
      if (!handled) json(res, 404, { from: "inline" });
    });
    servers.push(server);
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return async (path: string, who?: string) => {
      const response = await fetch(`${base}${path}`, { headers: who ? { "x-who": who } : {} });
      return { status: response.status, body: await response.json() as any };
    };
  }

  it("is open to a member's client session; the whole-ledger traces stay admin", () => {
    expect(requiredScope("GET", "/api/me/usage/traces")).toBe("client");
    expect(requiredScope("GET", "/api/me/usage/traces", { orgDirectory: true })).toBe("client");
    expect(requiredScope("GET", "/api/usage/traces")).toBe("admin");
  });

  it("gives a member their own job traces only, newest first", async () => {
    const api = await serve();
    const res = await api("/api/me/usage/traces?from=2026-10-14&to=2026-10-14", ADA);
    expect(res.status).toBe(200);
    expect(res.body.jobs).toHaveLength(2);
    // newest job (the routine run as Ada) first
    expect(res.body.jobs[0].triggerKind).toBe("routine");
    expect(res.body.jobs[0].routineId).toBe("r1");
    const sorted = await api("/api/me/usage/traces?from=2026-10-14&to=2026-10-14&sort=cost&dir=desc&limit=1", ADA);
    expect(sorted.status).toBe(200);
    expect(sorted.body.jobs).toHaveLength(1);
    expect(sorted.body.jobs[0].costUsd).toBeCloseTo(3, 6);
    expect(sorted.body.total.jobs).toBe(2);
    const conversation = res.body.jobs[1];
    expect(conversation.turns).toBe(2);
    expect(conversation.durationMs).toBe(5000);
    expect(conversation.costUsd).toBeCloseTo(3, 6);
    // no other person's job, whatever it cost
    const text = JSON.stringify(res.body);
    expect(text).not.toContain("bob");
    expect(text).not.toContain(BOB);
    expect(text).not.toContain("server-bot");
    expect(res.body.total.costUsd).toBeCloseTo(3.5, 6);
  });

  it("gives Bob his own, never Ada's", async () => {
    const api = await serve();
    const res = await api("/api/me/usage/traces?from=2026-10-14&to=2026-10-14", BOB);
    expect(res.status).toBe(200);
    expect(res.body.jobs).toHaveLength(1);
    expect(JSON.stringify(res.body)).not.toContain("ada");
  });

  it("refuses a session that names nobody on an organization server", async () => {
    const api = await serve(true);
    const refused = await api("/api/me/usage/traces?from=2026-10-14&to=2026-10-14", undefined);
    expect(refused.status).toBe(403);
    expect(refused.body.jobs).toBeUndefined();
  });

  it("gives the solo owner's paired device the owner's traces", async () => {
    const api = await serve(false);
    const owner = await api("/api/me/usage/traces?from=2026-10-14&to=2026-10-14", undefined);
    expect(owner.status).toBe(200);
    expect(owner.body.jobs).toHaveLength(1);
    expect(owner.body.jobs[0].botName).toBe("server-bot");
  });

  it("checks its dates", async () => {
    const api = await serve();
    expect((await api("/api/me/usage/traces?from=2026-10-15&to=2026-10-01", ADA)).status).toBe(400);
  });
});
