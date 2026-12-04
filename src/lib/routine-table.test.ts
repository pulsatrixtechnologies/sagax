import { describe, expect, it } from "vitest";
import type { Routine, RoutineRun } from "@/lib/routines";
import { routineRowsByNextRun, routineTableRows } from "./routine-table";

const NOW = Date.UTC(2026, 10, 17, 12);
const H = 3_600_000;
const routine = (id: string, name: string, extra: Partial<Routine> = {}) =>
  ({ id, name, prompt: "x", target: "bot", botId: id === "r3" ? "b2" : "b1", runOn: "maus", enabled: true, schedule: { type: "daily", time: "09:00", weekdays: [1, 2, 3, 4, 5] }, durationMinutes: 5, nextRunAt: NOW + H, createdAt: 1, updatedAt: 1, ...extra }) as Routine;
const run = (id: string, routineId: string, status: RoutineRun["status"], hoursAgo: number) =>
  ({ id, routineId, routineName: "n", botId: "b1", target: "bot", runOn: "maus", manual: false, scheduledFor: NOW - hoursAgo * H, createdAt: NOW - hoursAgo * H, status }) as RoutineRun;
const botName = (r: Routine) => (r.botId === "b1" ? "Atlas" : "Boreas");

describe("routineTableRows", () => {
  const routines = [routine("r1", "Digest", { nextRunAt: NOW + 5 * H }), routine("r2", "Backup", { nextRunAt: NOW + H }), routine("r3", "Invoices", { enabled: false, nextRunAt: null })];
  it("lists on routines first, soonest next run first, paused last", () => {
    expect(routineTableRows(routines, [], { botName }).map((row) => row.routine.id)).toEqual(["r2", "r1", "r3"]);
  });
  it("reads the bot, the schedule in words and the paused flag of each row", () => {
    const rows = routineTableRows(routines, [], { botName });
    expect(rows.find((row) => row.routine.id === "r3")).toMatchObject({ botName: "Boreas", paused: true });
    expect(rows.find((row) => row.routine.id === "r1")?.when).toMatch(/9/);
  });
  it("gives each row the trend of its own last runs, oldest first, queued runs left out", () => {
    const runs = [run("a", "r1", "completed", 30), run("b", "r1", "failed", 2), run("c", "r1", "queued", 1), run("d", "r2", "running", 0.1), run("e", "r2", "completed", 9)];
    const rows = routineTableRows(routines, runs, { botName });
    expect(rows.find((row) => row.routine.id === "r1")?.trend.marks.filter((mark) => mark.run).map((mark) => mark.run!.id)).toEqual(["a", "b"]);
    expect(rows.find((row) => row.routine.id === "r2")?.trend.marks.filter((mark) => mark.run).map((mark) => mark.kind)).toEqual(["success", "running"]);
    expect(rows.find((row) => row.routine.id === "r3")?.trend.newest).toBeUndefined();
  });
  it("searches the name, the bot and the schedule", () => {
    expect(routineTableRows(routines, [], { botName, query: "inv" }).map((row) => row.routine.id)).toEqual(["r3"]);
    expect(routineTableRows(routines, [], { botName, query: "boreas" }).map((row) => row.routine.id)).toEqual(["r3"]);
    expect(routineTableRows(routines, [], { botName, query: "nothing like it" })).toEqual([]);
  });
});

describe("routineRowsByNextRun (My profile's List, Today and Later)", () => {
  // noon, local: "today" is the reader's day
  const noon = new Date(2026, 10, 17, 12).getTime();
  const at = (routineId: string, id: string, status: RoutineRun["status"], hoursAgo: number) => ({ ...run(id, routineId, status, 0), scheduledFor: noon - hoursAgo * H, createdAt: noon - hoursAgo * H }) as RoutineRun;
  const routines = [
    routine("due", "Due this afternoon", { nextRunAt: noon + 3 * H }),
    routine("ran", "Ran this morning", { nextRunAt: noon + 21 * H }),
    routine("live", "Running now", { nextRunAt: noon + 40 * H }),
    routine("week", "Next week", { nextRunAt: noon + 100 * H }),
    routine("paused", "Paused, was due today", { enabled: false, nextRunAt: noon + 2 * H }),
    routine("trigger", "Started by a trigger", { nextRunAt: null, schedule: { type: "webhook" } as Routine["schedule"] }),
    routine("old", "Ran yesterday", { nextRunAt: noon + 50 * H }),
  ];
  const liveRun = at("live", "b", "running", 0.1);
  const runs = [at("ran", "a", "completed", 4), liveRun, at("old", "c", "completed", 30)];
  const groups = routineRowsByNextRun(routineTableRows(routines, runs, { botName }), [liveRun], noon);
  it("Today: a next run before midnight, a run today, or a run in flight", () => {
    expect(groups.today.map((row) => row.routine.id).sort()).toEqual(["due", "live", "ran"]);
  });
  it("Later: every other routine, paused and trigger-started ones included; none is left out", () => {
    expect(groups.later.map((row) => row.routine.id).sort()).toEqual(["old", "paused", "trigger", "week"]);
    expect(groups.today.length + groups.later.length).toBe(routines.length);
  });
  it("keeps a queued routine under Today when its next run is tomorrow", () => {
    const scheduled = routine("queued", "Queued for work", { nextRunAt: noon + 24 * H });
    const queuedRun = at(scheduled.id, "queued-run", "queued", 30);
    const rows = routineTableRows([scheduled], [queuedRun], { botName });
    const { today, later } = routineRowsByNextRun(rows, [queuedRun], noon);
    expect(today).toEqual(rows);
    expect(later).toEqual([]);
  });
  it("each group keeps the list's own order", () => {
    const order = routineTableRows(routines, runs, { botName }).map((row) => row.routine.id);
    expect(groups.later.map((row) => row.routine.id)).toEqual(order.filter((id) => ["old", "paused", "trigger", "week"].includes(id)));
  });
});
