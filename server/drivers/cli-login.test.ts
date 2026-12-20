import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { codexLoginCheck } from "./codex-login.ts";
import { createOpenCodeDriver } from "./acp/opencode-go.ts";

it.each(["codex", "opencode"])("ignores stale %s files when its CLI reports no login", async driver => {
  const home = mkdtempSync(join(tmpdir(), "login-"));
  const cli = join(home, "engine");
  const env = { HOME: home, USERPROFILE: home, CODEX_HOME: home, XDG_DATA_HOME: home, OPENCODE_API_KEY: "" };
  mkdirSync(join(home, "opencode"));
  writeFileSync(join(home, driver === "codex" ? "." : driver, "auth.json"), JSON.stringify({ demo: { key: "fixture" } }));
  writeFileSync(cli, `#!/bin/sh
case "$*" in
  'login status') echo 'Not logged in' >&2; exit 1 ;;
  'auth list'*) echo '[]' ;;
  *) echo '1.0.0' ;;
esac`);
  chmodSync(cli, 0o755);
  try {
    if (driver === "codex") expect(await codexLoginCheck(cli)(env)).toBe("missing");
    else {
      const instance = await createOpenCodeDriver(async () => ({ default: "", options: [] })).create({
        instanceId: "demo", displayName: "Demo", enabled: true, environment: env, config: { cli, fullAuto: false },
      });
      try { expect((await instance.snapshot()).authenticated).toBe(false); }
      finally { await instance.dispose(); }
    }
  } finally { rmSync(home, { recursive: true, force: true }); }
});
