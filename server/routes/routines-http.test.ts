import type { ServerResponse } from "node:http";
import { describe, expect, it, vi } from "vitest";

import type { RequestAuth } from "../auth/request-auth.ts";
import {
  createRoutinesHttpRoutes,
  type RoutinesHttpDeps,
} from "./routines-http.ts";
import type { RouteContext } from "./table.ts";
import { PASS } from "./table.ts";

const member: RequestAuth = {
  kind: "session",
  via: "cookie",
  scopes: ["client"],
  session: {
    id: "s1",
    label: "web",
    scopes: ["client"],
    createdAt: 0,
    expiresAt: 0,
    lastUsedAt: 0,
    principalId: "pr_member",
  } as never,
};

const routine = {
  id: "r1",
  botId: "b1",
  name: "Morning",
  schedule: { kind: "cron" as const, expr: "0 9 * * *" },
};

function deps(over: Partial<RoutinesHttpDeps> = {}): RoutinesHttpDeps {
  return {
    listRoutines: () => [routine as never],
    listRuns: () => [],
    listFolders: () => ({ b1: ["General"] }),
    create: () => routine as never,
    wakeHold: () => ({ hold: false }),
    runNow: () => ({ id: "run1", routineId: "r1", botId: "b1", routineName: "Morning" } as never),
    runStanding: () => null,
    markAllSeen: () => [],
    clearRuns: () => [],
    cancelRun: async () => ({ id: "run1" } as never),
    markSeen: () => ({ id: "run1" } as never),
    routineBotId: (id) => (id === "r1" ? "b1" : undefined),
    inFlightRun: () => undefined,
    visible: () => ({ everything: true, bot: () => true, group: () => true }),
    viewerId: () => "pr_member",
    scopeCaller: () => ({ admin: false, viewTeam: false, viewAll: false, teamIds: [] }),
    scopeDeps: () => ({
      mine: () => true,
      facts: () => ({
        ownerId: "pr_owner",
        ownerName: "Owner",
        teamIds: [],
        bot: { id: "b1", name: "Ada" },
      }),
      canRun: () => true,
      canEdit: () => true,
      wire: (r: unknown) => r as object,
      teamName: () => undefined,
    }),
    needsRun: () => false,
    needsRunBody: NEEDS_RUN,
    hiddenTarget: () => null,
    resultsRefusal: () => null,
    runAsChoice: () => ({}),
    actorKey: () => "actor",
    nobodyKey: () => "nobody",
    withWriter: (_w, work) => work(),
    routineActor: () => ({ actorPrincipalId: "pr_member" }),
    isTriggerSchedule: () => false,
    bindOwnedTrigger: () => undefined,
    auditRunAs: () => undefined,
    onWire: (r) => r,
    mayRunNow: () => true,
    receiptFacts: () => ({ botName: "Ada", reportsTo: "chat" }),
    auditRunNow: () => undefined,
    routineVisible: () => true,
    routineSeenBy: () => true,
    runAsChooser: () => ({ principalId: "pr_member", admin: false, manager: false, managedTeamIds: [] }),
    runAsPeople: () => [],
    bot: (id) => (id === "b1" ? { id: "b1", ownerUserId: "pr_owner" } : null),
    botOwner: () => "pr_owner",
    principalMayRun: () => true,
    consentActive: () => false,
    principalName: () => ({ name: "Ada", login: "ada" }),
    patchAs: () => ({ status: 200, body: { routine } }),
    deleteAs: () => ({ status: 200, body: { ok: true } }),
    mayCancel: () => true,
    auditCleared: () => undefined,
    effectiveRunAs: () => "pr_member",
    ...over,
  };
}

const NEEDS_RUN = { error: "you need the right to run this bot's routines", code: "needs_run" } as const;

