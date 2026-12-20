import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { VibeAgentDriver } from "./vibe.ts";

it("uses the selected OIDC profile's ACP status even without a key", async () => {
  const home = mkdtempSync(join(tmpdir(), "profile-"));
  const cli = join(home, "agent");
  writeFileSync(join(home, "auth_mechanism.json"), JSON.stringify({ mechanism: "oidc" }));
  writeFileSync(cli, `#!/usr/bin/env node
if (process.argv.includes("--version")) { console.log("1.0.0"); process.exit(); }
require("node:readline").createInterface({input:process.stdin}).on("line", line => {
  const {id, method} = JSON.parse(line);
  console.log(JSON.stringify({jsonrpc:"2.0", id, result:{authenticated:method === "_auth/status"}}));
});`);
  chmodSync(cli, 0o755);
  const instance = await VibeAgentDriver.create({
    instanceId: "profile", displayName: "Profile", enabled: true,
    environment: { VIBE_HOME: home, MISTRAL_API_KEY: "" }, config: { cli, fullAuto: false },
  });
  try {
    expect((await instance.snapshot()).authenticated).toBe(true);
  } finally {
    await instance.dispose();
    rmSync(home, { recursive: true, force: true });
  }
});
