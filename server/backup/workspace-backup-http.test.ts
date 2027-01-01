// Real HTTP/auth/maintenance and disposable files; archive work is mocked so
// revocation can be held at a deterministic boundary. The archive/restart
// workflow is covered separately by workspace-backup-workflow.e2e.test.ts.
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { WorkspaceBackupSummary } from "../../shared/workspace-backup.ts";
import { resolveRequestAuth, type RequestAuth } from "../auth/request-auth.ts";
import { SessionRegistry } from "../auth/sessions.ts";
import { MAX_WORKSPACE_BACKUP_BYTES, MAX_WORKSPACE_BACKUP_UPLOAD_BYTES } from "../workspace-backup.ts";
import { WorkspaceBackupMaintenance } from "./workspace-backup-maintenance.ts";

const archive = vi.hoisted(() => ({ create: vi.fn(), stage: vi.fn(), commit: vi.fn(), remove: vi.fn() }));
// Keep the worker boundary deterministic for session revocation and cancellation.
vi.mock("./workspace-backup-transfer.ts", async original => ({
  ...await original<typeof import("./workspace-backup-transfer.ts")>(),
  stageWorkspaceBackupInWorker: archive.stage,
}));
vi.mock("../workspace-backup.ts", async (original) => ({
  ...await original<typeof import("../workspace-backup.ts")>(),
  createWorkspaceBackup: archive.create, stageWorkspaceBackup: archive.stage,
  commitPendingWorkspaceRestore: archive.commit, removeWorkspaceBackupJob: archive.remove,
}));
import { followBackupExport } from "../../src/lib/workspace-backup-upload.ts";
import { createWorkspaceBackupRoutes, isWorkspaceBackupSessionControl, isWorkspaceRestoreRoute } from "./workspace-backup-http.ts";

it("distinguishes restore operations from backup exports", () => {
  for (const suffix of ["upload", "uploads/part", "preview", "preview-jobs/job", "restore"]) {
    expect(isWorkspaceRestoreRoute("/api/workspace-backup/" + suffix)).toBe(true);
  }
  for (const suffix of ["status", "export", "download/file", "restore-extra"]) {
    expect(isWorkspaceRestoreRoute("/api/workspace-backup/" + suffix)).toBe(false);
  }
});

const PASSWORD = "fixture password 123";
let dataDir: string;
let server: Server;
let url: string;
let sessions: SessionRegistry;
let maintenance: WorkspaceBackupMaintenance;
let admin: ReturnType<SessionRegistry["issue"]>;
let onRestart: (() => void) | undefined;
let idle: () => boolean;

function fakeArchive() {
  const id = randomUUID();
  const directory = join(dataDir, ".backups", id);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, "workspace.sagaxbackup");
  writeFileSync(path, "fixture encrypted bytes", { mode: 0o600 });
  const summary: WorkspaceBackupSummary = { format: "openmaus.workspace-backup", version: 1, id, createdAt: "2026-09-11T00:00:00Z", appVersion: "0.1.71", files: 1, directories: 0, bytes: 23, bots: 0, groups: 0, threads: 0, messages: 0, exclusions: [], warnings: [] };
  return { id, path, summary };
}

