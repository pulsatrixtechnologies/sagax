// Long cloud-computer commands past the provider's ~30 s sync stop are started
// detached and followed to their end; a short command stays a single POST.
import { createServer, type Server, type ServerResponse } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const BOX = "bx_23456789";
const WALL_MS = 25_000;

let requests: Array<{ method: string; path: string; detached: boolean; command?: string; tail?: number }> = [];
let api: Server;
let boat: typeof import("./boat.ts");
let command: typeof import("./boat-command.ts");

type DetachedJob = { id: number; endsAt: number; exitCode: number; stdout: string; stderr: string };
const jobs = new Map<number, DetachedJob>();
let nextId = 1;
let forgetsDetached = false;
let syncHangMs = 0;

function send(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(body));
}

beforeAll(async () => {
  api = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://boat.test");
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const body = raw ? JSON.parse(raw) : {};
      requests.push({
        method: req.method ?? "GET",
        path: url.pathname,
        detached: body.detached === true,
        ...(typeof body.command === "string" ? { command: body.command } : {}),
        ...(url.searchParams.has("tailBytes") ? { tail: Number(url.searchParams.get("tailBytes")) } : {}),
      });

      const match = url.pathname.match(/^\/api\/box\/v1\/boxes\/[^/]+\/commands(?:\/(\d+))?$/);
      if (!match) {
        send(res, 404, { ok: false });
        return;
      }
      const processId = match[1] ? Number(match[1]) : null;

      if (req.method === "GET" && processId != null) {
        const job = jobs.get(processId);
        if (!job) {
          send(res, 404, { ok: false });
          return;
        }
        const running = Date.now() < job.endsAt;
        send(res, 200, {
          running,
          known: true,
          exitCode: running ? null : job.exitCode,
          stdout: job.stdout,
          stderr: job.stderr,
          stdoutTruncated: false,
          stderrTruncated: false,
        });
        return;
      }

      if (req.method === "POST") {
        const commandText = String(body.command ?? "");
        const msMatch = /ms:(\d+)/.exec(commandText);
        const duration = msMatch ? Number(msMatch[1]) : 5;
        if (body.detached === true && !forgetsDetached) {
          const id = nextId++;
          jobs.set(id, {
            id,
            endsAt: Date.now() + duration,
            exitCode: 0,
            stdout: `done ${id}`,
            stderr: "",
          });
          send(res, 200, { processId: id });
          return;
        }
        if (syncHangMs > 0) {
          setTimeout(() => send(res, 200, { exitCode: 0, stdout: "late", stderr: "", timedOut: false }), syncHangMs);
          return;
        }
        if (duration > WALL_MS) {
          send(res, 200, { exitCode: 143, stdout: "", stderr: "killed", timedOut: true, signal: "SIGTERM" });
          return;
        }
        send(res, 200, { exitCode: 0, stdout: "ok", stderr: "" });
        return;
      }
      send(res, 405, { ok: false });
    });
  });
  await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
  vi.stubEnv("SAGAX_BOX_API", `http://127.0.0.1:${(api.address() as { port: number }).port}/api/box/v1`);
  vi.stubEnv("SAGAX_CLOUD_BOAT_TOKEN", undefined);
  vi.resetModules();
  boat = await import("./boat.ts");
  command = await import("./boat-command.ts");
});

afterAll(async () => {
  vi.unstubAllEnvs();
  api.closeAllConnections();
  await new Promise<void>((resolve) => api.close(() => resolve()));
});

beforeEach(() => {
  requests = [];
  jobs.clear();
  nextId = 1;
  forgetsDetached = false;
  syncHangMs = 0;
});

const cfg = { box: { token: "box_test" } } as never;
const posts = () => requests.filter((r) => r.method === "POST");

describe("cloud computer long commands", () => {
  it("keeps a short command on the synchronous path", async () => {
    const out = await boat.runCommand(cfg, BOX, `build ms:${WALL_MS - 1}`, { timeoutMs: command.COMMAND_WALL.syncSafeMs });
    expect(out).toMatchObject({ ok: true, exitCode: 0 });
    expect(posts()).toEqual([expect.objectContaining({ detached: false })]);
  });

  it("starts a longer command detached and follows it to its end", async () => {
    const out = await boat.runCommand(cfg, BOX, "build ms:80", { timeoutMs: command.COMMAND_WALL.syncSafeMs + 1 });
    expect(out).toMatchObject({ ok: true, exitCode: 0, stdout: expect.stringMatching(/^done /) });
    expect(posts()).toEqual([expect.objectContaining({ detached: true })]);
    expect(requests.some((r) => r.method === "GET" && r.path.includes("/commands/"))).toBe(true);
  });

  it("takes the result when a relay ignores detached and answers synchronously", async () => {
    forgetsDetached = true;
    const out = await boat.runCommand(cfg, BOX, "build ms:5", { timeoutMs: command.COMMAND_WALL.syncSafeMs + 1 });
    expect(out).toMatchObject({ ok: true, exitCode: 0, stdout: "ok" });
    expect(posts()).toEqual([expect.objectContaining({ detached: true })]);
  });
});
