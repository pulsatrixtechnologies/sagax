// Connections, logs, incidents and settings (server/org/org-admin-ops.ts) with
// faked dependencies.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { roomReadable } from "../index-leaves/roomIncidentAudience.ts";
import { notifyLogLine } from "../notify.ts";
import { describe, expect, it } from "vitest";

import { ConsoleRefusal } from "./org-admin-console.ts";
import { opsRoutes, timed, type OpsDeps, type SettingsChanges } from "./org-admin-ops.ts";
import type { ProblemRow } from "./org-problem-log.ts";
import { ServerLogRing } from "../process/server-log-ring.ts";
import { fakeConsole } from "../testing/console-context.ts";

const NOW = Date.UTC(2026, 9, 8, 12);
const problem = (id: string, kind: ProblemRow["kind"], reason: string): ProblemRow => ({
  id, at: NOW - 1000, kind, reason, botId: "b", botName: "Atlas", ownerPrincipalId: "pr_a", threadId: "t", title: "Digest", engine: "claude", detail: "429",
});

function setup(overrides: Partial<OpsDeps> = {}) {
  const saved: SettingsChanges[] = [];
  const ring = new ServerLogRing({ now: () => NOW });
  ring.push("info", "[engines] ok");
  ring.push("error", "[omb-turn] failed");
  const deps: OpsDeps = {
    connections: async () => ({ engines: [{ id: "claude", name: "Claude", installed: true, version: "2.1", orgKey: true, people: 2 }], people: [], mcpServers: [], composio: { configured: false, apps: [] }, marketplaces: [], skills: [] }),
    test: async (kind, id) => (kind === "marketplace" ? null : id === "slow" ? new Promise(() => {}) : id === "boom" ? Promise.reject(new Error("refused by host")) : { ok: id === "claude", reason: id === "claude" ? null : "no_access", label: id === "claude" ? null : "No access" }),
    logs: (input) => ring.read(input),
    roomReadable: () => "private",
    problems: () => [problem("p1", "failed", "rate_limited"), problem("p2", "refused", "no_access"), problem("p3", "stalled", "stalled")],
    settings: () => ({ org: { allowFullAccess: true }, policies: { allowedMarketplaces: null, allowedEngines: null, ownAccountsOutsideList: false, disabledModels: [], engineModels: { claude: [{ id: "m", label: "M" }] }, defaults: { engine: "claude", model: "m", approvalMode: null } }, backup: { enabled: false, schedule: null, lastAt: null, ok: null } }),
    saveSettings: (changes) => {
      if (changes.allowedEngines?.includes("ghost")) throw new ConsoleRefusal(400, "engine_not_installed", "No engine ghost.");
      saved.push(changes);
    },
    now: () => NOW,
    ...overrides,
  };
  return { saved, console: fakeConsole(opsRoutes(deps), () => NOW) };
}

