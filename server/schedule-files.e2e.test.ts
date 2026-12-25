// `sagax schedules export` and `apply` against a real isolated server: one
// export applied twice leaves one copy of each routine in the other team.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { launchVerificationServer } from "../scripts/control-omb.ts";
import { main } from "./cli.ts";

/** The command line and the routes of one isolated server. */
function server(fixture: Awaited<ReturnType<typeof launchVerificationServer>>) {
  const { dataDir, url } = fixture.info;
  const port = new URL(url).port;
  const cli = async (args: string[]) => {
    const printed = vi.spyOn(console, "log").mockImplementation(() => {});
    const before = process.env.SAGAX_DATA_DIR;
    try {
      await main([...args, "--port", port, "--data-dir", dataDir]);
      return JSON.parse(String(printed.mock.calls.at(-1)![0]));
    } finally {
      printed.mockRestore();
      if (before === undefined) delete process.env.SAGAX_DATA_DIR;
      else process.env.SAGAX_DATA_DIR = before;
    }
  };
  const post = async (path: string, body: unknown) => {
    const res = await fetch(`${url}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    expect(res.status).toBe(201);
    return await res.json() as any;
  };
  const bot = async (name: string, section: string) => (await post("/api/bots", { name, section })).bot.id as string;
  return { dataDir, url, cli, post, bot };
}

describe.skipIf(process.platform === "win32")("routine schedules between teams through the isolated server", () => {
  it("exports once, applies twice, and leaves one copy of each routine", async () => {
    const fixture = await launchVerificationServer({ ...process.env });
    try {
      const { dataDir, url, cli, post, bot } = server(fixture);
      const source = await bot("Ada", "Nimbus");
      const target = await bot("Ada", "Acme");
      await post("/api/routines", { botId: source, name: "Morning brief", prompt: "Summarize the notes", access: "read-and-draft", timeoutMinutes: 20, requires: { computer: true },
        schedule: { type: "cron", expression: "0 9 * * 1-5", timeZone: "America/Toronto" } });
      await post("/api/routines", { botId: source, name: "Weekly review", prompt: "Review the week",
        schedule: { type: "daily", time: "16:30", weekdays: [5] } });
      await post("/api/routines", { botId: source, name: "Pulse", prompt: "Check the queue",
        schedule: { type: "interval", everyMinutes: 30, anchorAt: Date.now(), weekdays: [1, 3], window: { start: "09:00", end: "17:00" } } });
      await post("/api/routines", { botId: source, name: "Launch", prompt: "Announce it",
        schedule: { type: "once", at: Date.now() + 86_400_000 } });

      const file = join(dataDir, "schedules.json");
      expect(await cli(["schedules", "export", "--team", "Nimbus", "--output", file])).toMatchObject({ ok: true, routines: 4, skipped: [] });
      expect(await cli(["schedules", "apply", file, "--team", "Acme"])).toMatchObject({ ok: true, created: 4 });
      expect(await cli(["schedules", "apply", file, "--team", "Acme"])).toMatchObject({ ok: true, created: 0, updated: 0, unchanged: 4 });

      // the real server accepts a change of kind, cleared limits and schedules that have ended
      const edit = JSON.parse(readFileSync(file, "utf8"));
      const byName = (name: string) => edit.team.members[0].routines.find((routine: any) => routine.name === name);
      const anchorAt = Date.now() - 7_200_000;
      byName("Morning brief").schedule = { type: "interval", everyMinutes: 60, anchorAt, endsAt: anchorAt + 3_600_000 };
      byName("Weekly review").schedule.endDate = "2020-01-01";
      byName("Pulse").schedule = { type: "interval", everyMinutes: 30, anchorAt };
      edit.team.members[0].routines.push({ name: "Ended", prompt: "Over", schedule: { type: "interval", everyMinutes: 60, anchorAt, endsAt: anchorAt + 60_000 } });
      writeFileSync(file, JSON.stringify(edit));
      expect(await cli(["schedules", "apply", file, "--team", "Acme"])).toMatchObject({ ok: true, created: 1, updated: 3, unchanged: 1 });
      expect(await cli(["schedules", "apply", file, "--team", "Acme"])).toMatchObject({ ok: true, created: 0, updated: 0, unchanged: 5 });

      // a daily routine written by hand follows its new time
      byName("Launch").schedule = { type: "daily", time: "09:00", weekdays: [1, 2] };
      writeFileSync(file, JSON.stringify(edit));
      expect(await cli(["schedules", "apply", file, "--team", "Acme"])).toMatchObject({ updated: 1, unchanged: 4 });
      byName("Launch").schedule.time = "17:00";
      writeFileSync(file, JSON.stringify(edit));
      expect(await cli(["schedules", "apply", file, "--team", "Acme"])).toMatchObject({ updated: 1, unchanged: 4 });
      expect(await cli(["schedules", "apply", file, "--team", "Acme"])).toMatchObject({ updated: 0, unchanged: 5 });

      // a copy that is off stays off when its one-time date changes; one the person turned on stays on
      const listed = async () => (await (await fetch(`${url}/api/routines`)).json() as any).routines as any[];
      const launch = async () => (await listed()).find((routine) => routine.botId === target && routine.name === "Launch");
      byName("Launch").schedule = { type: "once", at: Date.now() + 172_800_000 };
      writeFileSync(file, JSON.stringify(edit));
      await cli(["schedules", "apply", file, "--team", "Acme"]);
      byName("Launch").schedule.at += 3_600_000;
      writeFileSync(file, JSON.stringify(edit));
      expect(await cli(["schedules", "apply", file, "--team", "Acme"])).toMatchObject({ updated: 1, unchanged: 4 });
      expect(await launch()).toMatchObject({ enabled: false, nextRunAt: null, schedule: byName("Launch").schedule });
      await fetch(`${url}/api/routines/${(await launch()).id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled: true }) });
      byName("Launch").schedule.at += 3_600_000;
      writeFileSync(file, JSON.stringify(edit));
      await cli(["schedules", "apply", file, "--team", "Acme"]);
      expect(await launch()).toMatchObject({ enabled: true, nextRunAt: byName("Launch").schedule.at });
      await fetch(`${url}/api/routines/${(await launch()).id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled: false }) });

      const { routines } = await (await fetch(`${url}/api/routines`)).json() as any;
      const copied = routines.filter((routine: any) => routine.botId === target);
      expect(copied.map((routine: any) => routine.name).sort()).toEqual(["Ended", "Launch", "Morning brief", "Pulse", "Weekly review"]);
      expect(copied.find((routine: any) => routine.name === "Pulse").schedule).toEqual({ type: "interval", everyMinutes: 30, anchorAt });
      expect(copied.every((routine: any) => routine.enabled === false && !routine.runAs)).toBe(true);
      expect(copied.find((routine: any) => routine.name === "Morning brief")).toMatchObject({ access: "read-and-draft", timeoutMinutes: 20, requires: { computer: true } });
      expect(routines.filter((routine: any) => routine.botId === source)).toHaveLength(4);

      // a goal is a line of the instructions, so the copy has it
      await post("/api/routines", { botId: source, name: "Drain", prompt: "Work the queue", goal: "queue is empty",
        schedule: { type: "cron", expression: "0 9 * * 1", timeZone: "America/Toronto" } });
      const second = join(dataDir, "goal.json");
      expect(await cli(["schedules", "export", "--team", "Nimbus", "--output", second])).not.toHaveProperty("notes");
      await cli(["schedules", "apply", second, "--team", "Acme"]);
      expect((await listed()).find((routine) => routine.botId === target && routine.name === "Drain"))
        .toMatchObject({ enabled: false, goal: { text: "queue is empty", status: "active" } });
    } finally {
      await fixture.close();
    }
  }, 120_000);

  it("goes on past a schedule that ended on a copy that is on, and names it", async () => {
    const fixture = await launchVerificationServer({ ...process.env });
    try {
      const { dataDir, url, cli, post, bot } = server(fixture);
      const source = await bot("Ada", "Nimbus");
      const target = await bot("Ada", "Acme");
      const cron = { type: "cron", expression: "0 9 * * 1-5", timeZone: "America/Toronto" };
      const interval = { type: "interval", everyMinutes: 60, anchorAt: Date.now() - 7_200_000 };
      await post("/api/routines", { botId: source, name: "Series", prompt: "One", schedule: cron });
      await post("/api/routines", { botId: source, name: "Pulse", prompt: "Two", schedule: interval });
      await post("/api/routines", { botId: source, name: "After", prompt: "Three", schedule: cron });
      const file = join(dataDir, "schedules.json");
      await cli(["schedules", "export", "--team", "Nimbus", "--output", file]);
      await cli(["schedules", "apply", file, "--team", "Acme"]);
      const copies = async () => ((await (await fetch(`${url}/api/routines`)).json() as any).routines as any[]).filter((routine) => routine.botId === target);
      for (const copy of await copies()) {
        await fetch(`${url}/api/routines/${copy.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled: true }) });
      }

      const edit = JSON.parse(readFileSync(file, "utf8"));
      const [series, pulse, after] = edit.team.members[0].routines;
      series.schedule = { ...cron, endDate: "2020-01-01" };
      pulse.schedule = { ...interval, endsAt: interval.anchorAt + 60_000 };
      after.prompt = "Three, revised";
      writeFileSync(file, JSON.stringify(edit));
      const answer = await cli(["schedules", "apply", file, "--team", "Acme"]);
      expect(answer).toMatchObject({ ok: true, updated: 1, unchanged: 0, skipped: [
        { bot: "Ada", routine: "Series", reason: expect.stringContaining("no future runs") },
        { bot: "Ada", routine: "Pulse", reason: expect.stringContaining("no future runs") },
      ] });
      const left = await copies();
      expect(left.find((routine) => routine.name === "After")).toMatchObject({ prompt: "Three, revised", enabled: true });
      expect(left.find((routine) => routine.name === "Series")).toMatchObject({ enabled: true, schedule: cron });
      expect(left).toHaveLength(3);
    } finally {
      await fixture.close();
    }
  }, 120_000);
});