function call(
  route: ReturnType<typeof createRoutinesHttpRoutes>,
  over: Partial<RouteContext> & { body?: unknown; search?: string } = {},
) {
  const sent: Array<{ status: number; body: unknown }> = [];
  const { body, search, ...rest } = over;
  const path = rest.path ?? "/api/routines";
  const ctx: RouteContext = {
    req: { headers: {} } as RouteContext["req"],
    res: { setHeader: () => undefined } as unknown as ServerResponse,
    url: new URL(`http://local${path}${search ?? ""}`),
    path,
    method: rest.method ?? "GET",
    auth: rest.auth ?? member,
    json: ((_res, status, out) => {
      sent.push({ status, body: out });
    }) as RouteContext["json"],
    readBody: async () => body ?? {},
    ...rest,
  };
  return { ctx, sent, run: () => route(ctx) };
}

describe("routine effort HTTP", () => {
  it("passes effort through POST and preserves a null reset through PATCH", async () => {
    const create = vi.fn((_body: unknown) => routine as never);
    const patchAs = vi.fn((_auth: unknown, _req: unknown, _id: string, _body: unknown) => ({ status: 200, body: { routine } }));
    const route = createRoutinesHttpRoutes(deps({ create, patchAs }));
    const created = call(route, { method: "POST", body: { botId: "b1", model: "fast", effort: "low" } });
    await created.run();
    expect(created.sent[0]?.status).toBe(201);
    expect(create.mock.calls[0]?.[0]).toMatchObject({ model: "fast", effort: "low" });
    const changed = call(route, { path: "/api/routines/r1", method: "PATCH", body: { effort: null } });
    await changed.run();
    expect(changed.sent[0]?.status).toBe(200);
    expect(patchAs.mock.calls[0]?.[3]).toEqual({ effort: null });
  });
});

describe("a routine a person's AI client makes on the route", () => {
  it("is written as out of the app and answers the line once; the person's own, the console's and a copy's are not", async () => {
    for (const [through, outside] of [["client", { through: "client" }], [undefined, undefined], ["console", undefined], ["copy", undefined]] as const) {
      const create = vi.fn((_body: unknown, _request: unknown, _meta: unknown) => routine as never);
      const route = createRoutinesHttpRoutes(deps({ create, routineActor: () => ({ actorPrincipalId: "pr_member", ...(through ? { through } : {}) }), withheldNotice: (_auth, id) => through === "client" && id === "r1" ? "the line" : undefined }));
      const { sent, run } = call(route, { method: "POST", body: { botId: "b1" } });
      await run();
      expect((create.mock.calls[0]![2] as { outside?: unknown }).outside, String(through)).toEqual(outside);
      expect((sent[0]!.body as { notice?: string }).notice, String(through)).toBe(outside ? "the line" : undefined);
    }
  });
});

