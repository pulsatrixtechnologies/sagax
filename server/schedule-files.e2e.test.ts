// `sagax schedules export` and `apply` against a real isolated server: one
// export applied twice leaves one copy of each routine in the other team.
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { launchVerificationServer } from "../scripts/control-omb.ts";
import { main } from "./cli.ts";

describe.skipIf(process.platform === "win32")("routine schedules between teams through the isolated server", () => {
  it("exports once, applies twice, and leaves one copy of each routine", async () => {
    const fixture = await launchVerificationServer({ ...process.env });
    try {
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
      const source = await bot("Ada", "Nimbus");
      const target = await bot("Ada", "Acme");
      await post("/api/routines", { botId: source, name: "Morning brief", prompt: "Summarize the notes",
        schedule: { type: "cron", expression: "0 9 * * 1-5", timeZone: "America/Toronto" } });
      await post("/api/routines", { botId: source, name: "Weekly review", prompt: "Review the week",
        schedule: { type: "daily", time: "16:30", weekdays: [5] } });

      const file = join(dataDir, "schedules.json");
      expect(await cli(["schedules", "export", "--team", "Nimbus", "--output", file])).toMatchObject({ ok: true, routines: 2, skipped: [] });
      expect(await cli(["schedules", "apply", file, "--team", "Acme"])).toMatchObject({ ok: true, created: 2 });
      expect(await cli(["schedules", "apply", file, "--team", "Acme"])).toMatchObject({ ok: true, created: 0, updated: 0, unchanged: 2 });

      const { routines } = await (await fetch(`${url}/api/routines`)).json() as any;
      const copied = routines.filter((routine: any) => routine.botId === target);
      expect(copied.map((routine: any) => routine.name).sort()).toEqual(["Morning brief", "Weekly review"]);
      expect(copied.every((routine: any) => routine.enabled === false && !routine.access)).toBe(true);
      expect(routines.filter((routine: any) => routine.botId === source)).toHaveLength(2);
    } finally {
      await fixture.close();
    }
  }, 120_000);
});
