// Wire contract: /api/health and /healthz answer `app: "openmausbot"` beside
// `product: "sagax"`. Every released iPhone and iPad app compares `app` to
// "openmausbot" exactly while pairing (ios/Sources/CompanionCore/Client.swift,
// HealthIdentity), and deployed container health checks grep the body for
// that word. 0.8.190 answered "sagax" and broke both (#6630). Change the value only
// once mobile apps that accept both spellings are in service everywhere.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { removeTempDir, waitForExit } from "./testing/cleanup.ts";
import { freePortBlock } from "./testing/ports.ts";
import { waitForServerReady } from "./testing/server-ready.ts";

const SERVER_DIR = dirname(fileURLToPath(import.meta.url));
const PORT = await freePortBlock([0, 1]);
const WEBHOOK_PORT = await freePortBlock([0], 39_000, 10_000);

let home: string;
let child: ChildProcess;
let output = "";

function get(path: string, host?: string): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ hostname: "127.0.0.1", port: PORT, path, headers: host ? { host } : {} }, (res) => {
      let text = "";
      res.on("data", (chunk) => (text += String(chunk)));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, text }));
    });
    req.on("error", reject);
    req.end();
  });
}

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), "sagax-health-wire-"));
  mkdirSync(join(home, ".sagax"), { recursive: true });
  // A non-product shadow keeps startup from probing this machine's engine CLIs.
  writeFileSync(join(home, ".sagax", "config.json"), JSON.stringify({
    instances: { fixture: { driver: "health-wire-contract-shadow" } },
  }));
  child = spawn(process.execPath, [join(SERVER_DIR, "index.ts")], {
    cwd: join(SERVER_DIR, ".."),
    env: {
      ...(process.env.PATH ? { PATH: process.env.PATH } : {}),
      ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
      HOME: home,
      USERPROFILE: home,
      OMB_PORT: String(PORT),
      OMB_WEBHOOK_PORT: String(WEBHOOK_PORT),
      OMB_BROWSER_CONNECTION: join(home, "browser-test-connection.json"),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout?.on("data", (chunk) => (output += String(chunk)));
  child.stderr?.on("data", (chunk) => (output += String(chunk)));
  await waitForServerReady(child, `http://127.0.0.1:${PORT}`, () => output);
}, 90_000);

afterAll(async () => {
  if (child) await waitForExit(child, { signal: "SIGTERM" });
  if (home) await removeTempDir(home);
});

// The title names the field. A bare package word in a sentence is prose, and an allowlisted file no longer accepts that.
describe("health wire contract: released phone apps compare the app field to the package name", () => {
  it("/api/health answers the app field beside product sagax, to the owner and to a stranger", async () => {
    const owner = await get("/api/health");
    expect(owner.status).toBe(200);
    expect(JSON.parse(owner.text)).toMatchObject({ app: "openmausbot", product: "sagax" });
    const stranger = await get("/api/health", "example.com");
    expect(stranger.status).toBe(200);
    expect(JSON.parse(stranger.text)).toEqual({ app: "openmausbot", product: "sagax", version: expect.any(String) });
  });

  it("/healthz answers the app field beside product sagax", async () => {
    const healthz = await get("/healthz");
    expect(healthz.status).toBe(200);
    expect(JSON.parse(healthz.text)).toEqual({ ok: true, app: "openmausbot", product: "sagax" });
    // Deployed container health checks grep the raw body for this word.
    expect(healthz.text).toContain("openmausbot");
  });
});
