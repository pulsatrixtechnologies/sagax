import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { serveNotReadyWithin, serveReadyTimeoutMs } from "./serve-ready-timeout.ts";
import { removeTempDir } from "../testing/cleanup.ts";

describe("serve readiness wait", () => {
  const dirs: string[] = [];
  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => removeTempDir(dir)));
  });

  it("waits half an hour while a restore is waiting to be installed", () => {
    const dataDir = mkdtempSync(join(tmpdir(), "sagax-serve-restore-"));
    dirs.push(dataDir);
    const env = { SAGAX_DATA_DIR: dataDir };
    mkdirSync(join(dataDir, ".backups"));
    expect(serveReadyTimeoutMs(env), "backups, none being restored").toBe(60_000);
    writeFileSync(join(dataDir, ".backups", "pending-restore.json"), JSON.stringify({ id: "fixture" }));
    expect(serveReadyTimeoutMs(env)).toBe(1_800_000);
    expect(serveReadyTimeoutMs({ ...env, SAGAX_SERVE_READY_TIMEOUT_MS: "5m" }), "set for slow starts, too short for a restore").toBe(1_800_000);
    expect(serveReadyTimeoutMs({ ...env, SAGAX_SERVE_READY_TIMEOUT_MS: "45m" })).toBe(2_700_000);
    expect(serveNotReadyWithin(serveReadyTimeoutMs(env))).toBe("30 minutes");
  });

  it("reads a ready timeout as milliseconds, and keeps a minute when the value cannot be read", () => {
    expect(serveReadyTimeoutMs({ SAGAX_SERVE_READY_TIMEOUT_MS: "120000" })).toBe(120_000);
    expect(serveReadyTimeoutMs({ SAGAX_SERVE_READY_TIMEOUT_MS: "90" })).toBe(60_000);
    expect(serveReadyTimeoutMs({ SAGAX_SERVE_READY_TIMEOUT_MS: "nope" })).toBe(60_000);
    expect(serveReadyTimeoutMs({})).toBe(60_000);
    expect(serveNotReadyWithin(60_000)).toBe("a minute");
  });
});