describe("routine readiness HTTP", () => {
  it("keeps the run-as options route ahead of generic routine detail", async () => {
    const route = createRoutinesHttpRoutes(deps());
    const request = call(route, { path: "/api/routines/run-as-options", search: "?botId=b1" });
    await request.run();
    expect(request.sent[0]?.status).toBe(200);
  });
  it("checks with Run now rights without creating a run, and returns the last readiness on detail", async () => {
    const answer = { ok: false, checks: [{ kind: "skills", ok: false, code: "skill_missing", params: { skill: "inbox-review" }, line: "Missing skill. Assign it." }], checkedAt: 123 } as const;
    const check = vi.fn(async () => ({ ...answer, checks: [...answer.checks] }));
    const runNow = vi.fn();
    const route = createRoutinesHttpRoutes(deps({ check, runNow, listRuns: () => [{ routineId: "r1", createdAt: 1, readiness: answer.checks }] as never }));
    const request = call(route, { path: "/api/routines/r1/check", method: "POST" });
    await request.run();
    expect(request.sent[0]).toEqual({ status: 200, body: answer });
    expect(check).toHaveBeenCalledTimes(1); expect(runNow).not.toHaveBeenCalled();
    const bridge = call(route, { path: "/api/routines/r1/run", method: "POST", body: { action: "check" } }); await bridge.run();
    expect(bridge.sent[0]).toEqual({ status: 200, body: answer }); expect(runNow).not.toHaveBeenCalled();
    const detail = call(route, { path: "/api/routines/r1" }); await detail.run();
    expect(detail.sent[0]?.body).toMatchObject({ readiness: answer.checks, lastRun: { readiness: answer.checks } });
  });
  // #3581: "Details" opens the run window with the whole report, never the
  // 2,000 characters the run's record keeps; another person's run stays redacted.
  it("gives the whole report on the single-run read, and only there", async () => {
    const whole = `${"Line of the report. ".repeat(200)}Closing line.`;
    const listed = [{ id: "run9", routineId: "r1", botId: "b1", createdAt: 1, status: "completed", output: whole.slice(0, 2_000) }] as never;
    const fullReport = vi.fn(() => whole);
    const route = createRoutinesHttpRoutes(deps({ listRuns: () => listed, fullReport }));
    const one = call(route, { search: "?run=run9" }); await one.run();
    expect((one.sent[0]?.body as { runs: Array<{ report?: string }> } | undefined)?.runs[0]?.report).toBe(whole);
    const window = call(route, { search: "?since=0" }); await window.run();
    expect((window.sent[0]?.body as { runs: Array<{ report?: string }> } | undefined)?.runs[0]?.report).toBeUndefined();
    const base = deps();
    const foreign = createRoutinesHttpRoutes(deps({ listRuns: () => listed, fullReport, scopeDeps: (...args) => ({ ...base.scopeDeps(...args), mine: () => false }) }));
    const hidden = call(foreign, { search: "?run=run9" }); await hidden.run();
    expect(JSON.stringify(hidden.sent[0]?.body)).not.toContain("Closing line.");
  });
  it("withholds another person's latest readiness and output on detail", async () => {
    const base = deps();
    const route = createRoutinesHttpRoutes(deps({ listRuns: () => [{ routineId: "r1", createdAt: 1, output: "private report", readiness: [{ code: "mcp_missing" }] }] as never,
      scopeDeps: (...args) => ({ ...base.scopeDeps(...args), mine: () => false }) }));
    const request = call(route, { path: "/api/routines/r1" }); await request.run();
    expect(request.sent[0]?.body).toMatchObject({ lastRun: { redacted: true } });
    expect((request.sent[0]?.body as { readiness?: unknown } | undefined)?.readiness).toBeUndefined();
    expect(JSON.stringify(request.sent[0]?.body)).not.toContain("private report");
  });
  it("refuses missing run rights, a foreign routine, and a hidden target", async () => {
    for (const over of [{ needsRun: () => true }, { mayRunNow: () => false }, { routineVisible: () => false }]) {
      const check = vi.fn();
      const route = createRoutinesHttpRoutes(deps({ ...over, check }));
      const request = call(route, { path: "/api/routines/r1/check", method: "POST" }); await request.run();
      expect(request.sent[0]?.status).toBe(over.routineVisible ? 404 : 403);
      expect(check).not.toHaveBeenCalled();
    }
  });
});

