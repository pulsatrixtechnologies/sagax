import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { loadPlanUsage, type PlanAccount } from "./plan-usage.ts";

it.each([
  ["codex", "app-server", { rateLimits: { primary: { usedPercent: 31, windowDurationMins: 300 } } }],
  ["grok", "usage --json", { creditUsagePercent: 31, period: "five_hour" }],
  ["claude", "-p --no-session-persistence /usage", "Current session\n31% used"],
] as const)("reads %s limits through the account CLI without a login file", async (driver, command, result) => {
  const home = mkdtempSync(join(tmpdir(), "plan-"));
  const cli = join(home, "engine");
  writeFileSync(cli, `#!/usr/bin/env node
if (process.argv.slice(2).join(" ") !== ${JSON.stringify(command)}) process.exit(1);
const value = ${JSON.stringify(result)};
if (process.argv[2] !== "app-server") console.log(typeof value === "string" ? value : JSON.stringify(value));
else require("node:readline").createInterface({input:process.stdin}).on("line", line => {
  const {id, method} = JSON.parse(line);
  if (id) console.log(JSON.stringify({id, result:method === "account/rateLimits/read" ? value : {}}));
});`);
  chmodSync(cli, 0o755);
  const account = { id: driver, driver, cli, name: driver, isolated: true,
    environment: { HOME: home, CODEX_HOME: home, GROK_HOME: home, CLAUDE_CONFIG_DIR: home } } satisfies PlanAccount & { cli: string };
  try {
    const report = await loadPlanUsage({ accounts: [account], refresh: true });
    expect(report.providers[0]).toMatchObject({ state: "windows", fiveHour: { usedPercent: 31 } });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