describe("ops", () => {
  it("connections: admin only, the view as given", async () => {
    const { console } = setup();
    expect((await console.call("GET", "connections")).body.engines[0]).toMatchObject({ id: "claude", orgKey: true, people: 2 });
  });

  it("connections/test: timed, audited, 501 for a line that cannot be tested", async () => {
    const { console } = setup();
    const okTest = await console.call("POST", "connections/test", { body: { kind: "engine", id: "claude" } });
    expect(okTest.body).toMatchObject({ ok: true, latencyMs: expect.any(Number), reason: null, label: null });
    expect(console.records.at(-1)).toMatchObject({ category: "engine", action: "connections.test", target: { kind: "engine", id: "claude" }, after: { ok: true } });
    expect((await console.call("POST", "connections/test", { body: { kind: "engine", id: "codex", principalId: "pr_b" } })).body).toMatchObject({ ok: false, reason: "no_access" });
    expect((await console.call("POST", "connections/test", { body: { kind: "engine", id: "boom" } })).body).toMatchObject({ ok: false, reason: "error", label: "refused by host" });
    expect(await console.call("POST", "connections/test", { body: { kind: "marketplace", id: "local" } })).toMatchObject({ status: 501, body: { code: "not_implemented", reason: expect.any(String) } });
    expect((await console.call("POST", "connections/test", { body: { kind: "dns", id: "x" } })).status).toBe(400);
  });

  it("a test that never answers times out", async () => {
    const started = Date.now();
    const got = await timed(() => new Promise((resolve) => setTimeout(() => resolve({ ok: true, reason: null, label: null }), 5)));
    expect(got.result).toEqual({ ok: true, reason: null, label: null });
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("logs apply current room membership before paging, including after a restart", async () => {
    const dir = mkdtempSync(join(tmpdir(), "log-audience-"));
    try {
      const original = new ServerLogRing({ now: () => 1 });
      original.persistTo(dir);
      const trace = (threadId: string) => notifyLogLine({ kind: "question", botId: "atlas", threadId }, {}, true);
      original.push("info", "[engines] ready");
      original.push("info", trace("private"));
      original.push("info", trace("room"));
      original.flush();
      const ring = new ServerLogRing();
      ring.persistTo(dir);
      ring.push("warn", "[notice] room: atlas");
      ring.push("info", trace("deleted"));
      ring.push("info", trace(""));
      ring.push("info", "[notify] kind=question bot=atlas");
      // Restored and new rows use the same filter before choosing the cursor.
      ring.push("warn", "push: rate limited (question thread room)");
      ring.push("info", "memory upkeep: noticed 1 fact(s) for MEMORY.md, 0 for topic files and 0 for About me: Atlas (atlas) from room");
      ring.flush();
      const members = new Set(["pr_reader"]);
      const host = {
        store: {
          group: (id: string) => id === "g-1" ? { id } : undefined,
          groupByThread: (id: string) => id === "room" ? { id } : undefined,
          botByThread: (id: string) => id === "private" ? { id: "atlas" } : undefined,
        },
        groupVisible: (_group: unknown, person: string) => members.has(person),
      };
      const { console } = setup({
        logs: input => ring.read(input),
        botsOwnedBy: person => person === "pr_owner" ? ["atlas"] : [],
        roomReadable: (id, person, probing) => roomReadable(host, id, person, probing),
      });
      const page = async (principalId: string, ownOnly = false, query = "") =>
        (await console.call("GET", "logs" + query, { principalId, ownOnly, role: ownOnly ? "employee" : "admin" })).body;
      const ids = (body: { lines: { seq: number }[] }) => body.lines.map(line => line.seq);
      expect(ids(await page("pr_admin"))).toEqual([2, 1]);
      expect(ids(await page("pr_owner", true))).toEqual([2]);
      expect(ids(await page("pr_reader", true))).toEqual([9, 8, 4, 3]);
      expect(ids(await page("pr_reader"))).toEqual([9, 8, 4, 3, 2, 1]);
      expect((await page("pr_admin", false, "?limit=1")).next).toBe(2);
      expect((await page("pr_owner", true, "?limit=1")).next).toBeNull();
      members.clear();
      expect(ids(await page("pr_reader"))).toEqual([2, 1]);
      expect(ring.read({ limit: 20 }).lines).toHaveLength(9);
      // A room id alone must use live membership even when the line names an owned bot.
      ring.push("warn", "atlas failed at /groups/g-1");
      expect(ids(await page("pr_admin"))).not.toContain(10);
      expect(ids(await page("pr_owner", true))).not.toContain(10);
      members.add("pr_reader");
      expect(ids(await page("pr_reader"))).toContain(10);
      ring.flush();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("logs: level filter, limit, cursor", async () => {
    const { console } = setup();
    const all = await console.call("GET", "logs");
    expect(all.body.lines.map((line: { area: string }) => line.area)).toEqual(["omb-turn", "engines"]);
    expect((await console.call("GET", "logs?level=error")).body.lines).toHaveLength(1);
    const first = await console.call("GET", "logs?limit=1");
    expect((await console.call("GET", `logs?limit=1&before=${first.body.next}`)).body.lines[0].area).toBe("engines");
    for (const query of ["level=debug", "limit=0", "limit=501", "before=x"]) expect((await console.call("GET", `logs?${query}`)).status).toBe(400);
  });

  it("incidents: failures only, readable, filtered by kind", async () => {
    const { console } = setup();
    const all = await console.call("GET", "incidents", { locale: "fr" });
    expect(all.body.items.map((item: { id: string }) => item.id)).toEqual(["p1", "p3"]);
    expect(all.body.items[0]).toMatchObject({ kind: "failed", bot: { id: "b", name: "Atlas" }, reason: "rate_limited", label: "Le fournisseur limite le débit", threadId: "t", title: "Digest" });
    expect((await console.call("GET", "incidents?kind=stalled")).body.items.map((item: { id: string }) => item.id)).toEqual(["p3"]);
    expect((await console.call("GET", "incidents?kind=refused")).status).toBe(400);
  });

  it("checks legacy incidents against the room before applying private grants", async () => {
    const legacy = (threadId: string | null, personPrincipalId?: string): ProblemRow => ({
      ...problem(threadId ?? "missing", "failed", "rate_limited"), threadId, personPrincipalId,
    });
    const { console } = setup({
      problems: () => [
        legacy("room", "pr_a"), legacy("older-room"), legacy("deleted", "pr_a"), legacy(null, "pr_a"),
        legacy("private", "pr_a"), legacy("shared", "pr_b"), legacy("older-private"),
      ],
      botsOwnedBy: id => id === "pr_a" ? ["b"] : [],
      roomReadable: (thread, person) => {
        if (thread === "deleted") return false;
        return thread.endsWith("room") ? person === "pr_reader" : "private";
      },
    });
    const ids = async (principalId: string, ownOnly: boolean) => {
      const response = await console.call("GET", "incidents", { principalId, ownOnly, role: ownOnly ? "employee" : "admin" });
      return response.body.items.map((item: { id: string }) => item.id);
    };
    expect(await ids("pr_admin", false)).toEqual(["private", "shared", "older-private"]);
    expect(await ids("pr_a", true)).toEqual(["private"]);
    expect(await ids("pr_reader", true)).toEqual(["room", "older-room"]);
  });

  it("room reports stay with their audience even when the outside owner is an administrator", async () => {
    const { console } = setup({
      problems: () => [{
        ...problem("room", "failed", "rate_limited"), ownerPrincipalId: "pr_ada", botId: "shared",
        roomAudience: ["pr_beck", "pr_former"], title: "Moon harbor", threadId: "t-room", detail: "room excerpt",
      }],
      roomReadable: (thread, person) => thread === "t-room" && person === "pr_beck",
      botsOwnedBy: (id) => id === "pr_ada" ? ["shared"] : [],
    });
    for (const ownOnly of [true, false]) {
      const response = await console.call("GET", "incidents", { principalId: "pr_ada", ownOnly });
      expect(response.body.items).toEqual([]);
      expect(JSON.stringify(response.body)).not.toMatch(/Moon harbor|t-room|room excerpt/);
    }
    expect((await console.call("GET", "incidents", { principalId: "pr_former" })).body.items).toEqual([]);
    const reader = await console.call("GET", "incidents", { principalId: "pr_beck", ownOnly: true, role: "employee" });
    expect(reader.body.items).toMatchObject([{ threadId: "t-room", title: "Moon harbor" }]);
  });

  it("an administrator who reads the room still needs to be a recipient", async () => {
    const { console } = setup({
      problems: () => ["pr_beck", "pr_admin"].map(person => ({
        ...problem(person, "failed", "rate_limited"), roomAudience: [person], threadId: "t-room",
      })),
      roomReadable: () => true,
    });
    const response = await console.call("GET", "incidents", { principalId: "pr_admin", ownOnly: false });
    expect(response.body.items.map((item: { id: string }) => item.id)).toEqual(["pr_admin"]);
  });

  it("incidents of a shared bot: a member reads only the rows of their own conversations, an administrator reads all (D-20261210-003)", async () => {
    // One bot of pr_ada's shared with pr_beck, one bot of pr_beck's own. Each row records whose conversation it is;
    // the last row of the shared bot was written before that, and names no one.
    const row = (id: string, botId: string, owner: string, person: string | undefined, threadId: string, title: string): ProblemRow => ({
      ...problem(id, "failed", "rate_limited"), botId, botName: botId === "shared" ? "Shared" : "Helper", ownerPrincipalId: owner, threadId, title,
      ...(person ? { personPrincipalId: person } : {}),
    });
    const { console } = setup({
      problems: () => [
        row("ada-row", "shared", "pr_ada", "pr_ada", "t-ada", "Lighthouse lamps"),
        row("beck-row", "shared", "pr_ada", "pr_beck", "t-beck", "Harbor survey"),
        row("old-row", "shared", "pr_ada", undefined, "t-old", "Tide tables"),
        row("beck-own", "helper", "pr_beck", "pr_beck", "t-helper", "Pier lights"),
      ],
      botsOwnedBy: (principalId) => (principalId === "pr_ada" ? ["shared"] : principalId === "pr_beck" ? ["helper"] : []),
    });
    const items = async (input: { principalId?: string; ownOnly?: boolean; role?: "employee" }, query = "") =>
      (await console.call("GET", `incidents${query}`, input)).body.items as Array<{ id: string; threadId: string; title: string }>;
    // the owner of the shared bot: their own conversation only; nothing of the other person's, title and thread id included
    const ada = await items({ principalId: "pr_ada", ownOnly: true, role: "employee" });
    expect(ada.map((item) => [item.id, item.threadId, item.title])).toEqual([["ada-row", "t-ada", "Lighthouse lamps"]]);
    expect(JSON.stringify(ada)).not.toMatch(/t-beck|Harbor survey|t-old|Tide tables/);
    expect(await items({ principalId: "pr_ada", ownOnly: true, role: "employee" }, "?q=harbor")).toEqual([]);
    // the person the bot is shared with: the page is open to them for their own bot only, and there they read theirs
    const beck = await items({ principalId: "pr_beck", ownOnly: true, role: "employee" });
    expect(beck.map((item) => [item.id, item.threadId, item.title])).toEqual([["beck-own", "t-helper", "Pier lights"]]);
    // the administrator: every row, as before, the one that names no person included
    expect((await items({ principalId: "pr_admin" })).map((item) => [item.id, item.threadId, item.title])).toEqual([
      ["ada-row", "t-ada", "Lighthouse lamps"], ["beck-row", "t-beck", "Harbor survey"], ["old-row", "t-old", "Tide tables"], ["beck-own", "t-helper", "Pier lights"],
    ]);
  });

  it("settings: the shape, strict changes, refusals", async () => {
    const { console, saved } = setup();
    expect((await console.call("GET", "settings")).body).toMatchObject({ policies: { allowedEngines: null, defaults: { engine: "claude" } }, backup: { enabled: false } });
    const posted = await console.call("POST", "settings", { body: { allowFullAccess: false, memberEnvironmentAutonomy: false, memberAutoApproval: false, allowVaultExport: false, allowedEngines: ["claude"], defaults: { approvalMode: "ask" }, pluginMarketplaces: { mode: "list", allow: ["acme/plugins"] }, interimAttachDays: 0 } });
    expect(posted.status).toBe(200);
    expect(saved.at(-1)).toEqual({ allowFullAccess: false, memberEnvironmentAutonomy: false, memberAutoApproval: false, allowVaultExport: false, allowedEngines: ["claude"], defaults: { approvalMode: "ask" }, pluginMarketplaces: { mode: "list", allow: ["acme/plugins"] }, interimAttachDays: 0 });
    for (const body of [{}, { other: 1 }, { allowFullAccess: "no" }, { memberEnvironmentAutonomy: "yes" }, { memberAutoApproval: "yes" }, { memberAutoApproval: null }, { allowVaultExport: "no" }, { allowVaultExport: null }, { allowedEngines: ["bad id!"] }, { defaults: { approvalMode: "maybe" } }, { interimAttachDays: 91 }, { pluginMarketplaces: { mode: "some" } }]) {
      expect((await console.call("POST", "settings", { body })).status).toBe(400);
    }
    expect((await console.call("POST", "settings", { body: { allowedEngines: ["ghost"] } })).body).toMatchObject({ code: "engine_not_installed" });
    // 2026-10-30: own accounts outside the list, a boolean
    expect((await console.call("POST", "settings", { body: { ownAccountsOutsideList: true } })).status).toBe(200);
    expect(saved.at(-1)).toEqual({ ownAccountsOutsideList: true });
    expect((await console.call("POST", "settings", { body: { ownAccountsOutsideList: "yes" } })).status).toBe(400);
    // 2026-10-30 (lot 2): models off one by one, `<engine>/<model>`
    expect((await console.call("POST", "settings", { body: { disabledModels: ["claude/opus", "claude/opus", "openrouter/vendor/model"] } })).status).toBe(200);
    expect(saved.at(-1)).toEqual({ disabledModels: ["claude/opus", "openrouter/vendor/model"] });
    expect((await console.call("POST", "settings", { body: { disabledModels: ["no-slash"] } })).status).toBe(400);
  });
});
