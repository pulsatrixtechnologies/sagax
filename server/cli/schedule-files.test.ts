import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import * as atRest from "../encryption/content-at-rest.ts";
import { applySchedules, exportSchedules, type ScheduleApi } from "./schedule-files.ts";

vi.mock("../encryption/content-at-rest.ts", { spy: true });

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const file = () => {
  const dir = mkdtempSync(join(tmpdir(), "sagax-schedules-"));
  dirs.push(dir);
  return join(dir, "schedules.json");
};

const cron = { type: "cron", expression: "0 9 * * 1-5", timeZone: "America/Toronto" };

function server() {
  const bots = [
    { id: "a1", name: "Ada", section: "Nimbus", color: "purple", soul: "private words" },
    { id: "b1", name: "Bea", section: "Nimbus", color: "purple" },
    { id: "a2", name: "Ada", section: "Acme", color: "purple" },
    { id: "b2", name: "Bea", section: "Acme", color: "purple" },
  ];
  const routines: any[] = [
    { id: "r1", botId: "a1", name: "Morning brief", prompt: "Summarize the notes", schedule: cron, enabled: true, createdAt: 1,
      access: "read-and-draft", runAs: "person-1", model: "some-model", attachments: [{ path: "/private" }] },
    { id: "r2", botId: "b1", name: "Weekly review", prompt: "Review the week", schedule: { type: "daily", time: "16:30", weekdays: [5] }, enabled: true, createdAt: 2 },
    { id: "r3", botId: "b1", name: "On mail", prompt: "Check", schedule: { type: "event", source: "email" }, enabled: true, createdAt: 3 },
  ];
  const writes: Array<{ method: string; path: string; body: any }> = [];
  let next = 10;
  const api: ScheduleApi = async (path, init = {}) => {
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(init.body) : undefined;
    if (method === "GET" && path.startsWith("/api/bots")) return { status: 200, body: { bots } };
    if (method === "GET" && path === "/api/routines") return { status: 200, body: { routines } };
    if (method === "GET" && path.endsWith("?schedule=1")) return { status: 200, body: { timeZone: "America/Halifax" } };
    writes.push({ method, path, body });
    if (method === "POST") { routines.push({ id: `n${next}`, createdAt: next++, ...body }); return { status: 201, body: {} }; }
    Object.assign(routines.find((routine) => path.endsWith(`/${routine.id}`)), body);
    return { status: 200, body: {} };
  };
  return { api, bots, routines, writes };
}