describe("createRoutinesHttpRoutes", () => {
  it("PASS for foreign paths", async () => {
    const route = createRoutinesHttpRoutes(deps());
    expect(await route(call(route, { path: "/api/webhooks" }).ctx)).toBe(PASS);
    expect(await route(call(route, { path: "/api/calendar-calls" }).ctx)).toBe(PASS);
    expect(await route(call(route, { path: "/api/bots" }).ctx)).toBe(PASS);
    expect(await route(call(route, { path: "/api/routines/bulk", method: "POST" }).ctx)).toBe(PASS);
  });

  it("GET /api/routines refuses a forbidden scope", async () => {
    const route = createRoutinesHttpRoutes(deps());
    const { sent, run } = call(route, { path: "/api/routines", search: "?scope=all" });
    await run();
    expect(sent[0]?.status).toBe(403);
    expect(sent[0]?.body).toMatchObject({ code: "routine_scope_not_allowed" });
  });

  // #7933 review: the place the routine's pages read rides the listing and
  // the detail read, resolved by the server (no device name).
  it("GET /api/routines carries the server-resolved place with each routine", async () => {
    const place = { token: "cloud", place: "cloud" as const, name: null, used: true, reason: null };
    const route = createRoutinesHttpRoutes(deps({
      runPlace: () => place,
      scopeDeps: () => ({
        mine: () => true,
        facts: () => ({ ownerId: "pr_owner", ownerName: "Owner", teamIds: [], bot: { id: "b1", name: "Ada" } }),
        canRun: () => true,
        canEdit: () => true,
        wire: (r: unknown) => r as object,
        teamName: () => undefined,
      }),
    }));
    const listing = call(route, { path: "/api/routines" });
    await listing.run();
    expect(listing.sent[0]?.body).toMatchObject({ routines: [{ id: "r1", runPlace: place }] });
    const detail = call(route, { path: "/api/routines/r1" });
    await detail.run();
    expect(detail.sent[0]?.body).toMatchObject({ routine: { id: "r1", runPlace: place } });
  });

  it("scopes bots with folders but no routines by owner and team", async () => {
    const route = createRoutinesHttpRoutes(deps({ listRoutines: () => [],
      scopeCaller: () => ({ admin: false, viewTeam: true, viewAll: false, teamIds: ["t1"] }) }));
    for (const [search, expected] of [["?ownerId=pr_owner", ["b1"]], ["?ownerId=pr_other", []],
      ["?scope=team", ["b1"]], ["?scope=team&teamId=t1", []]] as const) {
      const { sent, run } = call(route, { path: "/api/routines", search });
      await run();
      expect(sent[0]?.body).toMatchObject({ triggerBotIds: expected });
    }
  });

  it("lists the bots whose triggers sit in no folder, never one the viewer cannot see", async () => {
    const route = createRoutinesHttpRoutes(deps({ listRoutines: () => [], listFolders: () => ({}), triggerBots: () => ["b1", "hidden"],
      visible: () => ({ everything: false, bot: (id: unknown) => id === "b1", group: () => false }) }));
    const { sent, run } = call(route, { path: "/api/routines", search: "?ownerId=pr_owner" });
    await run();
    expect(sent[0]?.body).toMatchObject({ triggerBotIds: ["b1"] });
  });

  it("GET /api/routines happy path returns listing and folders", async () => {
    const route = createRoutinesHttpRoutes(deps());
    const { sent, run } = call(route, { path: "/api/routines" });
    await run();
    expect(sent[0]?.status).toBe(200);
    expect(sent[0]?.body).toMatchObject({
      routines: [routine],
      folders: { b1: ["General"] },
    });
  });

  it("serves scheduler dates and action permissions only for a visible routine", async () => {
    const first = Date.UTC(2090, 0, 2, 14);
    const saved = { ...routine, enabled: true, nextRunAt: first, schedule: { type: "cron", expression: "0 9 * * *", timeZone: "America/Toronto" } };
    const listRoutines = () => [saved as ReturnType<RoutinesHttpDeps["listRoutines"]>[number]];
    const scope = deps().scopeDeps(member, { everything: true, bot: () => true, group: () => true }, undefined);
    const query = { path: "/api/routines/r1", search: "?schedule=1&lang=fr" };
    const read = createRoutinesHttpRoutes(deps({ listRoutines, scopeDeps: () => ({ ...scope, canEdit: () => false }) }));
    const available = call(read, query);
    await available.run();
    expect(available.sent[0]).toMatchObject({ status: 200, body: {
      routine: { id: "r1", canEdit: false, canRun: true },
      dates: [first, first + 86_400_000, first + 2 * 86_400_000],
      timeZone: "America/Toronto",
    } });
    const hidden = createRoutinesHttpRoutes(deps({ listRoutines, routineSeenBy: () => false }));
    const refused = call(hidden, query);
    await refused.run();
    expect(refused.sent[0]).toEqual({ status: 404, body: { error: "no such routine" } });
  });

  it("POST /api/routines refuses without run right", async () => {
    const route = createRoutinesHttpRoutes(deps({ needsRun: () => true }));
    const { sent, run } = call(route, { path: "/api/routines", method: "POST", body: { botId: "b1" } });
    await run();
    expect(sent[0]).toEqual({ status: 403, body: NEEDS_RUN });
  });

  // #2622: the owner may turn off "collaborators can create routines".
  it("POST /api/routines refuses a collaborator when the owner turned it off", async () => {
    const create = vi.fn(() => routine as never);
    const refusal = { error: "the owner of this bot does not let collaborators create routines", code: "collaborators_cannot_create_routines" };
    const route = createRoutinesHttpRoutes(deps({ create, createRefused: (_auth, botId) => (botId === "b1" ? refusal : null) }));
    const { sent, run } = call(route, { path: "/api/routines", method: "POST", body: { botId: "b1" } });
    await run();
    expect(sent[0]).toEqual({ status: 403, body: refusal });
    expect(create).not.toHaveBeenCalled();
  });

  it("POST /api/routines creates and returns 201", async () => {
    const create = vi.fn(() => routine as never);
    const route = createRoutinesHttpRoutes(deps({ create }));
    const { sent, run } = call(route, { path: "/api/routines", method: "POST", body: { botId: "b1", name: "Morning" } });
    await run();
    expect(create).toHaveBeenCalled();
    expect(sent[0]?.status).toBe(201);
    expect(sent[0]?.body).toMatchObject({ routine });
  });

  it("POST /api/routines/:id/run refuses without run-now right", async () => {
    const route = createRoutinesHttpRoutes(deps({ mayRunNow: () => false }));
    const { sent, run } = call(route, { path: "/api/routines/r1/run", method: "POST" });
    await run();
    expect(sent[0]?.status).toBe(403);
    expect(sent[0]?.body).toMatchObject({ code: "run_now_not_allowed" });
  });

  it("POST /api/routines/:id/run happy path", async () => {
    const route = createRoutinesHttpRoutes(deps());
    const { sent, run } = call(route, { path: "/api/routines/r1/run", method: "POST" });
    await run();
    expect(sent[0]?.status).toBe(201);
    expect(sent[0]?.body).toMatchObject({ run: { id: "run1" }, message: expect.any(String) });
  });

  it("PATCH /api/routines/:id relays patchAs", async () => {
    const patchAs = vi.fn(() => ({ status: 200, body: { routine } }));
    const route = createRoutinesHttpRoutes(deps({ patchAs }));
    const { sent, run } = call(route, { path: "/api/routines/r1", method: "PATCH", body: { enabled: false } });
    await run();
    expect(patchAs).toHaveBeenCalled();
    expect(sent[0]).toEqual({ status: 200, body: { routine } });
  });

  it("DELETE /api/routines/:id relays deleteAs refusal", async () => {
    const route = createRoutinesHttpRoutes(deps({
      deleteAs: () => ({ status: 403, body: NEEDS_RUN }),
    }));
    const { sent, run } = call(route, { path: "/api/routines/r1", method: "DELETE" });
    await run();
    expect(sent[0]).toEqual({ status: 403, body: NEEDS_RUN });
  });

  it("POST /api/routine-runs/:id/cancel refuses without cancel right", async () => {
    const route = createRoutinesHttpRoutes(deps({
      listRuns: () => [{ id: "run1", botId: "b1", routineId: "r1" } as never],
      mayCancel: () => false,
    }));
    const { sent, run } = call(route, { path: "/api/routine-runs/run1/cancel", method: "POST" });
    await run();
    expect(sent[0]?.status).toBe(403);
    expect(sent[0]?.body).toMatchObject({ code: "run_now_not_allowed" });
  });

  it("GET /api/routines/wake returns wake hold", async () => {
    const route = createRoutinesHttpRoutes(deps({ wakeHold: () => ({ hold: true, reason: "running" }) }));
    const { sent, run } = call(route, { path: "/api/routines/wake" });
    await run();
    expect(sent[0]).toEqual({ status: 200, body: { hold: true, reason: "running" } });
  });
});

