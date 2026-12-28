import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

import { removeTempDir } from "../testing/cleanup.ts";
import { freePortBlock } from "../testing/ports.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** The command entry is the server file two package scripts share. */
function commandEntry(): string {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { scripts?: Record<string, string> };
  const names = Object.values(pkg.scripts ?? {}).flatMap((script) => {
    const match = /^node --experimental-strip-types (server\/[^/\s]+\.ts)\b/.exec(script);
    return match ? [match[1]] : [];
  });
  const shared = names.find((name) => names.filter((other) => other === name).length > 1);
  if (!shared) throw new Error("the command entry is not named twice in package scripts");
  return join(root, shared);
}

it("start --data-dir reads the settings in that folder", async () => {
  const home = mkdtempSync(join(tmpdir(), "sagax-data-dir-"));
  const dataDir = join(home, "chosen");
  const port = await freePortBlock([0]);
  const entry = commandEntry();
  try {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(join(dataDir, "config.json"), "{broken");
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home };
    for (const key of Object.keys(env)) {
      if (key.endsWith("DATA_DIR")) delete env[key];
    }
    const started = spawnSync(process.execPath, [
      "--experimental-strip-types", "--no-warnings", entry, "start", "--data-dir", dataDir, "--port", String(port),
    ], { encoding: "utf8", timeout: 60_000, cwd: root, env });
    const stderr = started.stderr ?? "";
    expect(started.status).toBe(1);
    expect(stderr).not.toContain("Setup data directory mismatch");
    expect(stderr).toContain("Existing config.json could not be read");
  } finally {
    await removeTempDir(home);
  }
});
