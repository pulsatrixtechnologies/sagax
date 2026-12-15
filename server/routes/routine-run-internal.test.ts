import type { ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { InternalRouteContext } from "./internal-route.ts";
import { createRoutineRunInternalRoutes, routineRunInFlightRefusal, routineRunNowAllowed, routineRunReceipt } from "./routine-run-internal.ts";
import { createRoutineCitedPathWarnings } from "../routines/routine-cited-paths-place.ts";
import { PASS } from "./table.ts";

type R = { id: string; botId: string; runAs?: string; name?: string; prompt?: string };
const OWNER = "pr_owner";
const RUN_AS = "pr_runas";
const ADMIN = "pr_admin";
const STRANGER = "pr_stranger";

/** An organization server whose rule is the one POST /api/routines/:id/run applies. */
type Warning = { code: string; path: string; line: number; message: string };
function setup(speaker: string | undefined, over: { organization?: boolean; inFlight?: boolean; personTurn?: boolean; missingPaths?: (routine: R, speaker: string | undefined) => Warning[] | Promise<Warning[]> } = {}) {
  const runs: string[] = [];
  const startedBy: Array<string | undefined> = [];
  const audits: Array<{ routine: string; run: string; by: string | undefined }> = [];
  const routines: R[] = [{ id: "r1", botId: "bot-1", runAs: RUN_AS, name: "Overdue invoices", prompt: "Run /srv/wren/in.csv every morning." }, { id: "r2", botId: "bot-other" }];
  const route = createRoutineRunInternalRoutes<R, { id: string }>({
    ownsThread: (botId, threadId) => botId === "bot-1" && threadId === "t-1",
    routines: () => routines,
    speaker: () => speaker,
    personTurn: () => over.personTurn ?? true,
    mayRunNow: (principalId, routine) => routineRunNowAllowed({
      organization: over.organization ?? true,
      person: true,
      ...(principalId ? { principalId } : {}),
      admin: principalId === ADMIN,
      botOwner: OWNER,
      ...(routine.runAs ? { runAs: routine.runAs } : {}),
    }),
    check: async () => ({ ok: true, checks: [], checkedAt: 123 }),
    ...(over.missingPaths ? { missingPaths: over.missingPaths } : {}),
    inFlight: () => over.inFlight === true,
    runNow: (id, by) => { runs.push(id); startedBy.push(by); return { id: `run-${id}` }; },
    standing: () => ({ status: "queued", position: 2, queuedForBot: 3, reason: "Waits for a free slot on this bot" }),
    describe: () => ({ botName: "Ledger", reportsTo: "the conversation with Ledger" }),
    audit: (routine, run, by) => audits.push({ routine: routine.id, run: run.id, by }),
  });
  const call = async (body: Record<string, unknown>, ctx: Partial<InternalRouteContext> = {}) => {
    const sent: Array<{ status: number; body: any }> = [];
    const out = await route({
      res: {} as ServerResponse,
      path: "/api/internal/routine-run",
      method: "POST",
      json: ((_res: ServerResponse, status: number, b: unknown) => { sent.push({ status, body: b }); }) as InternalRouteContext["json"],
      capability: { botId: "bot-1", threadId: "t-1", generation: "g" },
      readBody: async () => body,
      ...ctx,
    });
    return { out, sent };
  };
  return { call, runs, audits, startedBy };
}

describe("routine check through the internal bridge", () => {
  it("checks with run authorization, even while a run is already in flight", async () => {
    const h = setup(OWNER, { inFlight: true });
    const answer = await h.call({ routineId: "r1", action: "check" });
    expect(answer.sent[0]).toEqual({ status: 200, body: { ok: true, checks: [], checkedAt: 123 } });
    expect(h.runs).toEqual([]); expect(h.audits).toEqual([]);
    const stranger = setup(STRANGER);
    expect((await stranger.call({ routineId: "r1", action: "check" })).sent[0]?.status).toBe(403);
  });
});

describe("cited paths on the check (#1996)", () => {
  it("adds missing paths as warnings, ok unchanged, and a run still starts", async () => {
    const warning = { code: "path_missing", path: "/srv/wren/in.csv", line: 2, message: "Line 2 cites /srv/wren/in.csv, which cannot be found. The run still starts." };
    const h = setup(OWNER, { missingPaths: () => [warning] });
    expect((await h.call({ routineId: "r1", action: "check" })).sent[0]).toEqual({ status: 200, body: { ok: true, checks: [], checkedAt: 123, warnings: [warning] } });
    expect((await h.call({ routineId: "r1" })).sent[0]?.status).toBe(201);
    expect(h.runs).toEqual(["r1"]);
    // #7933 review: a lookup that threw no longer answers silence: the cited
    // path is said as not checked with the reason.
    const broken = setup(OWNER, { missingPaths: () => { throw new Error("disk"); } });
    expect((await broken.call({ routineId: "r1", action: "check" })).sent[0]).toEqual({
      status: 200,
      body: { ok: true, checks: [], checkedAt: 123, warnings: [{ code: "path_unchecked", path: "/srv/wren/in.csv", line: 1, message: "Line 1 cites /srv/wren/in.csv. It was not checked: the check could not read the environment this routine runs in. The run still starts." }] },
    });
  });

  // #7933 second review, changed from "an empty answer is a check that read
  // no place": that is not what production returns. citedPathWarnings answers
  // [] only when every cited path was found; a place it cannot read comes
  // back as path_unchecked with its own reason. An empty answer stays silent,
  // as on #1996.
  it("an empty answer means every cited path was found: no warning", async () => {
    const h = setup(OWNER, { missingPaths: () => [] });
    expect((await h.call({ routineId: "r1", action: "check" })).sent[0]).toEqual({ status: 200, body: { ok: true, checks: [], checkedAt: 123 } });
  });

  it("a found path, looked for by the real check, answers no warning (organization and solo)", async () => {
    // Organization: the owner's running server environment holds the script.
    const environment = { status: async () => ({ state: "running" }), exec: async () => ({ exitCode: 0, stdout: "1\n", timedOut: false }) };
    const org = { IDENTITY: { kind: "perspicax" }, store: { bot: (id: string) => ({ id, computer: "cloud" }) }, approvalHostOf: () => ({ kind: "fleet" }), effectiveBotOwner: () => OWNER, desktopBridges: { devices: () => [], orderOf: () => ["cloud"] }, userSandbox: environment };
    const inOrg = setup(OWNER, { missingPaths: (routine, speaker) => createRoutineCitedPathWarnings(() => org)({ ...routine, prompt: routine.prompt ?? "" }, speaker) });
    expect((await inOrg.call({ routineId: "r1", action: "check" })).sent[0]).toEqual({ status: 200, body: { ok: true, checks: [], checkedAt: 123 } });
    // Solo: this server's own disk, which holds this test file.
    const solo = { IDENTITY: { kind: "local" }, store: { bot: (id: string) => ({ id }) }, approvalHostOf: () => ({ kind: "fleet" }) };
    const here = fileURLToPath(import.meta.url);
    const alone = setup(OWNER, { missingPaths: (routine, speaker) => createRoutineCitedPathWarnings(() => solo)({ ...routine, prompt: `Read ${here} first.` }, speaker) });
    expect((await alone.call({ routineId: "r1", action: "check" })).sent[0]).toEqual({ status: 200, body: { ok: true, checks: [], checkedAt: 123 } });
  });

  it("waits for a check that looks in another place, for the person the turn speaks for (#7933)", async () => {
    const note = { code: "path_unchecked", path: "/workspace/wren/in.csv", line: 1, message: "Line 1 cites /workspace/wren/in.csv. It was not checked: the place is not running now. The run still starts." };
    const asked: Array<{ routine: string; speaker: string | undefined }> = [];
    const h = setup(RUN_AS, { missingPaths: async (routine, speaker) => { asked.push({ routine: routine.id, speaker }); return [note]; } });
    expect((await h.call({ routineId: "r1", action: "check" })).sent[0]).toEqual({ status: 200, body: { ok: true, checks: [], checkedAt: 123, warnings: [note] } });
    expect(asked).toEqual([{ routine: "r1", speaker: RUN_AS }]);
    // #7933 review: answers that threw say why for every cited path.
    const failing = setup(RUN_AS, { missingPaths: async () => { throw new Error("gone"); } });
    expect((await failing.call({ routineId: "r1", action: "check" })).sent[0]).toEqual({
      status: 200,
      body: { ok: true, checks: [], checkedAt: 123, warnings: [{ code: "path_unchecked", path: "/srv/wren/in.csv", line: 1, message: "Line 1 cites /srv/wren/in.csv. It was not checked: the check could not read the environment this routine runs in. The run still starts." }] },
    });
  });
});

describe("POST /api/internal/routine-run", () => {
  it("refuses a person who talks to the bot but is neither its owner, the run-as person nor an admin", async () => {
    const t = setup(STRANGER);
    const { sent } = await t.call({ routineId: "r1" });
    expect(sent).toEqual([{ status: 403, body: expect.objectContaining({ code: "run_now_not_allowed", permission: "routines.runNowAny" }) }]);
    expect(t.runs).toEqual([]);
    expect(t.audits).toEqual([]);
  });

  it("refuses on an organization server when nobody speaks for the turn", async () => {
    const t = setup(undefined);
    expect((await t.call({ routineId: "r1" })).sent[0]?.status).toBe(403);
    expect(t.runs).toEqual([]);
  });

  it("runs for the owner, the run-as person and an admin, and audits who", async () => {
    for (const who of [OWNER, RUN_AS, ADMIN]) {
      const t = setup(who);
      expect((await t.call({ routineId: "r1" })).sent).toEqual([{ status: 201, body: expect.objectContaining({ runId: "run-r1", routineName: "Overdue invoices",
        standing: expect.objectContaining({ position: 2 }),
        message: "Started “Overdue invoices” on Ledger (run run-r1). Status: queued. It is number 2 of 3 runs waiting for this bot. Waits for a free slot on this bot. Follow it in the conversation with Ledger, where its card shows its state and its result, or in Automations > Logs." }) }]);
      expect(t.audits).toEqual([{ routine: "r1", run: "run-r1", by: who }]);
      // A person asked: its card shows in the conversation from the start.
      expect(t.startedBy).toEqual(["person"]);
    }
  });

  it("#4201: a run another bot, the bot's own routine or a wake asked for is no person's run", async () => {
    // the turn speaks for the owner, but the owner did not ask for this run
    const t = setup(OWNER, { personTurn: false });
    const { sent } = await t.call({ routineId: "r1" });
    expect(sent[0]?.status).toBe(201);
    expect(t.startedBy).toEqual([undefined]);
    expect(t.audits).toEqual([{ routine: "r1", run: "run-r1", by: OWNER }]);
    // its receipt does not promise a card in the conversation
    expect(sent[0]?.body.message).toContain("Follow it in Automations > Logs");
    expect(sent[0]?.body.message).not.toContain("where its card shows");
  });

  it("keeps the bot-level rule on a solo server", async () => {
    const t = setup(undefined, { organization: false });
    expect((await t.call({ routineId: "r1" })).sent[0]?.status).toBe(201);
  });

  it("only reaches the calling bot's routines, from its own conversation, one run at a time", async () => {
    expect((await setup(OWNER).call({ routineId: "r2" })).sent[0]?.status).toBe(404);
    const foreign = await setup(OWNER).call({ routineId: "r1" }, { capability: { botId: "bot-1", threadId: "t-2", generation: "g" } });
    expect(foreign.sent[0]?.status).toBe(403);
    const busy = setup(OWNER, { inFlight: true });
    expect((await busy.call({ routineId: "r1" })).sent[0]).toMatchObject({ status: 409, body: { code: "run_in_flight" } });
    expect(busy.runs).toEqual([]);
  });

  it("passes other paths", async () => {
    expect((await setup(OWNER).call({}, { path: "/api/internal/routines" })).out).toBe(PASS);
  });
});

describe("routineRunNowAllowed", () => {
  const base = { organization: true, person: true, admin: false, botOwner: OWNER, runAs: RUN_AS };
  it("is the Run now rule", () => {
    expect(routineRunNowAllowed({ ...base, principalId: STRANGER })).toBe(false);
    expect(routineRunNowAllowed({ ...base, principalId: OWNER })).toBe(true);
    expect(routineRunNowAllowed({ ...base, principalId: RUN_AS })).toBe(true);
    expect(routineRunNowAllowed({ ...base, principalId: STRANGER, admin: true })).toBe(true);
    expect(routineRunNowAllowed({ ...base })).toBe(false);
    expect(routineRunNowAllowed({ ...base, person: false })).toBe(true);
    expect(routineRunNowAllowed({ ...base, organization: false, principalId: STRANGER })).toBe(true);
  });
});

describe("routineRunReceipt (2026-11-01)", () => {
  it("says what started, where it stands and where to follow it", () => {
    expect(routineRunReceipt({ routineName: "Daily brief", runId: "x1", botName: "Chief", standing: { status: "running" }, reportsTo: "the room Ops" }))
      .toBe("Started “Daily brief” on Chief (run x1). Status: running now. Follow it in the room Ops, where its card shows its state and its result, or in Automations > Logs.");
    expect(routineRunReceipt({ routineName: "Daily brief", runId: "x1", alreadyRunning: true, standing: { status: "waiting", reason: "Waiting for delegated work to finish" } }))
      .toContain("already has a run under way (run x1); no second run was started. Status: waiting: Waiting for delegated work to finish.");
    expect(routineRunReceipt({ routineName: "R", runId: "x", standing: { status: "queued", position: 1, queuedForBot: 1 } }))
      .toContain("Status: queued. It starts as soon as the bot is free (right away when it is).");
  });
});

describe("routineRunInFlightRefusal (2026-11-01)", () => {
  it("a Run now refused because a run is under way says why, names that run and where it stands", () => {
    expect(routineRunInFlightRefusal({ routineName: "Daily brief", runId: "x0", botName: "Chief", reportsTo: "the room Ops",
      standing: { status: "waiting", reason: "Waiting for delegated work to finish" } })).toEqual({
      code: "run_in_flight",
      runId: "x0",
      standing: { status: "waiting", reason: "Waiting for delegated work to finish" },
      error: "“Daily brief” already has a run under way on Chief (run x0); no second run was started. Status: waiting: Waiting for delegated work to finish. Follow it in the room Ops, where its card shows its state and its result, or in Automations > Logs.",
      message: "“Daily brief” already has a run under way on Chief (run x0); no second run was started. Status: waiting: Waiting for delegated work to finish. Follow it in the room Ops, where its card shows its state and its result, or in Automations > Logs.",
    });
  });
});