it("lets only the owner invite and revoke a runner without granting the bot or changing run-as", async () => {
  const shared = new Set<string>();
  let viewer = "pr_member";
  const target = { ...routine, runAs: "pr_owner", prompt: "Private instruction" };
  const runNow = vi.fn(() => ({ id: "result", routineId: "r1", botId: "b1", prompt: "Private instruction" } as never));
  const route = createRoutinesHttpRoutes(deps({
    shares: {
      list: () => [...shared],
      change: (_id, _owner, id, grant) => { if (grant) shared.add(id); else shared.delete(id); },
    },
    viewerId: () => viewer,
    runAsPeople: () => [{ principalId: "pr_member", name: "Fern", disabled: false }],
    listRoutines: () => [target as never],
    listRuns: () => [{ id: "result", botId: "b1", routineId: "r1", output: "Ready", prompt: "Private instruction", threadId: "private" }] as never,
    scopeDeps: (...args) => ({ ...deps().scopeDeps(...args), mine: () => false, canRun: () => false, canEdit: () => false }),
    needsRun: () => true, mayRunNow: () => false, runNow,
  }));
  async function request(path: string, method: string, body?: unknown) {
    if (member.kind !== "session") throw new Error("Expected a session");
    const c = call(route, { path, method, body, auth: { ...member, session: { ...member.session, principalId: viewer } } });
    await c.run();
    return c.sent[0]!;
  }
  const share = (grant: boolean) => request("/api/routines/r1", "PATCH", { share: { principalId: "pr_member", grant } });
  expect((await share(true)).status).toBe(403);
  viewer = "pr_owner";
  expect((await share(true)).status).toBe(200);
  viewer = "pr_member";
  const list = await request("/api/routines", "GET");
  expect(list.body).toMatchObject({ routines: [{ canRun: true, canEdit: false, owner: { id: "pr_owner" } }], runs: [{ output: "Ready" }] });
  expect(JSON.stringify(list.body)).not.toContain("Private instruction");
  expect(JSON.stringify(list.body)).not.toContain("private");
  expect((await request("/api/routines/r1/run", "POST", { check: true })).status).toBe(403);
  const launched = await request("/api/routines/r1/run", "POST");
  expect(launched.status).toBe(201);
  expect(JSON.stringify(launched.body)).not.toContain("Private instruction");
  expect(target.runAs).toBe("pr_owner");
  viewer = "pr_owner";
  expect((await share(false)).status).toBe(200);
  viewer = "pr_member";
  expect((await request("/api/routines/r1/run", "POST")).status).toBe(403);
  expect((await request("/api/routines", "GET")).body).toMatchObject({ routines: [], runs: [] });
  expect(runNow).toHaveBeenCalledTimes(1);
});

