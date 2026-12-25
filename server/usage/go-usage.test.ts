import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { loadPlanUsage, planAccountsFromInstances } from "./plan-usage.ts";

it("reads Go allowance windows from the configured OpenCode CLI", async () => {
  const home = mkdtempSync(join(tmpdir(), "allowance-"));
  const cli = join(home, "engine");
  // a node script: the one kind of extensionless CLI Windows runs too (env-path.ts)
  writeFileSync(cli, `#!/usr/bin/env node
if (process.argv.slice(2).join(" ") !== "api GET /api/experimental/usage/limits") process.exit(1);
console.log('{"go":{"rolling":{"percent":15},"weekly":{"percent":30},"monthly":{"percent":45}}}');
`);
  chmodSync(cli, 0o755);
  try {
    const accounts = planAccountsFromInstances({ demo: { driver: "opencodeGo", environment: { HOME: home }, config: { cli } } });
    const report = await loadPlanUsage({ accounts, refresh: true });
    expect(report.providers).toMatchObject([{ name: "OpenCode Go", state: "windows",
      fiveHour: { usedPercent: 15 }, weekly: { usedPercent: 30 }, extra: [{ label: "Monthly", monthly: true, usedPercent: 45 }] }]);
  } finally { rmSync(home, { recursive: true, force: true }); }
});