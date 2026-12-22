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
      access: { kind: "confined" }, runAs: "person-1", model: "some-model", attachments: [{ path: "/private" }] },
    { id: "r2", botId: "b1", name: "Weekly review", prompt: "Review the week", schedule: { type: "daily", time: "16:30", weekdays: [5] }, enabled: true, createdAt: 2 },
    { id: "r3", botId: "b1", name: "Poll", prompt: "Check", schedule: { type: "interval", everyMinutes: 15, anchorAt: 0 }, enabled: true, createdAt: 3 },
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
  it("exports a team's clock schedules with no access, and names what it left out", async () => {
    const { api } = server();
    const path = file();
    await expect(exportSchedules(api, "nimbus", path)).resolves.toEqual({
      ok: true, team: "Nimbus", routines: 2, skipped: [{ bot: "Bea", routine: "Poll", reason: "Only clock schedules can be exported." }],
    });
    const text = readFileSync(path, "utf8");
    for (const private_ of ["private words", "confined", "person-1", "some-model", "/private", "a1", "r1"]) expect(text).not.toContain(`"${private_}`);
    expect(JSON.parse(text).team.members.map((member: any) => member.routines)).toEqual([
      [{ name: "Morning brief", prompt: "Summarize the notes", schedule: cron }],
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
    expect(writes[0]!.body).toEqual({ botId: "a2", name: "Morning brief", prompt: "Summarize the notes", schedule: cron, enabled: false });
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
    expect(writes).toEqual([{ method: "PATCH", path: "/api/routines/n10", body: { prompt: "Summarize the tickets", schedule: cron } }]);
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
    const reason = "Exported at its set time: the flexible start window is not carried.";
    await expect(exportSchedules(api, "Nimbus", file())).resolves.toMatchObject({
      routines: 2, notes: [{ bot: "Ada", routine: "Morning brief", reason }, { bot: "Bea", routine: "Weekly review", reason }],
    });
  });

  it("passes on the server's refusal", async () => {
    const refused: ScheduleApi = async () => ({ status: 403, body: { error: "forbidden: sign in" } });
    await expect(exportSchedules(refused, "Nimbus", file())).resolves.toEqual({ ok: false, error: "forbidden: sign in" });
  });
});
