import { randomUUID } from "node:crypto";
import { createWriteStream, existsSync, lstatSync, mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import type { WorkspaceBackupPreviewStatus, WorkspaceBackupReconnect } from "../../shared/workspace-backup.ts";
import { WORKSPACE_BACKUP_CLIENT_KEYS } from "../../shared/workspace-backup-client.ts";
import {
  createWorkspaceBackup, commitPendingWorkspaceRestore,
  MAX_WORKSPACE_BACKUP_UPLOAD_BYTES,
  removeWorkspaceBackupJob,
  type WorkspaceBackupSummary,
} from "../workspace-backup.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { ownSessionRequest } from "../routes/auth-http.ts";
import { createExportJobs, type ExportAsker, type ExportInput } from "./workspace-backup-export-jobs.ts";
import type { MaintenanceQueue } from "./workspace-backup-maintenance.ts";

import { diskErrorText, freeBytes, NO_ROOM_TEXT, noRoomText, sendFile, stageWorkspaceBackupInWorker, UPLOAD_ROOM_FACTOR, uploadPartOf, writeUploadPart } from "./workspace-backup-transfer.ts";

const PREFIX = "/api/workspace-backup";
const MAX_UPLOAD_BYTES = MAX_WORKSPACE_BACKUP_UPLOAD_BYTES;
const MAX_CLIENT_STATE_BYTES = 2 * 1024 ** 2;
const EXPIRES_MS = 60 * 60_000;
/** How long an upload in parts is kept after its last part while it is not whole: the page gives one up within minutes
 * of its last part, and what is left of it is gigabytes nobody can use. */
const UPLOAD_IDLE_MS = 15 * 60_000;
/** An upload that took a part this lately is still under way: another from the same owner waits for it. One quiet for
 * longer was left behind (a closed tab, a crash) or waits for its password to be typed again, and gives way as before. */
const UPLOAD_ACTIVE_MS = 2 * 60_000;
/** How often what has expired is removed, with any upload file nothing here holds. */
const SWEEP_MS = 60_000;
const passwordSchema = z.string().min(12, "Use a password of at least 12 characters.").max(1024);
const failure = (message: string, status = 400) => Object.assign(new Error(message), { status });
/** `uploading`: a backup file arriving in parts (`received` of `total` bytes so far); it is an `upload` once whole. */
/** `writing`: a part is being written into its file; `opening`: the check is reading its file. While either goes on the
 * file is not taken away under it: `gone` says to remove it when that ends, and `stop` ends a part's writing. */
type Artifact = { owner: string; kind: "download" | "uploading" | "upload" | "staged"; path?: string; expires: number; summary?: WorkspaceBackupSummary; received?: number; total?: number; writing?: boolean; opening?: boolean; gone?: boolean; stop?: AbortController; active?: number; purpose?: ExportInput["purpose"] };
function backupError(error: unknown) {
  return {
    error: error instanceof z.ZodError ? error.issues[0]?.message ?? "Invalid backup request." : noRoomText(error) ?? diskErrorText(error) ?? (error instanceof Error ? error.message : "Backup failed."),
  };
}
type RestoreResult = { id?: string; restored?: boolean; safetyCopyPath?: string; clientState?: Record<string, string>; summary?: { reconnect?: WorkspaceBackupReconnect } };

/** Session-only controls remain usable while the workspace is locked. Their
 * excluded session file is not part of the snapshot or replacement. */
export function isWorkspaceBackupSessionControl(method: string, path: string): boolean {
  return (method === "GET" && path === "/api/auth/sessions") ||
    (method === "POST" && path === "/api/auth/logout") ||
    (method === "DELETE" && /^\/api\/auth\/sessions\/[\w-]+$/.test(path)) ||
    ownSessionRequest(method, path) !== null;
}

/** The backup routes take the workspace themselves (workspaceMaintenance.run),
 * so the open-request counter in server/index.ts leaves them out (#1909). */
export function isWorkspaceBackupRoute(path: string): boolean {
  return path.startsWith(`${PREFIX}/`);
}

/** An export delegate cannot upload, preview or restore a backup. */
export function isWorkspaceRestoreRoute(path: string): boolean {
  return /^\/api\/workspace-backup\/(?:uploads?|preview(?:-jobs)?|restore)(?:\/|$)/.test(path);
}

/** All routes remain admin-only in request-auth. Passwords and raw credential
 * metadata never appear in URLs, responses, logs, or event broadcasts. */
export function createWorkspaceBackupRoutes(options: {
  dataDir: string;
  appVersion: string;
  readBody: (req: IncomingMessage, limit?: number) => Promise<unknown>;
  exclusive: <T>(work: () => Promise<T>, keepLocked?: boolean, queue?: MaintenanceQueue) => Promise<T>;
  authorized: (req: IncomingMessage, auth: RequestAuth) => boolean;
  status: () => { busy: boolean; pendingRestore: boolean };
  restored: RestoreResult;
  /** My Cloud and other servers that can restart themselves after a restore. */
  restart?: () => void;
}) {
  // ponytail: one bounded set per server; transfers expire after an hour.
  const artifacts = new Map<string, Artifact>();
  const previewJobs = new Map<string, WorkspaceBackupPreviewStatus>();
  let operating = false;
  const json = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(body));
  };
  const owner = (auth: RequestAuth) => auth.kind === "session" ? auth.session.id : "local-owner";
  const check = (req: IncomingMessage, auth: RequestAuth) => {
    if (!options.authorized(req, auth)) throw failure("Your session changed. Reopen Backups and try again.", 403);
  };
  function remove(id: string, artifact: Artifact) {
    if (artifacts.get(id) === artifact) artifacts.delete(id);
    // A file being written or read is removed by whoever is doing that, once done (`settle`).
    if (artifact.writing || artifact.opening) { artifact.gone = true; artifact.stop?.abort(); return; }
    // Unless an upload begun since under the same id holds the file now.
    if (artifact.path && ![...artifacts.values()].some((held) => held.path === artifact.path)) { try { unlinkSync(artifact.path); } catch {} }
    if (artifact.kind !== "upload" && artifact.kind !== "uploading") { try { removeWorkspaceBackupJob(options.dataDir, id); } catch {} }
  }
  /** The writing or reading of an upload's file has ended: it is removed now if that was asked meanwhile. */
  function settle(id: string, artifact: Artifact) {
    artifact.writing = artifact.opening = false;
    artifact.stop = undefined;
    if (artifact.gone) remove(id, artifact);
  }
  // A crashed process has no in-memory transfer map. Reclaim only its old,
  // app-named jobs; never safety copies or pending/committed recovery state.
  function reclaimAbandoned() {
    const root = join(options.dataDir, ".backups");
    if (!existsSync(root) || lstatSync(root).isSymbolicLink()) return;
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^[a-f0-9-]{36}$/.test(entry.name)) continue;
      if (statSync(join(root, entry.name)).mtimeMs + EXPIRES_MS > Date.now()) continue;
      try { removeWorkspaceBackupJob(options.dataDir, entry.name); } catch { /* May belong to a recoverable restore. */ }
    }
    const uploads = join(root, "uploads");
    if (!existsSync(uploads) || lstatSync(uploads).isSymbolicLink()) return;
    for (const entry of readdirSync(uploads, { withFileTypes: true })) {
      // New uploads are .sagaxbackup. Older .ombbackup uploads are still reclaimed.
      if (!entry.isFile() || !/^[a-f0-9-]{36}\.(?:sagaxbackup|ombbackup)$/.test(entry.name)) continue;
      const file = join(uploads, entry.name);
      if (statSync(file).mtimeMs + EXPIRES_MS <= Date.now()) { try { unlinkSync(file); } catch {} }
    }
  }
  try { reclaimAbandoned(); } catch { /* Temporary-file cleanup must not prevent normal server startup. */ }
  function expire() {
    for (const [id, artifact] of artifacts) {
      if (artifact.expires > Date.now() || artifact.writing || artifact.opening) continue;
      remove(id, artifact);
    }
  }
  setInterval(() => { expire(); exportJobs.expire(); }, SWEEP_MS).unref();
  function replacePrevious(auth: RequestAuth, kinds: Artifact["kind"][], purpose?: ExportInput["purpose"]) {
    expire();
    for (const [id, artifact] of artifacts) if (artifact.owner === owner(auth) && kinds.includes(artifact.kind) && artifact.purpose === purpose) remove(id, artifact);
  }
  async function readExport(req: IncomingMessage): Promise<ExportInput> {
    // Allow the full preference budget plus the JSON envelope/password.
    const body = z.object({ password: passwordSchema, scope: z.enum(["full", "essentials"]).optional(), clientState: z.record(z.string(), z.string()).default({}), purpose: z.enum(["cloud"]).optional() }).parse(await options.readBody(req, MAX_CLIENT_STATE_BYTES + 8 * 1024));
    if (Buffer.byteLength(JSON.stringify(body.clientState)) > MAX_CLIENT_STATE_BYTES) throw failure("Saved drafts exceed the 2 MB backup preference limit.", 413);
    const clientState = Object.fromEntries(Object.entries(body.clientState).filter(([key]) => WORKSPACE_BACKUP_CLIENT_KEYS.includes(key as typeof WORKSPACE_BACKUP_CLIENT_KEYS[number])));
    return { password: body.password, clientState, scope: body.scope, purpose: body.purpose };
  }
  /** Makes one archive for download once the workspace can be taken: at once, or when `queue` lets it. */
  async function makeExport(asker: () => ExportAsker, queue?: MaintenanceQueue, started?: () => void) {
    const result = await options.exclusive(async () => {
      queue?.signal.throwIfAborted();
      const { req, auth, input } = asker();
      check(req, auth);
      started?.();
      replacePrevious(auth, ["download"], input.purpose);
      if (artifacts.size >= 4) throw failure("There are already four backup files in progress. Restart or wait an hour before creating another.", 409);
      return createWorkspaceBackup(options.dataDir, { password: input.password, scope: input.scope, clientState: input.clientState, appVersion: options.appVersion });
    }, false, queue);
    const { req, auth, input } = asker();
    try { check(req, auth); } catch (error) { removeWorkspaceBackupJob(options.dataDir, result.id); throw error; }
    artifacts.set(result.id, { owner: owner(auth), kind: "download", path: result.path, summary: result.summary, expires: Date.now() + EXPIRES_MS, purpose: input.purpose });
    return { id: result.id, filename: `Sagax-${result.summary.createdAt.slice(0, 10)}.sagaxbackup`, bytes: statSync(result.path).size, summary: result.summary };
  }
  const exportJobs = createExportJobs({
    produce: makeExport,
    // Taken only as the export runs: a waiting one leaves upload, preview and restore free.
    claim: () => {
      if (operating) return null;
      operating = true;
      return () => { operating = false; };
    },
    describe: backupError,
    discard: (id) => { const artifact = artifacts.get(id); if (artifact) remove(id, artifact); },
    idleMs: UPLOAD_IDLE_MS,
    keptMs: EXPIRES_MS,
  });
  /** Before an upload begins: one of the same owner's still under way (this computer's windows and the app itself are
   * one owner) is not taken from under it, and the newcomer is told to wait. Any other of theirs gives way to it. */
  function beginUpload(auth: RequestAuth) {
    expire();
    for (const artifact of artifacts.values()) {
      if (artifact.owner !== owner(auth)) continue;
      // Whole a moment ago is still under way: its check is about to be asked for.
      const underWay = (artifact.kind === "uploading" || artifact.kind === "upload") && (artifact.writing || Date.now() - (artifact.active ?? 0) < UPLOAD_ACTIVE_MS);
      if (underWay || artifact.opening) throw failure("Another backup is being uploaded here. Wait for it to finish, then try again.", 409);
    }
    replacePrevious(auth, ["uploading", "upload", "staged"]);
    if (artifacts.size >= 4) throw failure("There are already four backup files in progress. Restart or wait an hour before uploading another.", 409);
  }
  /** Refuses an upload of `total` bytes the disk has no room to keep and open, before a byte of it is kept. */
  function roomFor(directory: string, total: number) {
    const free = freeBytes(directory);
    if (free !== null && free < total * UPLOAD_ROOM_FACTOR) throw failure(NO_ROOM_TEXT, 413);
  }
  const get = (id: unknown, auth: RequestAuth, kind: Artifact["kind"]) => {
    expire();
    const artifact = typeof id === "string" ? artifacts.get(id) : undefined;
    if (!artifact || artifact.owner !== owner(auth) || artifact.kind !== kind) {
      throw failure("This backup has expired or belongs to another session. Select the file again.", 404);
    }
    return artifact;
  };
  async function operate<T>(work: () => Promise<T>): Promise<T> {
    if (operating) throw failure("Another backup operation is in progress. Wait for it to finish.", 409);
    operating = true;
    try { return await work(); } finally { operating = false; }
  }
  /** An uploaded backup, opened and checked; what `/preview` answers. */
  async function stagePreview(req: IncomingMessage, auth: RequestAuth, body: { id: string; password: string }) {
    const artifact = get(body.id, auth, "upload");
    if (artifact.opening) throw failure("Another backup operation is in progress. Wait for it to finish.", 409);
    let result: { id: string; summary: WorkspaceBackupSummary };
    try {
      result = await operate(() => { artifact.opening = true; return stageWorkspaceBackupInWorker(options.dataDir, artifact.path!, { password: body.password, currentAppVersion: options.appVersion }); });
    } catch (error) {
      // No room to open it: its file is not left holding what room there was.
      if (noRoomText(error)) artifact.gone = true;
      throw error;
    } finally { settle(body.id, artifact); }
    try {
      check(req, auth);
      // Cancelled while it was being opened.
      if (artifacts.get(body.id) !== artifact) throw failure("This backup has expired or belongs to another session. Select the file again.", 404);
    } catch (error) { removeWorkspaceBackupJob(options.dataDir, result.id); throw error; }
    try { unlinkSync(artifact.path!); } catch {}
    artifacts.delete(body.id);
    artifacts.set(result.id, { owner: owner(auth), kind: "staged", summary: result.summary, expires: Date.now() + EXPIRES_MS });
    return { id: result.id, summary: result.summary };
  }
  /** Where uploads are written, made if it is not there. */
  function uploadsFolder(): string {
    const root = join(options.dataDir, ".backups");
    mkdirSync(root, { recursive: true, mode: 0o700 });
    if (lstatSync(root).isSymbolicLink()) throw failure("Backup storage must not be a symbolic link.");
    const directory = join(root, "uploads");
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (lstatSync(directory).isSymbolicLink()) throw failure("Backup storage must not be a symbolic link.");
    return directory;
  }
  return async (req: IncomingMessage, res: ServerResponse, path: string, auth: RequestAuth): Promise<boolean> => {
    if (!path.startsWith(`${PREFIX}/`)) return false;
    res.setHeader("cache-control", "no-store");
    const method = req.method;
    try {
      check(req, auth);
      if (method === "GET" && path === `${PREFIX}/status`) {
        json(res, 200, {
          ...options.status(),
          ...(options.restart ? { restarts: true } : {}),
          lastRestoreId: options.restored.restored ? options.restored.id : null,
          // what the last restore asks to reconnect (counts by category only)
          lastRestoreReconnect: options.restored.restored ? options.restored.summary?.reconnect ?? null : null,
          safetyCopyPath: options.restored.safetyCopyPath ?? null,
        });
        return true;
      }
      if (method === "POST" && path === `${PREFIX}/client-state`) {
        const body = z.object({ restoreId: z.string().uuid() }).parse(await options.readBody(req));
        check(req, auth);
        if (!options.restored.restored || body.restoreId !== options.restored.id) throw failure("This restore has not completed. Restart Sagax first.", 409);
        json(res, 200, { clientState: options.restored.clientState ?? {} });
        return true;
      }
      if (method === "POST" && path === `${PREFIX}/export`) {
        const input = await readExport(req);
        json(res, 200, await operate(() => makeExport(() => ({ req, auth, input }))));
        return true;
      }
      // The same, as a job asked after, which waits for writes in progress instead of being refused.
      const exportJob = /^\/api\/workspace-backup\/export-jobs\/([\w-]+)$/.exec(path);
      if (exportJob && (method === "GET" || method === "POST" || method === "DELETE")) {
        const id = z.string().uuid().parse(exportJob[1]).toLowerCase();
        if (method === "DELETE") { exportJobs.cancel(owner(auth), id); json(res, 200, { id }); return true; }
        if (method === "GET") { json(res, 200, exportJobs.ask(owner(auth), id, req, auth)); return true; }
        const input = await readExport(req);
        check(req, auth);
        if (options.status().pendingRestore) throw failure("A workspace restore is ready. Fully quit and reopen Sagax (or restart the hosted server) to finish.", 503);
        json(res, 202, exportJobs.start(owner(auth), id, { req, auth, input }));
        return true;
      }
      const download = /^\/api\/workspace-backup\/download\/([\w-]+)$/.exec(path);
      if (method === "GET" && download) {
        const artifact = get(download[1], auth, "download");
        // A large backup takes longer to download than a file is kept: while it is being sent, and for as long again
        // after (a download that was cut continues from where it stopped), it stays.
        const held = () => { artifact.expires = Math.max(artifact.expires, Date.now() + EXPIRES_MS); };
        held();
        const holding = setInterval(held, 60_000);
        holding.unref();
        try {
          await sendFile(req, res, artifact.path!, {
            "content-type": "application/octet-stream",
            "content-disposition": `attachment; filename="Sagax-${artifact.summary!.createdAt.slice(0, 10)}.sagaxbackup"`,
            "x-content-type-options": "nosniff",
          });
        } finally { clearInterval(holding); }
        return true;
      }
      const part = /^\/api\/workspace-backup\/uploads\/([\w-]+)$/.exec(path);
      if (part && (method === "GET" || method === "PUT" || method === "DELETE")) {
        const id = z.string().uuid().parse(part[1]).toLowerCase();
        expire();
        let artifact = artifacts.get(id);
        if (artifact && (artifact.owner !== owner(auth) || (artifact.kind !== "uploading" && artifact.kind !== "upload"))) artifact = undefined;
        const progress = (held: Artifact) => ({ id, received: held.received ?? 0, total: held.total ?? 0, complete: held.kind === "upload" });
        if (method === "GET") {
          if (!artifact) throw failure("This upload is no longer held. Select the file again.", 404);
          json(res, 200, progress(artifact));
          return true;
        }
        // Cancelled by whoever was sending it (a closed dialog, a failure it gave up on): nothing of it is kept.
        if (method === "DELETE") {
          if (artifact) remove(id, artifact);
          json(res, 200, { id });
          return true;
        }
        const { offset, total, length } = uploadPartOf(req, MAX_UPLOAD_BYTES);
        if (!artifact) {
          // Nothing of this session's under the id; one held for another session is never written over.
          if (offset !== 0 || artifacts.has(id)) throw failure("This upload is no longer held. Select the file again.", 404);
          beginUpload(auth);
          const directory = uploadsFolder(), file = join(directory, `${randomUUID()}.sagaxbackup`);
          roomFor(directory, total);
          // What an upload under this id left before is not continued: it starts over.
          writeFileSync(file, "", { flag: "wx", mode: 0o600 });
          artifact = { owner: owner(auth), kind: "uploading", path: file, expires: Date.now() + UPLOAD_IDLE_MS, received: 0, total, active: Date.now() };
          artifacts.set(id, artifact);
        }
        // A part sent again after its answer was lost, or sent out of turn: told where the upload stands.
        if (artifact.kind === "upload" || artifact.total !== total || artifact.received !== offset || artifact.writing) {
          req.resume();
          json(res, artifact.kind === "upload" && artifact.total === total ? 200 : 409, { ...progress(artifact), ...(artifact.kind === "upload" ? {} : { error: "This part of the upload was not the next one." }) });
          return true;
        }
        artifact.writing = true;
        artifact.stop = new AbortController();
        try {
          await writeUploadPart(req, artifact.path!, offset, length, artifact.stop.signal);
          check(req, auth);
          if (artifact.gone) throw failure("This upload is no longer held. Select the file again.", 404);
          artifact.received = offset + length;
          artifact.active = Date.now();
          if (artifact.received === total) artifact.kind = "upload";
          artifact.expires = Date.now() + (artifact.kind === "upload" ? EXPIRES_MS : UPLOAD_IDLE_MS);
        } catch (error) {
          // Kept for another try only when the part just stopped arriving. A full disk, a file that is gone, a session
          // that ended: sending it again cures none of them, and what was kept would hold the disk for nothing.
          if (!(error as { cut?: boolean } | null)?.cut) artifact.gone = true;
          throw error;
        } finally { settle(id, artifact); }
        json(res, 200, progress(artifact));
        return true;
      }
      if (method === "POST" && path === `${PREFIX}/upload`) {
        await operate(async () => {
          const length = Number(req.headers["content-length"]);
          if (!Number.isSafeInteger(length) || length <= 0 || length > MAX_UPLOAD_BYTES) throw failure("Select a backup containing no more than 50 GB of workspace data.", 413);
          beginUpload(auth);
          const directory = uploadsFolder();
          roomFor(directory, length);
          const id = randomUUID();
          const file = join(directory, `${id}.sagaxbackup`);
          let bytes = 0;
          try {
            const limit = new Transform({ transform(chunk, _encoding, callback) {
              bytes += chunk.length;
              callback(bytes > MAX_UPLOAD_BYTES ? failure("The backup is too large.", 413) : null, chunk);
            } });
            await pipeline(req.iterator({ destroyOnReturn: false }), limit, createWriteStream(file, { flags: "wx", mode: 0o600 }));
            if (bytes !== length) throw failure("The upload was incomplete. Select the file again.");
            check(req, auth);
            artifacts.set(id, { owner: owner(auth), kind: "upload", path: file, expires: Date.now() + EXPIRES_MS });
            json(res, 200, { id });
          } catch (error) { try { unlinkSync(file); } catch {} throw error; }
        });
        return true;
      }
      if (method === "POST" && path === `${PREFIX}/preview`) {
        const body = z.object({ id: z.string().uuid(), password: passwordSchema }).parse(await options.readBody(req));
        json(res, 200, await stagePreview(req, auth, body));
        return true;
      }
      // The same, as a job asked after: opening a large backup takes longer than a request is left open on the way here.
      const previewJob = /^\/api\/workspace-backup\/preview-jobs\/([\w-]+)$/.exec(path);
      if (previewJob && (method === "GET" || method === "POST")) {
        const key = `${owner(auth)}/${z.string().uuid().parse(previewJob[1]).toLowerCase()}`;
        const body = method === "POST" ? z.object({ id: z.string().uuid(), password: passwordSchema }).parse(await options.readBody(req)) : null;
        check(req, auth);
        const existing = previewJobs.get(key);
        if (existing) { json(res, body ? 202 : 200, existing); return true; }
        if (!body) throw failure("This backup check is no longer available. Validate the backup again.", 404);
        get(body.id, auth, "upload");
        if (operating) throw failure("Another backup operation is in progress. Wait for it to finish.", 409);
        const running = { state: "running" } as const;
        previewJobs.set(key, running);
        const finish = (status: WorkspaceBackupPreviewStatus) => { previewJobs.set(key, status); setTimeout(() => previewJobs.delete(key), EXPIRES_MS).unref(); };
        void stagePreview(req, auth, body).then((staged) => finish({ state: "ready", ...staged }), (error: unknown) => finish({ state: "failed", ...backupError(error) }));
        json(res, 202, running);
        return true;
      }
      if (method === "POST" && path === `${PREFIX}/restore`) {
        const body = z.object({ id: z.string().uuid(), confirmation: z.literal("REPLACE") }).parse(await options.readBody(req));
        get(body.id, auth, "staged");
        const result = await operate(() => options.exclusive(async () => {
          check(req, auth);
          return commitPendingWorkspaceRestore(options.dataDir, body.id);
        }, true));
        artifacts.delete(body.id);
        json(res, 200, { ...result, restoreId: body.id, ...(options.restart ? { restarting: true } : {}) });
        if (options.restart) {
          const restart = options.restart;
          if (res.closed) restart();
          else res.once("close", restart);
        }
        return true;
      }
      json(res, 404, { error: "Unknown backup operation." });
    } catch (error) {
      if (res.headersSent) { res.destroy(); return true; }
      json(res, error instanceof z.ZodError ? 400 : (error as { status?: number }).status ?? 400, backupError(error));
    }
    return true;
  };
}