describe("routine schedules in a team file", () => {
  it("exports a team's clock schedules with no grant or identity, and names what it left out", async () => {
    const { api, routines } = server();
    routines[0].actAs = "role-1";
    const path = file();
    await expect(exportSchedules(api, "nimbus", path)).resolves.toEqual({
      ok: true, team: "Nimbus", routines: 2, skipped: [{ bot: "Bea", routine: "On mail", reason: "Event and limit-reset triggers cannot travel in a file." }],
      notes: [
        { bot: "Ada", routine: "Morning brief", reason: "Exported without its attached files: add them to the copy." },
        { bot: "Ada", routine: "Morning brief", reason: "Exported without the role it acts as: choose it on the copy." },
        { bot: "Ada", routine: "Morning brief", reason: "Its other settings are not carried: model." },
      ],
    });
    const text = readFileSync(path, "utf8");
    for (const private_ of ["private words", "person-1", "role-1", "some-model", "/private", "a1", "r1"]) expect(text).not.toContain(`"${private_}`);
    expect(JSON.parse(text).team.members.map((member: any) => member.routines)).toEqual([
      [{ name: "Morning brief", prompt: "Summarize the notes", schedule: cron, access: "read-and-draft" }],
      [{ name: "Weekly review", prompt: "Review the week", schedule: { type: "cron", expression: "30 16 * * 5", timeZone: "America/Halifax" } }],
    ]);
  });

  it("applied twice to another team leaves one paused copy of each routine", async () => {
    const { api, routines, writes } = server();
    const path = file();
    await exportSchedules(api, "Nimbus", path);
    await expect(applySchedules(api, path, "Acme")).resolves.toEqual({ ok: true, team: "Acme", created: 2, updated: 0, unchanged: 0 });
    await expect(applySchedules(api, path, "Acme")).resolves.toEqual({ ok: true, team: "Acme", created: 0, updated: 0, unchanged: 2 });
    expect(routines.filter((routine) => ["a2", "b2"].includes(routine.botId)).map((routine) => routine.name)).toEqual(["Morning brief", "Weekly review"]);
    expect(writes).toHaveLength(2);
    expect(writes[0]!.body).toEqual({ botId: "a2", name: "Morning brief", prompt: "Summarize the notes", schedule: cron, access: "read-and-draft", enabled: false });
  });

  it("updates the same routine when the file changed, leaving it on or off as it was", async () => {
    const { api, routines, writes } = server();
    const path = file();
    await exportSchedules(api, "Nimbus", path);
    await applySchedules(api, path, "Acme");
    routines.find((routine) => routine.botId === "a2")!.enabled = true;
    const changed = JSON.parse(readFileSync(path, "utf8"));
    changed.team.members[0].routines[0].prompt = "Summarize the tickets";
    writeFileSync(path, JSON.stringify(changed));
    writes.length = 0;
    await expect(applySchedules(api, path, "Acme")).resolves.toMatchObject({ created: 0, updated: 1, unchanged: 1 });
    expect(writes).toEqual([{ method: "PATCH", path: "/api/routines/n10", body: { prompt: "Summarize the tickets" } }]);
    expect(routines.find((routine) => routine.id === "n10")!.enabled).toBe(true);
  });

  it("writes nothing when the team or one of its bots is missing", async () => {
    const { api, bots, writes } = server();
    const path = file();
    await exportSchedules(api, "Nimbus", path);
    await expect(applySchedules(api, path, "Nowhere")).resolves.toEqual({ ok: false, error: "No team with that name here." });
    bots.splice(bots.findIndex((bot) => bot.id === "b2"), 1);
    await expect(applySchedules(api, path, "Acme")).resolves.toEqual({ ok: false, error: "That team has no single bot named: Bea." });
    expect(writes).toEqual([]);
  });

  it("reads the team file through the at-rest reader", async () => {
    const { api } = server();
    const path = file();
    await exportSchedules(api, "Nimbus", path);
    await applySchedules(api, path, "Acme");
    expect(atRest.readAtRestTextSync).toHaveBeenCalledWith(path);
  });

  it("says when a flexible start window stays behind", async () => {
    const { api, routines } = server();
    routines[0].schedule = { ...cron, timing: "flexible", windowEarlyMinutes: 10, windowLateMinutes: 20 };
    routines[1].schedule = { ...routines[1].schedule, timing: "flexible" };
    delete routines[0].attachments;
    delete routines[0].model;
    const reason = "Exported at its set time: the flexible start window is not carried.";
    await expect(exportSchedules(api, "Nimbus", file())).resolves.toMatchObject({
      routines: 2, notes: [{ bot: "Ada", routine: "Morning brief", reason }, { bot: "Bea", routine: "Weekly review", reason }],
    });
  });

  it("carries interval and one-time schedules, once however often applied", async () => {
    const { api, routines, writes } = server();
    const at = Date.now() + 86_400_000;
    const interval = { type: "interval", everyMinutes: 30, anchorAt: 1000, weekdays: [1, 2], window: { start: "09:00", end: "17:00" }, endsAt: at };
    routines[0].schedule = interval;
    routines[1].schedule = { type: "once", at };
    routines[2].schedule = { type: "once", at: 1000 };
    const path = file();
    await expect(exportSchedules(api, "Nimbus", path)).resolves.toMatchObject({
      routines: 2, skipped: [{ routine: "On mail", reason: "Its one-time date is already past." }],
    });
    await expect(applySchedules(api, path, "Acme")).resolves.toMatchObject({ created: 2 });
    await expect(applySchedules(api, path, "Acme")).resolves.toMatchObject({ created: 0, updated: 0, unchanged: 2 });
    expect(writes.map((write) => write.body.schedule)).toEqual([interval, { type: "once", at }]);
    // a window, days or end that left the file leave the routine too
    const changed = JSON.parse(readFileSync(path, "utf8"));
    changed.team.members[0].routines[0].schedule = { type: "interval", everyMinutes: 30, anchorAt: 1000 };
    writeFileSync(path, JSON.stringify(changed));
    writes.length = 0;
    await applySchedules(api, path, "Acme");
    expect(writes[0]!.body.schedule).toEqual({ type: "interval", everyMinutes: 30, anchorAt: 1000, weekdays: null, window: null, endsAt: null });
  });

  it("leaves out a one-time routine whose date passed since the export", async () => {
    const { api, writes } = server();
    const path = file();
    await exportSchedules(api, "Nimbus", path);
    const changed = JSON.parse(readFileSync(path, "utf8"));
    changed.team.members[0].routines[0].schedule = { type: "once", at: 1000 };
    writeFileSync(path, JSON.stringify(changed));
    await expect(applySchedules(api, path, "Acme")).resolves.toMatchObject({
      created: 1, skipped: [{ bot: "Ada", routine: "Morning brief", reason: "Its one-time date is already past." }],
    });
    expect(writes).toHaveLength(1);
  });

  it("never merges two teams whose names differ by case", async () => {
    const { api, bots, writes } = server();
    const path = file();
    await exportSchedules(api, "Nimbus", path);
    bots.push({ id: "c1", name: "Cy", section: "nimbus", color: "purple" });
    const refusal = { ok: false, error: "Several teams match that name. Use one exactly: Nimbus, nimbus." };
    await expect(exportSchedules(api, "NIMBUS", file())).resolves.toEqual(refusal);
    await expect(applySchedules(api, path, "NIMBUS")).resolves.toEqual(refusal);
    await expect(exportSchedules(api, "Nimbus", file())).resolves.toMatchObject({ ok: true, team: "Nimbus", routines: 2 });
    await expect(applySchedules(api, path, "nimbus")).resolves.toEqual({ ok: false, error: "That team has no single bot named: Ada, Bea." });
    expect(writes).toEqual([]);
  });

  it("names the watch and room-goal routines it leaves out", async () => {
    const { api, routines } = server();
    routines[1].precheck = { source: { type: "code" } };
    routines[2] = { ...routines[2], target: "room-goal", schedule: cron };
    await expect(exportSchedules(api, "Nimbus", file())).resolves.toMatchObject({ routines: 1, skipped: [
      { bot: "Bea", routine: "Weekly review", reason: "A watch routine cannot travel: the file carries no check, so it would run every time." },
      { bot: "Bea", routine: "On mail", reason: "A room goal routine belongs to its room and cannot travel." },
    ] });
  });

  it("never takes another case of a team that exists under the exact name", async () => {
    const { api, bots } = server();
    bots.push({ id: "h1", name: "Hal", section: "nimbus", color: "purple", hidden: true } as never);
    await expect(exportSchedules(api, "nimbus", file())).resolves.toEqual({ ok: false, error: "That team has no bot." });
  });

  it("keeps same-named routines apart whatever order the server lists them in", async () => {
    const { api, routines, writes } = server();
    routines.push({ id: "r4", botId: "a1", name: "Morning brief", prompt: "Second brief", schedule: cron, enabled: true, createdAt: 4 });
    const path = file();
    await exportSchedules(api, "Nimbus", path);
    await applySchedules(api, path, "Acme");
    for (const routine of routines) if (routine.id.startsWith("n")) routine.createdAt = 100 - routine.createdAt;
    writes.length = 0;
    await expect(applySchedules(api, path, "Acme")).resolves.toMatchObject({ created: 0, updated: 0, unchanged: 3 });
    expect(writes).toEqual([]);
  });

  it("sends only what changed, so an ended schedule keeps its prompt update", async () => {
    const { api, writes } = server();
    const path = file();
    await exportSchedules(api, "Nimbus", path);
    const changed = JSON.parse(readFileSync(path, "utf8"));
    changed.team.members[0].routines[0] = { name: "Morning brief", prompt: "Old", schedule: { type: "once", at: Date.now() + 60_000 } };
    writeFileSync(path, JSON.stringify(changed));
    await applySchedules(api, path, "Acme");
    changed.team.members[0].routines[0].prompt = "New";
    writeFileSync(path, JSON.stringify(changed));
    writes.length = 0;
    vi.spyOn(Date, "now").mockReturnValue(changed.team.members[0].routines[0].schedule.at + 1);
    await expect(applySchedules(api, path, "Acme")).resolves.toMatchObject({ updated: 1, unchanged: 1 });
    expect(writes.map((write) => write.body)).toEqual([{ prompt: "New" }]);
    vi.restoreAllMocks();
  });

  it("leaves a same-named trigger routine of the target team alone", async () => {
    const { api, routines, writes } = server();
    routines.push({ id: "t1", botId: "a2", name: "Morning brief", prompt: "Mail", schedule: { type: "webhook" }, enabled: true, createdAt: 0 });
    const path = file();
    await exportSchedules(api, "Nimbus", path);
    await expect(applySchedules(api, path, "Acme")).resolves.toMatchObject({
      created: 1, updated: 0, skipped: [{ bot: "Ada", routine: "Morning brief", reason: "A routine of that name runs on a trigger there: it was left as it is." }],
    });
    expect(writes).toHaveLength(1);
  });

  it("says why when nothing in a team can travel", async () => {
    const { api, routines } = server();
    routines.splice(0, 2);
    await expect(exportSchedules(api, "Nimbus", file())).resolves.toEqual({
      ok: false, error: "That team has no schedule to export.",
      skipped: [{ bot: "Bea", routine: "On mail", reason: "Event and limit-reset triggers cannot travel in a file." }],
    });
  });

  it("keeps what holds a routine back, and never lifts it on the copy", async () => {
    const { api, routines, writes } = server();
    Object.assign(routines[0], { timeoutMinutes: 20, onlyWhenPresent: true });
    const path = file();
    await exportSchedules(api, "Nimbus", path);
    await applySchedules(api, path, "Acme");
    expect(writes[0]!.body).toMatchObject({ access: "read-and-draft", timeoutMinutes: 20, onlyWhenPresent: true });
    // a copy made without them gets them on the next apply
    const copy = routines.find((routine) => routine.id === "n10")!;
    delete copy.access;
    copy.timeoutMinutes = 60;
    delete copy.onlyWhenPresent;
    writes.length = 0;
    await expect(applySchedules(api, path, "Acme")).resolves.toMatchObject({ updated: 1, unchanged: 1 });
    expect(writes[0]!.body).toEqual({ access: "read-and-draft", timeoutMinutes: 20, onlyWhenPresent: true });
    // a file without them, or with a longer limit, lifts nothing
    const changed = JSON.parse(readFileSync(path, "utf8"));
    delete changed.team.members[0].routines[0].access;
    delete changed.team.members[0].routines[0].onlyWhenPresent;
    changed.team.members[0].routines[0].timeoutMinutes = 90;
    writeFileSync(path, JSON.stringify(changed));
    writes.length = 0;
    await expect(applySchedules(api, path, "Acme")).resolves.toMatchObject({ updated: 0, unchanged: 2 });
    expect(writes).toEqual([]);
  });

  it("carries what a routine requires, adds it to the copy and never lifts it", async () => {
    const { api, routines, writes } = server();
    routines[0].requires = { computer: true, skills: ["triage"], mcpServers: ["tracker"] };
    const path = file();
    await exportSchedules(api, "Nimbus", path);
    await applySchedules(api, path, "Acme");
    const copy = routines.find((routine) => routine.id === "n10")!;
    expect(copy.requires).toEqual({ computer: true, skills: ["triage"], mcpServers: ["tracker"] });
    copy.requires = { skills: ["own"] };
    writes.length = 0;
    await expect(applySchedules(api, path, "Acme")).resolves.toMatchObject({ updated: 1, unchanged: 1 });
    expect(writes[0]!.body).toEqual({ requires: { computer: true, skills: ["own", "triage"], mcpServers: ["tracker"] } });
    writes.length = 0;
    await expect(applySchedules(api, path, "Acme")).resolves.toMatchObject({ updated: 0, unchanged: 2 });
    expect(writes).toEqual([]);
  });

  it("names every other setting a copy does not get", async () => {
    const { api, routines } = server();
    routines.splice(0, routines.length, { ...routines[1], effort: "high", continuity: true, sameConversation: true, overlap: "queue",
      runOnStartup: true, postResults: false, autoPauseAfter: 0, phoneLine: "Done", mailAlias: "brief", folder: "Daily", deleteWhenFinished: true,
      subagentModel: "small", outcome: "out-1", actAs: "" });
    await expect(exportSchedules(api, "Nimbus", file())).resolves.toMatchObject({ notes: [{ bot: "Bea", routine: "Weekly review",
      reason: "Its other settings are not carried: effort, sub-agent model, continuity, same conversation, overlap, run on start, posting results, auto-pause, phone alert text, mail alias, folder, outcome, deletion when finished." }] });
  });

  it("does not trade confinement between routines that share a name and words", async () => {
    const { api, routines, writes } = server();
    routines.push({ ...routines[0], id: "r4", access: undefined, createdAt: 4 });
    const path = file();
    await exportSchedules(api, "Nimbus", path);
    await applySchedules(api, path, "Acme");
    for (const routine of routines) if (routine.id.startsWith("n")) routine.createdAt = 100 - routine.createdAt;
    writes.length = 0;
    await expect(applySchedules(api, path, "Acme")).resolves.toMatchObject({ updated: 0, unchanged: 3 });
    expect(writes).toEqual([]);
  });

  it("refuses a file that names an access it does not know", async () => {
    const { api, writes } = server();
    const path = file();
    await exportSchedules(api, "Nimbus", path);
    const changed = JSON.parse(readFileSync(path, "utf8"));
    changed.team.members[0].routines[0].access = "full";
    writeFileSync(path, JSON.stringify(changed));
    await expect(applySchedules(api, path, "Acme")).resolves.toMatchObject({ ok: false });
    expect(writes).toEqual([]);
  });

  it("applies a new time of a daily routine written in the file", async () => {
    const { api, writes } = server();
    const path = file();
    await exportSchedules(api, "Nimbus", path);
    const changed = JSON.parse(readFileSync(path, "utf8"));
    const daily = { type: "daily", time: "09:00", weekdays: [1, 5] };
    changed.team.members[0].routines[0].schedule = daily;
    writeFileSync(path, JSON.stringify(changed));
    await applySchedules(api, path, "Acme");
    daily.time = "17:00";
    writeFileSync(path, JSON.stringify(changed));
    writes.length = 0;
    await expect(applySchedules(api, path, "Acme")).resolves.toMatchObject({ updated: 1, unchanged: 1 });
    expect(writes[0]!.body.schedule).toEqual(daily);
    // the same days in another order are not a change
    daily.weekdays = [5, 1];
    writeFileSync(path, JSON.stringify(changed));
    await expect(applySchedules(api, path, "Acme")).resolves.toMatchObject({ updated: 0, unchanged: 2 });
  });

  it("notes a cloud run the copy does not get, and no goal: the instructions carry it", async () => {
    const { api, routines } = server();
    routines[0].goal = { objective: "Done" };
    routines[1].runOn = "cloud";
    delete routines[0].attachments;
    delete routines[0].model;
    await expect(exportSchedules(api, "Nimbus", file())).resolves.toMatchObject({ notes: [
      { bot: "Bea", routine: "Weekly review", reason: "Runs in the cloud there: the copy runs on this computer." },
    ] });
  });

  it("names a routine the server refuses and applies the others, but stops on a fault", async () => {
    const { api } = server();
    const path = file();
    await exportSchedules(api, "Nimbus", path);
    const answering = (status: number): ScheduleApi => async (where, init) =>
      init?.method === "POST" && String(init.body).includes("Morning brief") ? { status, body: { error: "No." } } : api(where, init);
    await expect(applySchedules(answering(500), path, "Acme")).resolves.toEqual({ ok: false, error: "No." });
    await expect(applySchedules(answering(400), path, "Acme")).resolves.toEqual({
      ok: true, team: "Acme", created: 1, updated: 0, unchanged: 0, skipped: [{ bot: "Ada", routine: "Morning brief", reason: "No." }],
    });
  });

  it("passes on the server's refusal", async () => {
    const refused: ScheduleApi = async () => ({ status: 403, body: { error: "forbidden: sign in" } });
    await expect(exportSchedules(refused, "Nimbus", file())).resolves.toEqual({ ok: false, error: "forbidden: sign in" });
  });
});