// A shared summary has no thread id. Only an authorized detail read can use the original run to recover the missing tail.
it("loads an invitee's complete report without exposing the private run", async () => {
  const report = "a".repeat(2_000) + "Closing line.";
  const raw = { id: "detail", routineId: "r1", botId: "b1", status: "completed", output: report.slice(0, 2_000),
    threadId: "private-thread", prompt: "private-prompt", completionNotes: "private-note", report: "private-stale" };
  const fullReport = vi.fn((run: { threadId?: string }) => run.threadId === raw.threadId ? report : undefined);
  let invited = true;
  const route = createRoutinesHttpRoutes(deps({
    listRuns: () => [raw as never], fullReport,
    shares: { list: () => invited ? ["pr_member"] : [], change: vi.fn() },
    scopeCaller: () => ({ admin: false, viewTeam: false, viewAll: true, teamIds: [] }),
    scopeDeps: (...args) => ({ ...deps().scopeDeps(...args), mine: () => false }),
  }));
  async function read(search: string) {
    const request = call(route, { search });
    await request.run();
    return request.sent[0]?.body;
  }
  const listing = await read("?since=0");
  expect(listing).toMatchObject({ runs: [{ output: raw.output }] });
  expect(JSON.stringify(listing)).not.toContain("private-");
  expect(fullReport).not.toHaveBeenCalled();
  const detail = await read("?run=detail");
  expect(detail).toMatchObject({ runs: [{ output: raw.output, report }] });
  expect(JSON.stringify(detail)).not.toContain("private-");
  invited = false;
  const revoked = await read("?scope=all&run=detail");
  expect(revoked).toMatchObject({ runs: [{ redacted: true }] });
  expect(JSON.stringify(revoked)).not.toContain(raw.output);
  expect(JSON.stringify(revoked)).not.toContain("private-");
  expect(fullReport).toHaveBeenCalledTimes(1);
});