beforeEach(async () => {
  vi.resetAllMocks();
  onRestart = undefined;
  idle = () => true;
  dataDir = mkdtempSync(join(tmpdir(), "omb-backup-http-"));
  maintenance = new WorkspaceBackupMaintenance();
  sessions = new SessionRegistry({ file: join(dataDir, "sessions.json") });
  admin = sessions.issue({ label: "Fixture admin", scopes: ["admin", "client"] });
  archive.create.mockImplementation(async () => fakeArchive());
  archive.stage.mockImplementation(async () => fakeArchive());
  archive.commit.mockImplementation((_dataDir: string, id: string) => ({ id, restartRequired: true }));
  archive.remove.mockImplementation((_dataDir: string, id: string) => rmSync(join(dataDir, ".backups", id), { recursive: true, force: true }));
  const authenticate = (req: IncomingMessage) => resolveRequestAuth(req, { sessions, cookieName: "fixture", streamPath: "/api/events", url: new URL(req.url!, url) });
  const routes = createWorkspaceBackupRoutes({
    dataDir, appVersion: "0.1.71", restored: {},
    readBody: async (req, limit = 1_000_000) => {
      const chunks: Buffer[] = [];
      let bytes = 0;
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        bytes += chunk.length;
        if (bytes > limit) throw Object.assign(new Error("body too large"), { status: 413 });
        chunks.push(chunk);
      }
      return JSON.parse(Buffer.concat(chunks).toString() || "{}");
    },
    authorized: (req, original) => {
      const current = authenticate(req).auth;
      return Boolean(current?.scopes.includes("admin") && current.kind === original.kind &&
        (current.kind !== "session" || (original.kind === "session" && current.session.id === original.session.id)));
    },
    status: () => ({ busy: maintenance.active, pendingRestore: maintenance.pendingRestore }),
    exclusive: (work, keepLocked, queue) => maintenance.runWhenQuiet(work, { idle: () => idle(), pause: () => {}, resume: () => {}, flush: async () => {} }, keepLocked, queue),
    restart: () => onRestart?.(),
  });
  server = createServer(async (req, res) => {
    const path = new URL(req.url!, url).pathname;
    const method = req.method!;
    const json = (status: number, body: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
    let release: (() => void) | undefined;
    try {
      const gate = authenticate(req);
      if (!gate.auth) return json(gate.status, { error: gate.error });
      if (await routes(req, res, path, gate.auth)) return;
      if (!isWorkspaceBackupSessionControl(method, path)) release = maintenance.request();
      if (method === "GET" && path === "/api/auth/sessions") return json(200, { sessions: sessions.list() });
      if (method === "POST" && path === "/api/auth/logout") {
        if (gate.auth.kind === "session") sessions.revoke(gate.auth.session.id);
        return json(200, { ok: true });
      }
      if (method === "DELETE" && /^\/api\/auth\/sessions\/[\w-]+$/.test(path)) return json(200, { ok: sessions.revoke(path.split("/").at(-1)!) });
      json(404, { error: "Fixture route not found" });
    } catch (error) { json((error as { status?: number }).status ?? 500, { error: error instanceof Error ? error.message : String(error) }); }
    finally { release?.(); }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Fixture did not listen");
  url = `http://127.0.0.1:${address.port}`;
});

afterEach(async () => {
  server?.closeAllConnections();
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(dataDir, { recursive: true, force: true });
});

function post(path: string, body: unknown, token = admin.token) {
  return fetch(`${url}${path}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
}

it("passes the requested essentials scope to the archive worker", async () => {
  archive.create.mockResolvedValueOnce(fakeArchive());
  const response = await post("/api/workspace-backup/export", { password: PASSWORD, scope: "essentials" });
  expect(response.ok).toBe(true);
  expect(archive.create).toHaveBeenCalledWith(dataDir, expect.objectContaining({ scope: "essentials" }));
});

it.each(["revoke", "logout"])("keeps session controls authenticated and usable during a held export (%s)", async (action) => {
  let started!: () => void;
  let release!: () => void;
  const starting = new Promise<void>((resolve) => { started = resolve; });
  const held = new Promise<void>((resolve) => { release = resolve; });
  const output = fakeArchive();
  archive.create.mockImplementationOnce(async () => { started(); await held; return output; });
  const exporting = post("/api/workspace-backup/export", { password: PASSWORD });
  try {
    await starting;
    expect(maintenance.active).toBe(true);
    const member = sessions.issue({ label: "Fixture member", scopes: ["client"] });
    expect((await fetch(`${url}/api/auth/sessions`, { headers: { authorization: `Bearer ${member.token}` } })).status).toBe(403);
    expect((await fetch(`${url}/api/auth/sessions`)).status).toBe(200);
    expect((await fetch(`${url}/api/bots`)).status).toBe(503);
    const response = action === "logout"
      ? await post("/api/auth/logout", {})
      : await fetch(`${url}/api/auth/sessions/${admin.session.id}`, { method: "DELETE" });
    expect(response.status).toBe(200);
  } finally { release(); }
  expect((await exporting).status).toBe(403);
  expect(archive.remove).toHaveBeenCalledWith(dataDir, output.id);
  expect(existsSync(join(dataDir, ".backups", output.id))).toBe(false);
  expect(maintenance.active).toBe(false);
});

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const jobPath = () => `/api/workspace-backup/export-jobs/${randomUUID()}`;
const ask = (path: string, method = "GET", token = admin.token) => fetch(`${url}${path}`, { method, headers: { authorization: `Bearer ${token}` } });
async function settled(path: string): Promise<Record<string, unknown>> {
  for (;;) {
    const job = await ask(path).then((response) => response.json()) as Record<string, unknown>;
    if (job.state !== "waiting" && job.state !== "running") return job;
    await pause(50);
  }
}
/** The page's own follower, over fetch with every request cut after `timeoutMs`. */
const timedApi = (timeoutMs: number) => async <T,>(path: string, init?: RequestInit): Promise<T> => {
  const response = await fetch(`${url}${path}`, { ...init, headers: { "content-type": "application/json", authorization: `Bearer ${admin.token}` }, signal: AbortSignal.timeout(timeoutMs) });
  const body = await response.json() as T & { error?: string };
  if (!response.ok) throw Object.assign(new Error(body.error), { status: response.status });
  return body;
};

it("makes one archive for a write that outlasts the caller's request timeout", async () => {
  const release = maintenance.request();
  const exporting = followBackupExport({ password: PASSWORD, clientState: {} }, { api: timedApi(300), wait: () => pause(50) });
  await pause(1200);
  expect(archive.create).not.toHaveBeenCalled();
  release();
  const made = await exporting;
  expect(archive.create).toHaveBeenCalledTimes(1);
  expect((await ask(`/api/workspace-backup/download/${made.id}`)).status).toBe(200);
});

it("keeps one queued export per requester: asking again follows it, with the password typed last", async () => {
  const release = maintenance.request();
  const first = jobPath(), second = jobPath(), cloud = jobPath();
  expect((await post(first, { password: PASSWORD })).status).toBe(202);
  expect((await post(first, { password: PASSWORD })).status).toBe(202);
  expect((await post(second, { password: "a newer password 456" })).status).toBe(202);
  expect((await post(cloud, { password: "cloud password 789", purpose: "cloud" })).status).toBe(202);
  release();
  const [one, two, apart] = [await settled(first), await settled(second), await settled(cloud)];
  expect(one).toEqual(two);
  expect(archive.create.mock.calls.map((call) => call[1].password).sort()).toEqual(["a newer password 456", "cloud password 789"]);
  // The other requester's archive did not take this one's download away.
  for (const job of [one, apart]) expect((await ask(`/api/workspace-backup/download/${job.id}`)).status).toBe(200);
});

it("leaves upload, preview and restore free while an export only waits", async () => {
  // The exclusive work of the export waits on a request; the restore does not queue and needs none in flight.
  const uploaded = await fetch(`${url}/api/workspace-backup/upload`, { method: "POST", headers: { authorization: `Bearer ${admin.token}` }, body: "fixture bytes" }).then((response) => response.json()) as { id: string };
  const release = maintenance.request();
  const job = jobPath();
  await post(job, { password: PASSWORD });
  const second = await fetch(`${url}/api/workspace-backup/upload`, { method: "POST", headers: { authorization: `Bearer ${admin.token}` }, body: "fixture bytes" });
  expect(second.status).toBe(200);
  const { id } = await second.json() as { id: string };
  expect(id).not.toBe(uploaded.id);
  const preview = await post("/api/workspace-backup/preview", { id, password: PASSWORD });
  expect(preview.status).toBe(200);
  const staged = await preview.json() as { id: string };
  release();
  expect((await settled(job)).state).toBe("ready");
  expect((await post("/api/workspace-backup/restore", { id: staged.id, confirmation: "REPLACE" })).status).toBe(200);
});

it("fails a waiting export once a restore is committed", async () => {
  const uploaded = await fetch(`${url}/api/workspace-backup/upload`, { method: "POST", headers: { authorization: `Bearer ${admin.token}` }, body: "fixture bytes" }).then((response) => response.json()) as { id: string };
  const staged = await post("/api/workspace-backup/preview", { id: uploaded.id, password: PASSWORD }).then((response) => response.json()) as { id: string };
  let busy = true;
  idle = () => !busy;
  const job = jobPath();
  await post(job, { password: PASSWORD });
  expect((await post("/api/workspace-backup/restore", { id: staged.id, confirmation: "REPLACE" })).status).toBe(409);
  busy = false;
  maintenance.pendingRestore = true;
  maintenance.active = true;
  expect(await settled(job)).toMatchObject({ state: "failed", status: 503 });
  expect(archive.create).not.toHaveBeenCalled();
});

it("drops a queued export its requester cancels, and keeps it from another session", async () => {
  const release = maintenance.request();
  const job = jobPath();
  await post(job, { password: PASSWORD });
  const other = sessions.issue({ label: "Other admin", scopes: ["admin", "client"] });
  expect((await ask(job, "GET", other.token)).status).toBe(404);
  await ask(job, "DELETE", other.token);
  expect((await ask(job)).status).toBe(200);
  expect((await ask(job, "DELETE")).status).toBe(200);
  expect((await ask(job)).status).toBe(404);
  release();
  await pause(600);
  expect(archive.create).not.toHaveBeenCalled();
});

it("makes no archive for a session revoked while its export waited", async () => {
  const release = maintenance.request();
  const job = jobPath();
  await post(job, { password: PASSWORD });
  sessions.revoke(admin.session.id);
  release();
  await pause(600);
  expect(archive.create).not.toHaveBeenCalled();
});

it("refuses a plain export during a write at once, as before", async () => {
  const release = maintenance.request();
  expect((await post("/api/workspace-backup/export", { password: PASSWORD })).status).toBe(409);
  release();
});

it("does not broaden maintenance exemptions beyond the three exact session routes", () => {
  for (const [method, path] of [["GET", "/api/auth/sessions"], ["POST", "/api/auth/logout"], ["DELETE", "/api/auth/sessions/fixture-id"], ["GET", "/api/me/sessions"], ["DELETE", "/api/me/sessions/fixture-id"]]) expect(isWorkspaceBackupSessionControl(method, path)).toBe(true);
  for (const [method, path] of [["POST", "/api/auth/sessions"], ["GET", "/api/auth/logout"], ["DELETE", "/api/auth/sessions"], ["DELETE", "/api/auth/sessions/id/extra"], ["GET", "/api/auth/sessions/"], ["POST", "/api/auth/pairing"], ["PATCH", "/api/settings"]]) expect(isWorkspaceBackupSessionControl(method, path)).toBe(false);
});

it("keeps a validated stage after rejecting a malformed or oversized upload", async () => {
  const uploaded = await fetch(`${url}/api/workspace-backup/upload`, { method: "POST", headers: { authorization: `Bearer ${admin.token}` }, body: "fixture bytes" }).then((response) => response.json()) as { id: string };
  const preview = await post("/api/workspace-backup/preview", { id: uploaded.id, password: PASSWORD }).then((response) => response.json()) as { id: string };
  for (const length of ["0", String(MAX_WORKSPACE_BACKUP_UPLOAD_BYTES + 1)]) {
    const status = await new Promise<number>((resolve, reject) => {
      const upload = request(`${url}/api/workspace-backup/upload`, { method: "POST", headers: { authorization: `Bearer ${admin.token}`, "content-length": length }, signal: AbortSignal.timeout(5000) }, (response) => { response.resume(); resolve(response.statusCode!); });
      upload.on("error", reject);
      upload.end();
    });
    expect(status).toBe(413);
    expect(existsSync(join(dataDir, ".backups", preview.id))).toBe(true);
  }
  expect((await post("/api/workspace-backup/restore", { id: preview.id, confirmation: "REPLACE" })).status).toBe(200);
  expect(archive.commit).toHaveBeenCalledWith(dataDir, preview.id);
});

it("accepts drafts between 1 and 2 MiB and enforces the preference cap in UTF-8 bytes", async () => {
  const clientState = { "omb-drafts": "a".repeat(1536 * 1024) };
  const exported = await post("/api/workspace-backup/export", { password: PASSWORD, clientState });
  expect(exported.status).toBe(200);
  expect(((await exported.json()) as { filename: string }).filename).toMatch(/\.sagaxbackup$/);
  expect(archive.create.mock.calls[0][1].clientState).toEqual(clientState);
  // Fits the request framing allowance but exceeds the preference byte cap;
  // JavaScript string.length alone would accept it.
  const tooLarge = { "omb-drafts": "é".repeat(1024 ** 2) };
  const rejected = await post("/api/workspace-backup/export", { password: PASSWORD, clientState: tooLarge });
  expect(rejected.status).toBe(413);
  expect((await rejected.json() as { error: string }).error).toContain("2 MB backup preference limit");
  expect(archive.create).toHaveBeenCalledOnce();
  expect(readdirSync(join(dataDir, ".backups"))).toHaveLength(1);
});

it("restarts itself after a restore when the server can, and says so on status", async () => {
  onRestart = vi.fn();
  const status = await fetch(`${url}/api/workspace-backup/status`, { headers: { authorization: `Bearer ${admin.token}` } });
  expect(await status.json()).toMatchObject({ restarts: true });
  const uploaded = await fetch(`${url}/api/workspace-backup/upload`, { method: "POST", headers: { authorization: `Bearer ${admin.token}` }, body: "fixture bytes" }).then((response) => response.json()) as { id: string };
  const preview = await post("/api/workspace-backup/preview", { id: uploaded.id, password: PASSWORD }).then((response) => response.json()) as { id: string };
  const restored = await post("/api/workspace-backup/restore", { id: preview.id, confirmation: "REPLACE" });
  expect(restored.status).toBe(200);
  expect(await restored.json()).toMatchObject({ restarting: true });
  expect(onRestart).toHaveBeenCalledOnce();
});

it("says what the last restore asks to reconnect, by category and count only", async () => {
  const reconnect = { engines: { count: 2, people: 1 }, github: { count: 1 } };
  const routes = createWorkspaceBackupRoutes({
    dataDir, appVersion: "0.1.71", restored: { restored: true, id: "11111111-1111-4111-8111-111111111111", summary: { reconnect } },
    readBody: async () => ({}), authorized: () => true, status: () => ({ busy: false, pendingRestore: false }),
    exclusive: (work) => work(),
  });
  let body = "";
  const res = { setHeader: vi.fn(), writeHead: vi.fn(), end: (text: string) => { body = text; } };
  const handled = await routes({ method: "GET" } as IncomingMessage, res as unknown as ServerResponse, "/api/workspace-backup/status", { kind: "local" } as unknown as RequestAuth);
  expect(handled).toBe(true);
  expect(JSON.parse(body)).toMatchObject({ lastRestoreId: "11111111-1111-4111-8111-111111111111", lastRestoreReconnect: reconnect });
});

it("resumes a download from the first missing byte", async () => {
  const { id } = await post("/api/workspace-backup/export", { password: PASSWORD }).then(r => r.json()) as { id: string };
  const response = await fetch(`${url}/api/workspace-backup/download/${id}`, {
    headers: { authorization: `Bearer ${admin.token}`, range: "bytes=8-" },
  });
  expect(response.status).toBe(206);
  expect(await response.text()).toBe("encrypted bytes");
});

it("resumes without duplicating a part and scopes preview jobs to the sender", async () => {
  const id = randomUUID();
  const upload = `${url}/api/workspace-backup/uploads/${id}`;
  const headers = { authorization: `Bearer ${admin.token}` };
  const other = sessions.issue({ label: "Second fixture", scopes: ["admin", "client"] });
  const foreign = { authorization: `Bearer ${other.token}` };
  const put = (offset: number, body: string) => fetch(`${upload}?offset=${offset}&total=6`, { method: "PUT", headers, body });
  expect(await (await put(0, "abc")).json()).toMatchObject({ received: 3, complete: false });
  expect((await put(0, "abc")).status).toBe(409);
  expect((await fetch(upload, { headers: foreign })).status).toBe(404);
  expect(await (await fetch(upload, { headers })).json()).toMatchObject({ received: 3 });
  expect(await (await put(3, "def")).json()).toMatchObject({ received: 6, complete: true });
  const job = "/api/workspace-backup/preview-jobs/" + randomUUID();
  const body = { id, password: PASSWORD };
  expect((await post(job, body)).status).toBe(202);
  expect((await post(job, body)).status).toBe(202);
  expect((await fetch(url + job, { headers: foreign })).status).toBe(404);
  expect(await (await fetch(url + job, { headers })).json()).toMatchObject({ state: "ready" });
  expect(archive.stage).toHaveBeenCalledOnce();
});

it("restarts a stale range and rejects a range past the archive", async () => {
  const { id } = await post("/api/workspace-backup/export", { password: PASSWORD }).then(r => r.json()) as { id: string };
  const download = `${url}/api/workspace-backup/download/${id}`;
  const get = (range: string, validator?: string) => fetch(download, {
    headers: { authorization: `Bearer ${admin.token}`, range, ...(validator ? { "if-range": validator } : {}) },
  });
  const first = await get("bytes=0-6");
  expect(first.status).toBe(206);
  expect(await first.text()).toBe("fixture");
  const etag = first.headers.get("etag");
  expect(etag).toBeTruthy();
  const next = await get("bytes=8-", etag!);
  expect(next.status).toBe(206);
  expect(await next.text()).toBe("encrypted bytes");
  const stale = await get("bytes=8-", '"stale"');
  expect(stale.status).toBe(200);
  const full = await stale.text();
  expect(full).toBe("fixture encrypted bytes");
  const past = await get(`bytes=${full.length}-`);
  expect(past.status).toBe(416);
  expect(past.headers.get("content-range")).toBe(`bytes */${full.length}`);
});

it("removes a cancelled partial upload and refuses to preview incomplete bytes", async () => {
  const id = randomUUID();
  const upload = `${url}/api/workspace-backup/uploads/${id}`;
  const headers = { authorization: `Bearer ${admin.token}` };
  const part = await fetch(upload + "?offset=0&total=7", { method: "PUT", headers, body: "abc" });
  expect(part.status).toBe(200);
  expect((await post("/api/workspace-backup/preview-jobs/" + randomUUID(), { id, password: PASSWORD })).status).toBe(404);
  expect(archive.stage).not.toHaveBeenCalled();
  expect((await fetch(upload, { method: "DELETE", headers })).status).toBe(200);
  expect((await fetch(upload, { headers })).status).toBe(404);
  expect(readdirSync(join(dataDir, ".backups", "uploads"))).toEqual([]);
});

it("accepts 50 GiB of workspace data within a single GCM stream", () => {
  expect(MAX_WORKSPACE_BACKUP_BYTES).toBe(50 * 1024 ** 3);
  expect(MAX_WORKSPACE_BACKUP_UPLOAD_BYTES).toBeGreaterThan(MAX_WORKSPACE_BACKUP_BYTES);
  expect(MAX_WORKSPACE_BACKUP_UPLOAD_BYTES).toBeLessThan((2 ** 32 - 2) * 16);
});

it("asks again after a lost first answer, and drops the job when the page leaves", async () => {
  const release = maintenance.request();
  const asked: string[] = [];
  const real = timedApi(5_000);
  let lost = false;
  const api = async <T,>(path: string, init?: RequestInit): Promise<T> => {
    asked.push(`${init?.method ?? "GET"} ${path}`);
    const answer = await real<T>(path, init);
    if (!lost) { lost = true; throw new TypeError("connection cut"); }
    return answer;
  };
  const page = new AbortController();
  const exporting = followBackupExport({ password: PASSWORD, clientState: {} }, { api, signal: page.signal, wait: () => pause(50) });
  const failed = expect(exporting).rejects.toThrow();
  await pause(400);
  expect(asked[1]).toBe(asked[0]);
  page.abort();
  await failed;
  await pause(100);
  expect(asked.at(-1)).toMatch(/^DELETE /);
  release();
  await pause(600);
  expect(archive.create).not.toHaveBeenCalled();
});
