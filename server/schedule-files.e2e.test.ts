// `sagax schedules export` and `apply` against a real isolated server: one
// export applied twice leaves one copy of each routine in the other team.
import { execFile } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

import { launchVerificationServer } from "../scripts/control-omb.ts";

const ENTRY = join(dirname(fileURLToPath(import.meta.url)), "openmausbot.ts");
const run = promisify(execFile);

describe.skipIf(process.platform === "win32")("routine schedules between teams through the isolated server", () => {
  it("exports once, applies twice, and leaves one copy of each routine", async () => {
    const fixture = await launchVerificationServer({ ...process.env });
    try {
      const { dataDir, url } = fixture.info;
      const port = new URL(url).port;
      const cli = async (args: string[]) => {
        const env = { ...(process.env.PATH ? { PATH: process.env.PATH } : {}), HOME: dataDir, USERPROFILE: dataDir };
        const { stdout } = await run(process.execPath, ["--experimental-strip-types", ENTRY, ...args, "--port", port, "--data-dir", dataDir], { env, timeout: 60_000 });
        return JSON.parse(stdout.trim().split("\n").pop()!);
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
