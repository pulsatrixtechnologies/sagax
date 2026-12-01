// An encrypted filesystem snapshot, not an additive import. The caller must
// quiesce writers before create/commit. Restore runs before config/store load.
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID, scrypt } from "node:crypto";
import {
  chmodSync, closeSync, constants, cpSync, createReadStream, createWriteStream, existsSync,
  fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync,
  readSync, realpathSync, renameSync, rmSync, writeFileSync, writeSync,
} from "node:fs";
import { isAbsolute, join, parse, posix, relative, resolve, sep, win32 } from "node:path";
import { homedir } from "node:os";
import { backup, DatabaseSync } from "node:sqlite";
import { cjkSearchText } from "./messages/cjk-search.ts";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { isMainThread, Worker } from "node:worker_threads";
import * as tar from "tar";
import { fromMarkdown } from "mdast-util-from-markdown";
import { writeFileAtomic } from "./atomic.ts";
import { exportPlainCopy, isAtRestTemp, pauseAtRestMigration, useExportedContentKeys } from "./encryption/content-at-rest.ts";
import { contentKeysForExport, unsealDatabaseCopy, type ExportedContentKey } from "./content-export.ts";
import { mergePrincipalFiles } from "./auth/principals.ts";
import { removeThreadTrees } from "./runtime/store.ts";
import {
  chatOfKeys, confidentialEngineSessionPath, dataEngineHomes, databaseSidecarOf, ENGINE_PURGE_DONE, ENGINE_PURGE_FILE,
  engineHomeOf, engineStoreFiltered, engineStoreKind, eventLogSessionIds, readPendingPurges, scrubEngineDatabase, taskEngineKeys, widenKeys,
} from "./engines/engine-transcripts.ts";
import { escapeAttribute, splitTranscriptAttachments } from "../src/lib/composer-attachments.ts";
import { WORKSPACE_BACKUP_CLIENT_KEYS } from "../shared/workspace-backup-client.ts";
import {
  CLAUDE_AUTH_FIELDS, configSecretCounts, confidentialDataScopePath, destinationSignInFile, disposableEngineHomePath, engineSettingsPath, ephemeralWorkspaceTokenPath, excludedWorkspaceAuthPath, liveDataEnginePath,
  portableWorkspaceConfig, ReconnectTally, redownloadedOrgLibraryPath, registrySettingsPath, restoredLibraryIndexPath, restoredWorkspaceConfig, savedSignInPath, secretCategory, withoutEngineSecrets, withoutRegistrySecrets,
} from "./backup/workspace-backup-policy.ts";
import { installationCapabilityBridge } from "./capabilities/installation-capability-bridge.ts";
import {
  INSTALLATION_CAPABILITIES_FILE, SKILLS_LIBRARY_INDEX_FORMAT, SKILLS_LIBRARY_INDEX_PART, SKILLS_LIBRARY_INDEX_VERSION, SKILLS_LIBRARY_RESTORE_IMPORT,
} from "../shared/capability-stores.ts";
import { WORKSPACE_BACKUP_RECONNECT, type WorkspaceBackupClientState, type WorkspaceBackupPrivateMetadata, type WorkspaceBackupReconnectCategory, type WorkspaceBackupSummary } from "../shared/workspace-backup.ts";
import { engineMacMetadataPath } from "./mac-metadata.ts";
import { LINE_COUNTS_FILE } from "./threads/log-line-count.ts";

export type { WorkspaceBackupSummary, WorkspaceBackupPrivateMetadata } from "../shared/workspace-backup.ts";
export const MAX_WORKSPACE_BACKUP_BYTES = 10 * 1024 ** 3;
export const MAX_WORKSPACE_BACKUP_FILES = 100_000;
export const MAX_WORKSPACE_BACKUP_UPLOAD_BYTES = MAX_WORKSPACE_BACKUP_BYTES + 256 * 1024 ** 2;
const MAX_METADATA_BYTES = 16 * 1024 ** 2;
const MAGIC = Buffer.from("OMB-WORKSPACE-1\n");
const HEADER_BYTES = MAGIC.length + 16 + 12;
const TAG_BYTES = 16;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const EXCLUDED = new Set([
  ".backups", "tools", "agent-browser-profiles", "cache", ".cache", "tmp", ".tmp", "dist-native", "tunnel-runtime",
  // a note to the next backup (CONFIDENTIAL_FORGOTTEN_MARKER), and the
  // room-handoff file the job runtime imported once (runtime/import-legacy.ts):
  // dead data whose briefs and results may be a confidential thread's
  "confidential-forgotten", "room-handoffs.json.migrated",
  // engine transcript purges left to retry, and the one-time purge's mark
  // (server/engines/engine-transcripts.ts): this machine's bookkeeping
  ENGINE_PURGE_FILE, ENGINE_PURGE_DONE,
  ".openmausbot-server-child", "environment-id", "sessions.json", "tunnel-account.json",
  "team-computers.json",
  // Identity provider grants (server/auth/idp-session.ts): bound to this server's
  // sessions, which are never carried over either.
  "idp-grants.enc", "idp-grants.key",
  // Typed-trigger poller passwords and ICS links (server/trigger-poller-
  // credentials.ts): like a trigger's signing secret, never carried over.
  "trigger-poller-credentials.enc",
  "openmausbot-server.lease", "box-create-requests.lock", "messages.db-wal", "messages.db-shm",
  // The job runtime's record (server/runtime/store.ts) is a SQLite database
  // like messages.db: snapshotted through the backup API, never its WAL.
  "runtime.db-wal", "runtime.db-shm",
  // This machine's decision-model log (server/decider/log.ts): local
  // measurement of what the classifier picked, not workspace data.
  "decider-log",
  // A Cloud home's record of who its owner was (server/cloud-owner.ts): this
  // machine's own, kept in place by a restore, which settles what it brought.
  "cloud-owner.json",
]);
// 2026-10-18 15:55 « Exclure tout » (workspace-backup-policy.ts savedSignInPath)
const NO_SECRET_NOTE = "No secret is included: engine sign-ins and API keys, provider keys, personal connections, the credential vault, MCP sign-ins, headers and environment values, GitHub tokens, cloud agent keys, trigger secrets, phone push registrations and signing keys. Settings are included. After a restore, reconnect what the reconnect list names; this device keeps its own.";
const EXCLUSION_NOTES = [
  "Device pairing, server identity, live leases and runtime files (existing destination identities are preserved).",
  NO_SECRET_NOTE,
  "Managed provider login homes and browser login profiles are not transferred. Destination connections are preserved.",
  "Downloaded tools and caches; these can be installed again.",
  "Installed dependency folders (node_modules) and symbolic links inside conversation work folders; reinstall or recreate them in the project.",
  "External project folders, CLI login homes, browser session homes, OS keychains, companion devices and other servers.",
  "VM/container disk layers and remote cloud data; durable files inside this workspace are included.",
];
const RESTORE_WARNING = "Restoring pauses routines, webhooks and calendar calls, and does not resume pending delegations, queued chat messages or queued runs. Definitions and historical receipts are retained; review before enabling them again.";

type Entry = { path: string; type: "file" | "directory"; size: number; mode: number; sha256?: string };
/** A part of the archive beside manifest.json and data/: a file the data
 * folder does not hold as such (docs/verification/workspace-backups.md
 * « Archive format »). */
type Part = { path: string; version: number; size: number; sha256: string; entries: number };
interface Manifest extends WorkspaceBackupPrivateMetadata {
  sourceDataDir: string;
  entries: Entry[];
  /** Absent from archives made before the part existed (0.8.33 and older). */
  parts?: { skillsLibraryIndex?: Part };
}
/** The organization skills library index as a backup reads it: its entries,
 * or unreadable on this launch (the sealed store's key is not available). */
export type SkillsLibraryIndexForBackup = { entries: Record<string, unknown> } | { unreadable: true };
interface RestoreJournal {
  id: string;
  phase: "applying" | "committed" | "rolled-back";
  existing: string[];
  incoming: string[];
}
export interface CreateWorkspaceBackupOptions {
  password: string;
  clientState?: WorkspaceBackupClientState;
  appVersion?: string;
  /** Unwrapped content keys, handed to the worker in memory so the message
   * snapshot is exported in the clear (docs/content-encryption.md). */
  contentKeys?: ExportedContentKey[];
  /** The organization skills library index, read on the main thread where
   * the installation store is open (skillsLibraryIndexForBackup). */
  skillsLibraryIndex?: SkillsLibraryIndexForBackup;
}
type CreatedWorkspaceBackup = { id: string; path: string; summary: WorkspaceBackupSummary };
export interface WorkspaceRestoreResult {
  restored: boolean;
  rolledBack?: boolean;
  id?: string;
  safetyCopyPath?: string;
  summary?: WorkspaceBackupSummary;
  clientState?: WorkspaceBackupClientState;
}
export type LastWorkspaceRestore = WorkspaceRestoreResult & { restored: true; id: string };

function excluded(name: string): boolean {
  return EXCLUDED.has(name) || excludedWorkspaceAuthPath(name) || name.startsWith("openmausbot-server.lease.") || name.startsWith("box-create-requests.lock.") || /^perm-[A-Za-z0-9_-]+\.sock$/.test(name);
}
function forbiddenArchivePath(path: string): boolean {
  const folded = path.toLowerCase();
  return excluded(folded.split("/")[0]) || excludedWorkspaceAuthPath(folded) ||
    (path !== folded && ["config.json", "webhooks.json"].includes(folded));
}
function preserved(name: string): boolean {
  // Existing WAL/SHM belong to the old database and must move into safety,
  // never accompany a different restored main database.
  const folded = name.toLowerCase();
  return excluded(folded) && !LIVE_DATABASE_SIDECARS.has(folded);
}
/** SQLite databases the snapshot copies through the backup API (a consistent
 * copy with committed WAL records), by name → the snapshot file. */
const SNAPSHOT_DATABASES: Record<string, string> = { "messages.db": "messages-snapshot.db", "runtime.db": "runtime-snapshot.db" };
const LIVE_DATABASE_SIDECARS = new Set(Object.keys(SNAPSHOT_DATABASES).flatMap((name) => [`${name}-wal`, `${name}-shm`]));
/** Left where it is by a restore. The session registry's open marker is this
 * machine's own (never exported or installed): a crash before the restore
 * still costs account sign-ins, as it would have without one. */
function keptInPlace(name: string): boolean {
  return preserved(name) || ["sessions.json.open", "sessions.json.unsynced"].includes(name.toLowerCase()) || destinationSignInFile(name);
}
/** Files a `*_FILE` variable names (a Docker secret, the Perspicax link
 * file `SAGAX_PERSPICAX_LINK_FILE`, a mail password) when they sit inside
 * the data folder: never exported, and left in place by a restore. */
function environmentSecretPaths(dataDir: string): Set<string> {
  const paths = new Set<string>();
  let root: string;
  try { root = realpathSync(dataDir); } catch { root = resolve(dataDir); }
  for (const [name, value] of Object.entries(process.env)) {
    if (!name.endsWith("_FILE") || typeof value !== "string" || !value.trim()) continue;
    const target = resolve(value.trim());
    for (const base of new Set([root, resolve(dataDir)])) {
      const path = relative(base, target).replaceAll("\\", "/");
      if (path && path !== ".." && !path.startsWith("../") && !isAbsolute(path)) paths.add(path);
    }
  }
  return paths;
}
function folder(path: string): void {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("The backup directory must be a real directory, not a symbolic link.");
  chmodSync(path, 0o700);
}
function backupRoot(dataDir: string): string {
  const root = resolve(dataDir);
  if (root === parse(root).root) throw new Error("A filesystem root cannot be a workspace backup target.");
  const stat = lstatSync(root);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("The workspace data directory must not be a symbolic link.");
  const path = join(root, ".backups");
  folder(path);
  return path;
}
function jobPath(dataDir: string, id: string): string {
  if (!ID.test(id)) throw new Error("Invalid workspace backup identifier.");
  const path = join(backupRoot(dataDir), id);
  if (entryExists(path)) {
    const stat = lstatSync(path);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Unsafe workspace backup job directory.");
  }
  return path;
}
function newJob(dataDir: string, id: string = randomUUID()): { id: string; directory: string } {
  const directory = jobPath(dataDir, id);
  mkdirSync(directory, { mode: 0o700 });
  return { id, directory };
}
function validRelative(path: string): boolean {
  return !!path && path.length <= 4096 && !isAbsolute(path) && !/[\\\0:]/.test(path) &&
    path.split("/").every((part) => !!part && part !== "." && part !== ".." && !/[. ]$/.test(part) &&
      !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));
}
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function entryExists(path: string): boolean {
  try { lstatSync(path); return true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; }
}
function privateJson(path: string): unknown {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_METADATA_BYTES) throw new Error("Workspace backup metadata is too large or is not a regular file.");
    return JSON.parse(readFileSync(fd, "utf8"));
  } finally { closeSync(fd); }
}
function writeJson(path: string, value: unknown): void {
  const text = JSON.stringify(value);
  if (Buffer.byteLength(text) > MAX_METADATA_BYTES) throw new Error("Workspace backup metadata exceeds the size limit.");
  writeFileAtomic(path, text, { mode: 0o600 });
}
function privateMetadata(manifest: Manifest): WorkspaceBackupPrivateMetadata {
  return { summary: manifest.summary, clientState: manifest.clientState };
}
function assertLocalAuthOutsideSnapshot(dataDir: string): void {
  const configPath = join(dataDir, "config.json");
  const config = existsSync(configPath) ? privateJson(configPath) : {};
  const instances = record(config) && record(config.instances) ? config.instances : {};
  // These are the concrete auth/home overrides read by current CLI drivers,
  // not a recursive guess at which arbitrary user settings contain secrets.
  const fields = ["HOME", "USERPROFILE", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "GROK_HOME", "KIMI_CODE_HOME", "HERMES_HOME", "FACTORY_HOME_OVERRIDE", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "LOCALAPPDATA"];
  const check = (value: unknown, field: string, home: string) => {
    if (typeof value !== "string" || !value.trim()) return;
    const text = value.trim();
    const expanded = text.startsWith("~/") || text.startsWith("~\\") ? join(home, text.slice(2)) : text;
    const resolved = resolve(expanded);
    const exists = entryExists(resolved);
    const path = relative(exists ? realpathSync(dataDir) : resolve(dataDir), exists ? realpathSync(resolved) : resolved).replaceAll("\\", "/");
    if (path === ".." || path.startsWith("../") || isAbsolute(path)) return;
    if (path && (excluded(path.split("/")[0]) || excludedWorkspaceAuthPath(path))) return;
    throw new Error(`Provider authentication storage (${field}) is inside backed-up workspace files. Move that login storage into the excluded providers folder or outside this workspace before backing up or restoring.`);
  };
  const environments = [process.env, ...Object.values(instances).filter(record).map((instance) => ({ ...process.env, ...(record(instance.environment) ? instance.environment : {}) }))];
  for (const environment of environments) {
    const home = String(environment.HOME || environment.USERPROFILE || homedir());
    for (const field of fields) check(environment[field], field, home);
  }
  for (const instance of Object.values(instances)) {
    if (!record(instance) || instance.driver !== "claudeAgent" || !record(instance.config)) continue;
    const environment = { ...process.env, ...(record(instance.environment) ? instance.environment : {}) };
    check(instance.config.configDir, "config.configDir", String(environment.HOME || environment.USERPROFILE || homedir()));
  }
}
function passwordKey(password: string, salt: Buffer): Promise<Buffer> {
  if (typeof password !== "string" || password.length < 12 || Buffer.byteLength(password) > 1024) {
    throw new Error("Use a backup password of at least 12 characters (at most 1024 bytes).");
  }
  return new Promise((resolveKey, reject) => {
    scrypt(password, salt, 32, { N: 131_072, r: 8, p: 1, maxmem: 256 * 1024 ** 2 }, (error, key) => {
      if (error) reject(error); else resolveKey(key);
    });
  });
}

// Open without following links and copy synchronously so this server cannot
// interleave a mutation. External writers are detected where stat permits.
function copyRegular(source: string, destination: string): { size: number; mode: number; sha256: string } {
  const input = openSync(source, constants.O_RDONLY | constants.O_NOFOLLOW);
  let output: number | undefined;
  try {
    const before = fstatSync(input);
    if (!before.isFile() || before.size > MAX_WORKSPACE_BACKUP_BYTES) throw new Error("A workspace file is not regular or exceeds the 10 GB backup limit.");
    const mode = before.mode & 0o100 ? 0o700 : 0o600;
    output = openSync(destination, "wx", mode);
    const chunk = Buffer.allocUnsafe(1024 * 1024);
    const hash = createHash("sha256");
    let size = 0;
    for (;;) {
      const count = readSync(input, chunk, 0, chunk.length, null);
      if (!count) break;
      size += count;
      if (size > before.size) throw new Error("A workspace file changed during backup. Stop its writer and retry.");
      hash.update(chunk.subarray(0, count));
      let offset = 0;
      while (offset < count) offset += writeSync(output, chunk, offset, count - offset);
    }
    const after = fstatSync(input);
    const current = lstatSync(source);
    if (size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs ||
      current.ino !== before.ino || current.dev !== before.dev || current.isSymbolicLink()) {
      throw new Error("A workspace file changed during backup. Stop its writer and retry.");
    }
    fsyncSync(output);
    return { size, mode, sha256: hash.digest("hex") };
  } finally {
    closeSync(input);
    if (output !== undefined) closeSync(output);
  }
}
/** A file's text when it is small enough to filter (64 MB), else null:
 * a larger one is copied as it is. */
function smallText(path: string): string | null {
  const stat = lstatSync(path);
  return stat.isFile() && stat.size <= 64 * 1024 ** 2 ? readFileSync(path, "utf8") : null;
}
function hashFile(path: string): string {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    if (!fstatSync(fd).isFile()) throw new Error("The workspace archive contains an unsafe file.");
    const hash = createHash("sha256");
    const chunk = Buffer.allocUnsafe(1024 * 1024);
    for (;;) {
      const count = readSync(fd, chunk, 0, chunk.length, null);
      if (!count) return hash.digest("hex");
      hash.update(chunk.subarray(0, count));
    }
  } finally { closeSync(fd); }
}
// ── confidential threads (server/threads/confidential-threads.ts) ───────────────
// A workspace backup is an export an admin downloads: a confidential
// thread's content never rides in it. Its task record stays (id, dates, the
// flag) so the roster restores whole, with its title replaced and nothing
// that summarizes it; its messages, read marks and follow-ups leave the
// message database (vacuumed, so no free page keeps them), and its event
// and native logs, legacy transcript, work folder and the attachments no
// other thread points at are left out.

export const CONFIDENTIAL_BACKUP_TITLE = "Confidential thread";
/** Left in the data folder when a confidential thread is deleted (or one
 * turns confidential): the next backup rebuilds and vacuums its database
 * copies, then removes it. */
export const CONFIDENTIAL_FORGOTTEN_MARKER = "confidential-forgotten";

/** The confidential threads named in a bots.json roster (by thread id, with their bot). */
export function confidentialRoster(value: unknown): Map<string, string> {
  const out = new Map<string, string>();
  if (!Array.isArray(value)) return out;
  for (const bot of value) {
    if (!record(bot) || typeof bot.id !== "string" || !Array.isArray(bot.tasks)) continue;
    for (const task of bot.tasks) if (record(task) && task.confidential === true && typeof task.threadId === "string") out.set(task.threadId, bot.id);
  }
  return out;
}

/** The roster as it goes into a backup: each confidential task reduced to
 * what restores it as an empty confidential thread. */
export function rosterWithoutConfidentialContent(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  return value.map((bot) => {
    if (!record(bot) || !Array.isArray(bot.tasks) || !bot.tasks.some((task) => record(task) && task.confidential === true)) return bot;
    return {
      ...bot,
      tasks: bot.tasks.map((task) => {
        if (!record(task) || task.confidential !== true) return task;
        const kept: Record<string, unknown> = { resumeCursors: {}, title: CONFIDENTIAL_BACKUP_TITLE };
        for (const key of ["threadId", "createdAt", "updatedAt", "confidential", "ownerPrincipalId", "projectId", "archivedAt", "pinned", "hidden", "approvalMode", "autoApprove", "alwaysAllow", "modelSelection", "cwd"]) {
          if (task[key] !== undefined) kept[key] = task[key];
        }
        return kept;
      }),
    };
  });
}

/** Remove the threads' rows from a snapshot of the message database, then
 * vacuum it. Returns the attachment names those messages pointed at that no
 * remaining message points at. */
export function stripConfidentialMessages(databasePath: string, threads: ReadonlySet<string>, forgotten = false): Set<string> {
  const unreferenced = new Set<string>();
  if ((!threads.size && !forgotten) || !existsSync(databasePath)) return unreferenced;
  const db = new DatabaseSync(databasePath);
  try {
    const candidates = new Set<string>();
    const hasMessages = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='messages'").get();
    if (hasMessages) {
      const read = db.prepare("SELECT json FROM messages WHERE thread_id = ?");
      for (const threadId of threads) {
        for (const row of read.iterate(threadId) as Iterable<{ json: string }>) {
          for (const match of row.json.matchAll(/attachments[\\/]+([A-Za-z0-9-]+\.[a-z0-9]{1,8})\b/g)) candidates.add(match[1]!);
          try {
            const message = JSON.parse(row.json) as { attachments?: Array<{ path?: unknown }> };
            for (const attachment of message.attachments ?? []) {
              const name = typeof attachment?.path === "string" ? attachment.path.replaceAll("\\", "/").split("/").pop() ?? "" : "";
              if (/^[A-Za-z0-9-]+\.[a-z0-9]{1,8}$/.test(name)) candidates.add(name);
            }
          } catch { /* a torn row: its text was matched above */ }
        }
      }
    }
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>).map((row) => row.name)
      .filter((name) => /^[A-Za-z0-9_]+$/.test(name) && (db.prepare(`PRAGMA table_info(${name})`).all() as Array<{ name: string }>).some((column) => column.name === "thread_id"));
    for (const table of tables) {
      const remove = db.prepare(`DELETE FROM ${table} WHERE thread_id = ?`);
      for (const threadId of threads) remove.run(threadId);
    }
    // the idempotency receipts of its turns ("<thread>:<turn>..."): copies of its digest rows
    if (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='command_receipts'").get()) {
      const remove = db.prepare("DELETE FROM command_receipts WHERE key >= ? AND key < ?");
      for (const threadId of threads) remove.run(`${threadId}:`, `${threadId};`);
    }
    // A delete only marks a row gone in the full-text index: its terms stay
    // in the index segments until a merge. Rebuilt from the rows that stay,
    // and vacuumed, the copy keeps nothing of a stripped thread, nor of a
    // confidential one deleted live since the last backup (`forgotten`).
    if (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='messages_fts'").get()) {
      db.exec("INSERT INTO messages_fts(messages_fts) VALUES ('rebuild')");
    }
    if (hasMessages) {
      const used = db.prepare("SELECT 1 FROM messages WHERE instr(json, ?) > 0 LIMIT 1");
      for (const name of candidates) if (!used.get(name)) unreferenced.add(name);
    }
    db.exec("VACUUM");
  } finally {
    db.close();
  }
  return unreferenced;
}

/** Remove from a snapshot of the job runtime's database (server/runtime/store.ts)
 * every teammate-work tree a confidential thread requested or ran work in:
 * its briefs, results, questions and answers are the thread's words. A
 * restore ends live work anyway, so whole trees go; then it is vacuumed. */
export function stripConfidentialRuntime(databasePath: string, threads: ReadonlySet<string>, forgotten = false): number {
  if ((!threads.size && !forgotten) || !existsSync(databasePath)) return 0;
  const db = new DatabaseSync(databasePath);
  try {
    db.exec("BEGIN");
    let removed = 0;
    try {
      removed = removeThreadTrees(db, threads);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    db.exec("VACUUM");
    return removed;
  } finally {
    db.close();
  }
}

/** The keys that find the engines' own transcripts of a data folder's
 * confidential threads (server/engines/engine-transcripts.ts): each one's id, its
 * folder's hashes and its session ids (its record, its event log), the
 * purges left to retry, widened over the engine homes in that folder.
 * `sourceDataDir` is where the folder was when the engines ran (an
 * archive's source). */
export function confidentialEngineKeys(root: string, roster: unknown, sourceDataDir: string = root, widen = true): Set<string> {
  const seed = new Set<string>();
  if (Array.isArray(roster)) {
    for (const bot of roster) {
      if (!record(bot) || typeof bot.id !== "string" || !Array.isArray(bot.tasks)) continue;
      for (const task of bot.tasks) {
        if (!record(task) || task.confidential !== true || typeof task.threadId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(task.threadId)) continue;
        const keys = taskEngineKeys({
          threadId: task.threadId,
          resumeCursors: record(task.resumeCursors) ? task.resumeCursors : {},
          engineSessions: Array.isArray(task.engineSessions) ? task.engineSessions.filter((id): id is string => typeof id === "string") : [],
        }, [join(sourceDataDir, "task-workspaces", bot.id, task.threadId)], eventLogSessionIds(join(root, "events", `${task.threadId}.ndjson`)));
        for (const key of keys) seed.add(key);
      }
    }
  }
  for (const pending of readPendingPurges(root)) for (const key of pending.keys) seed.add(key);
  return seed.size && widen ? widenKeys(dataEngineHomes(root), seed) : seed;
}

/** Whether a data-relative path belongs to a confidential thread. */
export function confidentialBackupPath(path: string, threads: ReadonlyMap<string, string>, attachments: ReadonlySet<string>): boolean {
  if (!threads.size) return false;
  const parts = path.split("/");
  if (parts[0] === "task-workspaces" && parts.length >= 3) return threads.get(parts[2]!) === parts[1];
  if ((parts[0] === "events" || parts[0] === "native") && parts.length === 2) return threads.has(parts[1]!.replace(/\.ndjson$/, ""));
  if (parts[0] === "tool-results" && parts.length >= 2) return threads.has(parts[1]!);
  if (parts.length === 1) {
    const legacy = /^messages-([A-Za-z0-9_-]+)\.json(?:\.imported)?$/.exec(parts[0]!);
    if (legacy) return threads.has(legacy[1]!);
  }
  if (parts[0] === "attachments" && parts.length === 2) return attachments.has(parts[1]!);
  return false;
}

function countJsonArray(path: string): number {
  if (!existsSync(path)) return 0;
  const value = privateJson(path);
  if (!Array.isArray(value)) throw new Error("A workspace roster is not a valid JSON array.");
  const ids = new Set<string>();
  for (const item of value) {
    if (!record(item) || typeof item.id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(item.id) || ids.has(item.id)) throw new Error("A workspace roster contains an invalid or duplicate identifier.");
    ids.add(item.id);
    if (item.threadId !== undefined && (typeof item.threadId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(item.threadId))) throw new Error("A workspace roster contains an invalid thread identifier.");
    if (item.tasks !== undefined && (!Array.isArray(item.tasks) || !item.tasks.every((task) => record(task) && typeof task.threadId === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(task.threadId)))) throw new Error("A workspace roster contains invalid task records.");
  }
  return value.length;
}
function databaseCounts(path: string): { threads: number; messages: number } {
  if (!existsSync(path)) return { threads: 0, messages: 0 };
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const check = db.prepare("PRAGMA quick_check").all();
    if (check.length !== 1 || Object.values(check[0])[0] !== "ok") throw new Error("The message database failed its integrity check.");
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('messages', 'thread_state')").all();
    if (tables.length !== 2) throw new Error("The backup does not contain a supported message database.");
    const counts = db.prepare("SELECT COUNT(*) AS messages, COUNT(DISTINCT thread_id) AS threads FROM messages").get()!;
    return { threads: Number(counts.threads), messages: Number(counts.messages) };
  } finally { db.close(); }
}

/** A secret left out of a backup, counted for the reconnect list: a
 * folder of phone registrations counts each person's file. */
/** Settings copied without their secrets: an engine's (withoutEngineSecrets)
 * and a project's npm or Yarn settings (withoutRegistrySecrets). */
const scrubbedSettingsPath = (path: string) => engineSettingsPath(path) || registrySettingsPath(path);
const withoutSettingsSecrets = (path: string, text: string) => registrySettingsPath(path) && !engineSettingsPath(path) ? withoutRegistrySecrets(path, text) : withoutEngineSecrets(path, text);
const settingsCategory = (path: string, text: string): WorkspaceBackupReconnectCategory =>
  registrySettingsPath(path) ? "files" : claudeSignedIn(path, text) ? "engines" : "engineSettings";

function tallySecret(reconnect: ReconnectTally, source: string, path: string): void {
  if (/^push-devices$/i.test(path)) {
    try {
      for (const name of readdirSync(source)) if (/\.json$/i.test(name)) reconnect.path(`push-devices/${name}`, "phones");
    } catch { /* not a folder */ }
    return;
  }
  reconnect.path(path);
}
/** Whether a Claude Code `.claude.json` names a signed-in account or key. */
function claudeSignedIn(path: string, text: string): boolean {
  if (!/(?:^|\/)\.claude\.json$/i.test(path)) return false;
  try {
    const value = JSON.parse(text) as unknown;
    return record(value) && CLAUDE_AUTH_FIELDS.some((key) => value[key] !== undefined);
  } catch { return false; }
}
/** The published pages and template links of a data folder: their links are
 * signed with keys that never leave the machine (published-pages.key,
 * template-links.key), so restored elsewhere they are shared again. */
function sharedLinkCount(root: string): number {
  let count = 0;
  for (const [file, key, field] of [["published-pages.json", "published-pages.key", "pages"], ["template-links.json", "template-links.key", "links"]] as const) {
    if (!existsSync(join(root, key)) || !existsSync(join(root, file))) continue;
    try {
      const value = privateJson(join(root, file));
      if (record(value) && Array.isArray(value[field])) count += value[field].length;
    } catch { /* an unreadable record file counts nothing */ }
  }
  return count;
}

/**
 * The organization skills library index of this data folder, for its own
 * archive part. Since lot 5 it lives in the sealed installation store
 * (installation-capabilities.enc), which a backup never carries: only the
 * `skillsLibrary` field is read here, never the store's MCP servers,
 * marketplaces or any other field. Before that migration the index is
 * skills-library/index.json, read the same way so a restore treats both
 * alike.
 */
export function skillsLibraryIndexForBackup(dataDir: string): SkillsLibraryIndexForBackup {
  const bridge = installationCapabilityBridge();
  if (bridge && resolve(bridge.store.location()) === resolve(dataDir, INSTALLATION_CAPABILITIES_FILE) && bridge.hasMigrated("skills-library-index")) {
    try {
      const entries = bridge.read().skillsLibrary;
      return { entries: record(entries) ? structuredClone(entries) : {} };
    } catch {
      return { unreadable: true };
    }
  }
  const path = join(dataDir, "skills-library", "index.json");
  if (!existsSync(path)) return { entries: {} };
  try {
    const entries = JSON.parse(readFileSync(path, "utf8")) as unknown;
    return record(entries) ? { entries } : { unreadable: true };
  } catch {
    return { unreadable: true };
  }
}

/** The existing maintenance gate owns exclusivity until this worker has exited.
 * Keep synchronous file validation/fsync intact, but off the request thread. */
export async function createWorkspaceBackup(dataDir: string, options: CreateWorkspaceBackupOptions): Promise<CreatedWorkspaceBackup> {
  const source = new URL("./workspace-backup.worker.ts", import.meta.url);
  // Assign ownership before the worker can create staging, including crashes
  // too early to send a job-created message back to this process.
  const jobId = randomUUID();
  let worker: Worker | undefined;
  let completed = false;
  // no file sealed or opened in place while the folder is copied
  const resumeAtRest = await pauseAtRestMigration();
  try {
    worker = new Worker(existsSync(source) ? source : new URL("./workspace-backup.worker.js", import.meta.url), {
      workerData: { dataDir, options: { ...options, contentKeys: options.contentKeys ?? contentKeysForExport(), skillsLibraryIndex: options.skillsLibraryIndex ?? skillsLibraryIndexForBackup(dataDir) }, jobId }, execArgv: [],
    });
    const result = await new Promise<CreatedWorkspaceBackup>((resolveBackup, reject) => {
      const failed = () => reject(new Error("The backup worker stopped before completing. Try again."));
      worker!.once("message", (reply: { result?: CreatedWorkspaceBackup; error?: string }) => {
        if (reply.result) resolveBackup(reply.result);
        else if (reply.error) reject(new Error(reply.error));
        else failed();
      });
      worker!.once("error", failed);
      worker!.once("exit", failed);
    });
    completed = true;
    return result;
  } finally {
    resumeAtRest();
    await worker?.terminate();
    // Reuse the guarded deletion path: never sweep other jobs or recovery.
    if (!completed && entryExists(join(dataDir, ".backups", jobId))) removeWorkspaceBackupJob(dataDir, jobId);
  }
}

/** Every content key id a database copy holds (before it is unsealed). */
function storedContentKeyIds(path: string): string[] {
  try {
    const db = new DatabaseSync(path, { readOnly: true });
    try { return (db.prepare("SELECT key_id FROM content_keys").all() as Array<{ key_id: string }>).map((row) => row.key_id); }
    finally { db.close(); }
  } catch {
    return [];
  }
}

/** Worker implementation; application callers use createWorkspaceBackup. */
export async function createWorkspaceBackupSnapshot(dataDir: string, options: CreateWorkspaceBackupOptions, jobId?: string): Promise<CreatedWorkspaceBackup> {
  if (Object.hasOwn(options, "credentials")) throw new Error("Workspace backups do not transfer credentials.");
  assertLocalAuthOutsideSnapshot(dataDir);
  const salt = randomBytes(16);
  const key = await passwordKey(options.password, salt);
  const job = newJob(dataDir, jobId);
  const snapshot = join(job.directory, "snapshot");
  folder(join(snapshot, "data"));
  const entries: Entry[] = [];
  const warnings = ["Stop external editors and managed desktops before exporting; files written outside this server cannot be frozen by the backup gate.", "Conversation text and user files are not redacted and may contain secrets you pasted. Keep the encrypted backup private.", RESTORE_WARNING];
  let bytes = 0;
  let skippedLinks = 0;
  let skippedDependencies = 0;
  let skippedWorkLinks = 0;
  let copiedLinks = 0;
  let skippedEngineStores = 0;
  let skippedEngineSettings = 0;
  // what the reconnect list names, by category (counts only)
  const reconnect = new ReconnectTally();
  const environmentSecrets = environmentSecretPaths(dataDir);
  try {
    const root = realpathSync(dataDir);
    const roster = existsSync(join(root, "bots.json")) ? privateJson(join(root, "bots.json")) : [];
    const confidential = confidentialRoster(roster);
    let confidentialAttachments = new Set<string>();
    // the engines' own transcripts of them (Claude Code's projects/*.jsonl,
    // Codex's rollouts and databases, …) in the engine homes of this folder
    const engineKeys = confidentialEngineKeys(root, roster);
    // A confidential thread deleted since the last backup left its words in
    // free pages and index segments of the live databases: clean the copies.
    const forgotten = existsSync(join(root, CONFIDENTIAL_FORGOTTEN_MARKER));
    // The caller closes its message handle after flushing, while maintenance
    // remains held. The native snapshot includes any committed WAL records.
    // The runtime's database is snapshotted the same way.
    for (const [name, snapshotName] of Object.entries(SNAPSHOT_DATABASES)) {
      const sourceDb = join(root, name);
      if (!existsSync(sourceDb)) continue;
      if (lstatSync(sourceDb).isSymbolicLink()) throw new Error(`The ${name === "messages.db" ? "message" : "runtime"} database must not be a symbolic link.`);
      // Another connection may still open this database meanwhile: a copy's
      // status poll counts its chats (cloud-move.ts workspaceContents). Its
      // open (WAL recovery) and close (checkpoint) keep a new reader out for a
      // moment, and without a busy timeout the first backup step fails at once
      // ("database is locked", or Node's "not an error"). Wait that moment out.
      const db = new DatabaseSync(sourceDb, { readOnly: true, timeout: 5_000 });
      // Node 26's native backup completion can wait for unrelated event-loop
      // activity after an async scrypt. A scoped pulse prevents an idle server
      // from waiting indefinitely; it owns no data and always stops here.
      const completionPulse = setInterval(() => {}, 25);
      try { await backup(db, join(snapshot, snapshotName)); }
      finally { clearInterval(completionPulse); db.close(); }
      const snapshotDb = new DatabaseSync(join(snapshot, snapshotName));
      try { snapshotDb.exec("PRAGMA journal_mode = DELETE"); } finally { snapshotDb.close(); }
      // sealed transcripts leave in the clear, inside the password-encrypted archive
      if (name === "messages.db") {
        const keys = options.contentKeys ?? contentKeysForExport();
        // the files and logs sealed at rest too (server/encryption/content-at-rest.ts), with
        // the same keys: a worker opens with them, never with the live keyring
        if (!isMainThread) useExportedContentKeys(keys, storedContentKeyIds(join(snapshot, snapshotName)));
        unsealDatabaseCopy(join(snapshot, snapshotName), keys);
      }
      if (name === "messages.db") confidentialAttachments = stripConfidentialMessages(join(snapshot, snapshotName), new Set(confidential.keys()), forgotten);
      if (name === "runtime.db") stripConfidentialRuntime(join(snapshot, snapshotName), new Set(confidential.keys()), forgotten);
    }
    const walk = (directory: string, prefix = "", chain: string[] = [root]) => {
      for (const name of readdirSync(directory).sort()) {
        if (!prefix && excluded(name)) { reconnect.path(name); continue; }
        const path = prefix ? `${prefix}/${name}` : name;
        // an at-rest replacement in progress, or the sealed originals kept while
        // a turn reads files plain (server/encryption/content-at-rest.ts): never content
        if (isAtRestTemp(name) || (!prefix && name === ".at-rest-originals")) continue;
        // a log folder's line counts are tied to this disk's files: counted again after a restore
        if (name === LINE_COUNTS_FILE) continue;
        if (excludedWorkspaceAuthPath(path)) { reconnect.path(path); continue; }
        if (ephemeralWorkspaceTokenPath(path) || redownloadedOrgLibraryPath(path) || restoredLibraryIndexPath(path) || liveDataEnginePath(path) || confidentialDataScopePath(path)) continue;
        // #3063: macOS metadata in an engine's extensions or skills (an
        // AppleDouble `._voice-guard.ts` pi tried to load) is never content
        if (engineMacMetadataPath(path)) continue;
        // no secret in a backup (2026-10-18, « Exclure tout »): an engine's
        // saved sign-in, a person's sealed stores, the workspace's keys, the
        // phones' push registrations; whoever restores reconnects them
        if (savedSignInPath(path)) { tallySecret(reconnect, join(directory, name), path); continue; }
        if (disposableEngineHomePath(path) || environmentSecrets.has(path)) continue;
        // Do not silently skip noncanonical source spellings: reject them so
        // a case-sensitive host cannot export auth paths active on Windows/Mac.
        if (forbiddenArchivePath(path)) throw new Error("A workspace filename conflicts with a protected authentication or runtime path.");
        if (confidentialBackupPath(path, confidential, confidentialAttachments)) continue;
        if (confidentialEngineSessionPath(path, engineKeys)) continue;
        if (!validRelative(path)) throw new Error("A workspace filename cannot be safely restored on supported platforms.");
        let source = join(directory, name);
        let stat = lstatSync(source);
        // an engine database is copied as a scrubbed snapshot (below), which
        // already holds what its journal committed
        const sidecarOf = engineKeys.size || forgotten ? databaseSidecarOf(path) : null;
        if (sidecarOf && engineStoreKind(sidecarOf, join(root, sidecarOf)) === "database") continue;
        // Installed dependencies come back from the project's lockfile, can
        // hold more files than this format allows, and are often a link an
        // agent made to another checkout's install. Leave them out.
        if (name === "node_modules" && (stat.isDirectory() || stat.isSymbolicLink())) {
          skippedDependencies++;
          continue;
        }
        // A conversation's work folder (task-workspaces/<bot>/<thread>) holds
        // what an agent made there, and agents link things in (another
        // checkout, a virtualenv). A link's target is not this workspace's
        // data, so the link is left out rather than failing the backup.
        if (stat.isSymbolicLink() && path.startsWith("task-workspaces/")) {
          skippedWorkLinks++;
          continue;
        }
        if (stat.isSymbolicLink()) {
          let target: string;
          try { target = realpathSync(source); } catch { throw new Error(`Cannot back up dangling symbolic link: ${path}`); }
          const rel = relative(root, target);
          if (rel === ".." || rel.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) || isAbsolute(rel)) {
            throw new Error(`Cannot back up symbolic link outside the workspace: ${path}`);
          }
          const portableRel = rel.replaceAll("\\", "/");
          // Only the app's disposable native-discovery links may be omitted.
          if (/^workspaces\/[^/]+\/\.(?:claude|agents|grok)\/skills\/[^/]+$/.test(path) &&
            portableRel.startsWith(`workspaces/${path.split("/")[1]}/skills/`)) {
            skippedLinks++;
            continue;
          }
          // A link a person made to something inside the same workspace is user
          // data: save what it points to. A link to another workspace, or to a
          // folder that contains it, is still refused.
          const workspace = /^workspaces\/[^/]+\//.exec(path)?.[0];
          if (!workspace || !portableRel.startsWith(workspace)) {
            throw new Error(`Cannot back up user-created symbolic link; replace it with regular files first: ${path}`);
          }
          if (chain.some((folder) => folder === target || folder.startsWith(`${target}${sep}`))) {
            throw new Error(`Cannot back up a symbolic link to the folder that contains it: ${path}`);
          }
          source = target;
          stat = lstatSync(source);
          copiedLinks++;
        }
        if (entries.length >= MAX_WORKSPACE_BACKUP_FILES) throw new Error("The workspace exceeds the 100,000-entry backup limit.");
        const destination = join(snapshot, "data", path);
        if (stat.isDirectory()) {
          folder(destination);
          entries.push({ path, type: "directory", size: 0, mode: 0o700 });
          walk(source, path, [...chain, source]);
        } else if (stat.isFile()) {
          let copied: { size: number; mode: number; sha256: string };
          // an engine home's own stores (server/engines/engine-transcripts.ts): its
          // databases are copied as compacted snapshots whenever a confidential
          // thread exists or one was deleted (no free page or WAL frame of it),
          // its histories, logs and chat records without the threads' entries
          const engineKind = (engineKeys.size || forgotten) && engineHomeOf(path) ? engineStoreKind(path, source) : null;
          const engineText = engineKind && engineKind !== "database" && engineKeys.size ? smallText(source) : null;
          if (engineKind && engineKind !== "database" && engineKeys.size && engineText === null) {
            // too large to filter here: left out rather than copied whole
            skippedEngineStores++;
            continue;
          }
          if (engineKind === "chat" && engineText !== null && chatOfKeys(engineText, engineKeys)) continue;
          let filtered = engineText === null || engineKind === "chat" || !engineKind || engineKind === "database" ? null : engineStoreFiltered(engineKind, engineText, engineKeys);
          if (scrubbedSettingsPath(path)) {
            // an engine's settings travel without their keys, tokens and
            // env or header values (Claude Code's .claude.json without its
            // signed-in account or API key login)
            const text = filtered ?? smallText(source);
            let scrubbed: string | null = null;
            try {
              if (text === null) throw new Error("too large");
              scrubbed = withoutSettingsSecrets(path, text);
            } catch {
              skippedEngineSettings++;
              reconnect.path(path, registrySettingsPath(path) ? "files" : "engineSettings");
              continue;
            }
            if (scrubbed !== null) {
              filtered = scrubbed;
              reconnect.path(path, settingsCategory(path, text));
            }
          }
          if (filtered !== null) {
            writeFileSync(destination, filtered, { mode: 0o600, flag: "wx" });
            copied = { size: lstatSync(destination).size, mode: 0o600, sha256: hashFile(destination) };
          } else if (engineKind === "database") {
            try {
              // a consistent copy (its WAL included), then without their rows
              const live = new DatabaseSync(source, { readOnly: true, timeout: 5_000, enableForeignKeyConstraints: false });
              try { live.prepare("VACUUM INTO ?").run(destination); } finally { live.close(); }
              scrubEngineDatabase(destination, engineKeys);
              chmodSync(destination, 0o600);
            } catch {
              // a database that cannot be copied clean is left out
              rmSync(destination, { force: true });
              skippedEngineStores++;
              continue;
            }
            copied = { size: lstatSync(destination).size, mode: 0o600, sha256: hashFile(destination) };
          } else if (path === "config.json" || path === "webhooks.json" || (path === "bots.json" && confidential.size)) {
            const value = privateJson(source);
            if (path === "config.json") {
              const counts = configSecretCounts(value);
              reconnect.count("providerKeys", counts.providerKeys);
              reconnect.count("mcp", counts.mcp);
              writeJson(destination, portableWorkspaceConfig(value));
            }
            else if (path === "bots.json") writeJson(destination, rosterWithoutConfidentialContent(value));
            else {
              if (!record(value)) throw new Error("Invalid webhook definitions in workspace backup.");
              // No credential leaves in a backup: the bearer hash, a migrated
              // token waiting to be copied, a typed trigger's signing secret.
              if (Array.isArray(value.webhooks)) for (const webhook of value.webhooks) if (record(webhook)) {
                if (["secretHash", "pendingToken", "signingSecret", "graphSubscription"].some((key) => webhook[key] !== undefined)) reconnect.count("triggers", 1);
                delete webhook.secretHash;
                delete webhook.pendingToken;
                delete webhook.signingSecret;
                // Bound to this server's Microsoft sign-in and secret.
                delete webhook.graphSubscription;
              }
              writeJson(destination, value);
            }
            copied = { size: lstatSync(destination).size, mode: 0o600, sha256: hashFile(destination) };
          } else {
            // sealed at rest (a memory file, an attachment, a log): its plaintext
            const plain = SNAPSHOT_DATABASES[path] ? null : exportPlainCopy(source, destination, path, stat.mode & 0o100 ? 0o700 : 0o600);
            copied = plain ? { size: plain.size, mode: stat.mode & 0o100 ? 0o700 : 0o600, sha256: plain.sha256 } : copyRegular(SNAPSHOT_DATABASES[path] ? join(snapshot, SNAPSHOT_DATABASES[path]) : source, destination);
          }
          bytes += copied.size;
          if (bytes > MAX_WORKSPACE_BACKUP_BYTES) throw new Error("The workspace exceeds the 10 GB backup limit.");
          entries.push({ path, type: "file", ...copied });
        } else throw new Error(`Cannot back up special or live runtime file: ${path}`);
      }
    };
    walk(root);
    // links signed with a key that stays on this machine change on another
    reconnect.count("sharedLinks", sharedLinkCount(root));
    if (skippedLinks) warnings.push(`${skippedLinks} managed skill discovery link(s) were omitted and are recreated by the app.`);
    if (skippedDependencies) warnings.push(`${skippedDependencies} installed dependency folder(s) (node_modules) were omitted; reinstall them in the project after restoring.`);
    if (skippedEngineStores) warnings.push(`${skippedEngineStores} engine history, log or database file(s) could not be copied without a confidential thread's entries and were omitted.`);
    if (skippedEngineSettings) warnings.push(`${skippedEngineSettings} engine settings file(s) could not be copied without their sign-in and were omitted.`);
    if (copiedLinks) warnings.push(`${copiedLinks} symbolic link(s) inside a workspace were saved as copies of what they point to; restoring creates regular files and folders there.`);
    if (skippedWorkLinks) warnings.push(`${skippedWorkLinks} symbolic link(s) in conversation work folders were omitted; what they point to is outside this backup.`);
    // The organization skills library index, its own part: the files under
    // skills-library/skills/ are in data/, their index is not (it lives in
    // the sealed installation store, which stays on this machine).
    const library = options.skillsLibraryIndex ?? skillsLibraryIndexForBackup(dataDir);
    let parts: Manifest["parts"];
    if ("entries" in library) {
      const text = JSON.stringify({ format: SKILLS_LIBRARY_INDEX_FORMAT, version: SKILLS_LIBRARY_INDEX_VERSION, entries: library.entries });
      if (Buffer.byteLength(text) > MAX_METADATA_BYTES) throw new Error("The skills library index is too large to back up.");
      const partPath = join(snapshot, SKILLS_LIBRARY_INDEX_PART);
      writeFileSync(partPath, text, { mode: 0o600, flag: "wx" });
      parts = { skillsLibraryIndex: { path: SKILLS_LIBRARY_INDEX_PART, version: SKILLS_LIBRARY_INDEX_VERSION, size: lstatSync(partPath).size, sha256: hashFile(partPath), entries: Object.keys(library.entries).length } };
    } else {
      warnings.push("The organization skills library index could not be read on this launch, so it is not in this backup: its skills come back as files without their library entries.");
    }
    const summary: WorkspaceBackupSummary = {
      format: "openmaus.workspace-backup", version: 1, id: job.id, createdAt: new Date().toISOString(),
      appVersion: options.appVersion ?? "unknown", files: entries.filter((entry) => entry.type === "file").length,
      directories: entries.filter((entry) => entry.type === "directory").length, bytes,
      bots: countJsonArray(join(snapshot, "data", "bots.json")), groups: countJsonArray(join(snapshot, "data", "groups.json")),
      ...databaseCounts(join(snapshot, "data", "messages.db")),
      exclusions: EXCLUSION_NOTES, warnings,
    };
    const reconnectList = reconnect.result();
    if (Object.keys(reconnectList).length) summary.reconnect = reconnectList;
    const manifest: Manifest = {
      summary, sourceDataDir: resolve(dataDir), clientState: options.clientState ?? {}, entries, ...(parts ? { parts } : {}),
    };
    writeJson(join(snapshot, "manifest.json"), manifest);
    // Validate our own output too: JSON serialization must never silently
    // discard metadata or produce a backup the importer cannot read.
    validateManifest(privateJson(join(snapshot, "manifest.json")));
    // New archives are .sagaxbackup. Import reads the encrypted bytes, so an
    // older .ombbackup file still opens.
    const path = join(job.directory, "workspace.sagaxbackup");
    const iv = randomBytes(12);
    const header = Buffer.concat([MAGIC, salt, iv]);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(header);
    writeFileSync(path, header, { mode: 0o600, flag: "wx" });
    // tar 8: create() returns a web ReadableStream; wrap it for the Node pipeline.
    const archive = tar.c({ cwd: snapshot, portable: true, strict: true }, ["manifest.json", "data", ...(parts?.skillsLibraryIndex ? [SKILLS_LIBRARY_INDEX_PART] : [])]);
    await pipeline(Readable.fromWeb(archive as Parameters<typeof Readable.fromWeb>[0]), cipher, createWriteStream(path, { flags: "a", mode: 0o600 }));
    const fd = openSync(path, "a");
    try { writeSync(fd, cipher.getAuthTag()); fsyncSync(fd); } finally { closeSync(fd); }
    rmSync(snapshot, { recursive: true, force: true });
    // this archive holds clean copies; a later delete marks it again
    if (forgotten) rmSync(join(root, CONFIDENTIAL_FORGOTTEN_MARKER), { force: true });
    return { id: job.id, path, summary };
  } catch (error) {
    rmSync(job.directory, { recursive: true, force: true });
    throw error;
  } finally { key.fill(0); }
}

function validateManifest(value: unknown): Manifest {
  if (!record(value) || !record(value.summary) || value.summary.format !== "openmaus.workspace-backup" || value.summary.version !== 1 ||
    typeof value.summary.id !== "string" || !ID.test(value.summary.id) || typeof value.summary.createdAt !== "string" ||
    !Number.isFinite(Date.parse(value.summary.createdAt)) || typeof value.summary.appVersion !== "string" ||
    typeof value.sourceDataDir !== "string" || !(posix.isAbsolute(value.sourceDataDir) || win32.isAbsolute(value.sourceDataDir)) ||
    value.sourceDataDir.length > 4096 || value.sourceDataDir.includes("\0") ||
    value.sourceDataDir === posix.parse(value.sourceDataDir).root || value.sourceDataDir === win32.parse(value.sourceDataDir).root ||
    value.sourceDataDir.replaceAll("\\", "/").split("/").some((part) => part === "." || part === "..") ||
    Object.keys(value).some((key) => !["summary", "sourceDataDir", "clientState", "entries", "parts"].includes(key)) ||
    Object.keys(value.summary).some((key) => !["format", "version", "id", "createdAt", "appVersion", "files", "directories", "bytes", "bots", "groups", "threads", "messages", "exclusions", "warnings", "reconnect"].includes(key)) || !record(value.clientState) ||
    !Object.values(value.clientState).every((item) => typeof item === "string") || !Array.isArray(value.entries) ||
    value.entries.length > MAX_WORKSPACE_BACKUP_FILES) throw new Error("Invalid or unsupported workspace backup metadata.");
  if (Object.keys(value.clientState).some((key) => !WORKSPACE_BACKUP_CLIENT_KEYS.includes(key as typeof WORKSPACE_BACKUP_CLIENT_KEYS[number])) ||
    Buffer.byteLength(JSON.stringify(value.clientState)) > 2 * 1024 ** 2) throw new Error("Invalid or oversized workspace client preferences.");
  for (const key of ["files", "directories", "bytes", "bots", "groups", "threads", "messages"] as const) {
    if (!Number.isSafeInteger(value.summary[key]) || (value.summary[key] as number) < 0) throw new Error("Invalid workspace backup summary.");
  }
  for (const key of ["exclusions", "warnings"] as const) {
    if (!Array.isArray(value.summary[key]) || !value.summary[key].every((item) => typeof item === "string")) throw new Error("Invalid workspace backup summary.");
  }
  if (value.summary.reconnect !== undefined) {
    const list = value.summary.reconnect;
    if (!record(list) || Object.entries(list).some(([category, entry]) => !(WORKSPACE_BACKUP_RECONNECT as readonly string[]).includes(category) || !record(entry) ||
      Object.keys(entry).some((field) => field !== "count" && field !== "people") || !Number.isSafeInteger(entry.count) || (entry.count as number) < 1 ||
      (entry.people !== undefined && (!Number.isSafeInteger(entry.people) || (entry.people as number) < 1)))) throw new Error("Invalid workspace backup summary.");
  }
  if (value.parts !== undefined) {
    const parts = value.parts;
    const part = record(parts) ? parts.skillsLibraryIndex : undefined;
    if (!record(parts) || Object.keys(parts).some((key) => key !== "skillsLibraryIndex") || (part !== undefined && (!record(part) ||
      Object.keys(part).some((key) => !["path", "version", "size", "sha256", "entries"].includes(key)) ||
      part.path !== SKILLS_LIBRARY_INDEX_PART || part.version !== SKILLS_LIBRARY_INDEX_VERSION ||
      !Number.isSafeInteger(part.size) || (part.size as number) < 0 || (part.size as number) > MAX_METADATA_BYTES ||
      typeof part.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(part.sha256) ||
      !Number.isSafeInteger(part.entries) || (part.entries as number) < 0))) throw new Error("Invalid or unsupported workspace backup part.");
  }
  const names = new Map<string, string>();
  let bytes = 0;
  let files = 0;
  for (const raw of value.entries) {
    if (!record(raw) || typeof raw.path !== "string" || !validRelative(raw.path) || forbiddenArchivePath(raw.path) ||
      Object.keys(raw).some((key) => !["path", "type", "size", "mode", "sha256"].includes(key)) ||
      !["file", "directory"].includes(String(raw.type)) || !Number.isSafeInteger(raw.size) || (raw.size as number) < 0 ||
      ![0o600, 0o700].includes(raw.mode as number) || names.has(raw.path.toLowerCase())) throw new Error("Unsafe or duplicate workspace backup entry.");
    names.set(raw.path.toLowerCase(), String(raw.type));
    if (raw.type === "file") {
      if (typeof raw.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(raw.sha256)) throw new Error("A backup file has no valid checksum.");
      bytes += raw.size as number;
      files++;
    } else if (raw.size !== 0) throw new Error("A backup directory has an invalid size.");
  }
  if (bytes > MAX_WORKSPACE_BACKUP_BYTES || bytes !== value.summary.bytes || files !== value.summary.files ||
    names.size - files !== value.summary.directories) {
    throw new Error("Workspace backup contents do not match their summary or exceed the limit.");
  }
  for (const path of names.keys()) {
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) if (names.get(parts.slice(0, i).join("/")) !== "directory") throw new Error("A backup entry has an unsafe parent.");
  }
  return value as unknown as Manifest;
}

async function decryptArchive(inputPath: string, plaintext: string, password: string): Promise<void> {
  const fd = openSync(inputPath, constants.O_RDONLY | constants.O_NOFOLLOW);
  let key: Buffer | undefined;
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size < HEADER_BYTES + TAG_BYTES || stat.size > MAX_WORKSPACE_BACKUP_UPLOAD_BYTES) throw new Error("Invalid or oversized workspace backup file.");
    const header = Buffer.alloc(HEADER_BYTES);
    const tag = Buffer.alloc(TAG_BYTES);
    if (readSync(fd, header, 0, header.length, 0) !== header.length || !header.subarray(0, MAGIC.length).equals(MAGIC) ||
      readSync(fd, tag, 0, tag.length, stat.size - TAG_BYTES) !== tag.length) throw new Error("This is not a supported encrypted workspace backup.");
    key = await passwordKey(password, header.subarray(MAGIC.length, MAGIC.length + 16));
    const decipher = createDecipheriv("aes-256-gcm", key, header.subarray(MAGIC.length + 16));
    decipher.setAAD(header);
    decipher.setAuthTag(tag);
    try {
      await pipeline(createReadStream(inputPath, { fd, autoClose: false, start: HEADER_BYTES, end: stat.size - TAG_BYTES - 1 }), decipher,
        createWriteStream(plaintext, { flags: "wx", mode: 0o600 }));
    } catch {
      throw new Error("The backup password is incorrect, or the backup file is damaged. Nothing was restored.");
    }
  } finally { key?.fill(0); closeSync(fd); }
}

async function inspectTar(path: string): Promise<Map<string, { type: string; size: number }>> {
  const fd = openSync(path, "r");
  const signature = Buffer.alloc(4);
  try { readSync(fd, signature, 0, 4, 0); } finally { closeSync(fd); }
  // This format is uncompressed tar. Reject auto-detected gzip and zstd
  // before tar's parser can inflate an authenticated but malicious
  // decompression bomb; tar is also told never to decompress (below).
  if ((signature[0] === 0x1f && signature[1] === 0x8b) || signature.equals(Buffer.from([0x28, 0xb5, 0x2f, 0xfd]))) {
    throw new Error("Compressed payloads are not supported in this workspace backup version.");
  }
  const entries = new Map<string, { type: string; size: number }>();
  const names = new Set<string>();
  let bytes = 0;
  let problem = "";
  // tar 8: readers detect compression; we already refuse gzip/zstd by signature.
  // onReadEntry remains an alias of onEntry.
  await tar.t({ file: path, strict: true, onReadEntry(entry) {
    const name = entry.type === "Directory" ? entry.path.replace(/\/$/, "") : entry.path;
    const expectedRoot = name === "manifest.json" || name === SKILLS_LIBRARY_INDEX_PART || name === "data" || name.startsWith("data/");
    // ReadEntry normalizes backslashes on Windows; inspect the raw header too
    // so the same hostile archive is rejected before extraction on every OS.
    const headerPath = entry.header?.path;
    if ((typeof headerPath === "string" && headerPath.includes("\\")) || !validRelative(name) || !expectedRoot || !["File", "Directory"].includes(entry.type) ||
      names.has(name.toLowerCase()) || entries.size >= MAX_WORKSPACE_BACKUP_FILES + 2 ||
      !Number.isSafeInteger(entry.size) || entry.size < 0 || (entry.type === "Directory" && entry.size !== 0)) {
      problem ||= "The archive contains unsafe, duplicate or unsupported entries.";
      return;
    }
    if ((name === "manifest.json" || name === SKILLS_LIBRARY_INDEX_PART) && (entry.type !== "File" || entry.size > MAX_METADATA_BYTES)) problem ||= "Invalid backup metadata file.";
    bytes += entry.size;
    if (bytes > MAX_WORKSPACE_BACKUP_BYTES + MAX_METADATA_BYTES) problem ||= "The archive exceeds the extracted size limit.";
    names.add(name.toLowerCase());
    entries.set(name, { type: entry.type, size: entry.size });
  } });
  if (problem) throw new Error(problem);
  if (entries.get("data")?.type !== "Directory" || entries.get("manifest.json")?.type !== "File") throw new Error("The archive has no workspace data or manifest.");
  for (const name of entries.keys()) {
    const parts = name.split("/");
    for (let i = 1; i < parts.length; i++) if (entries.get(parts.slice(0, i).join("/"))?.type !== "Directory") throw new Error("An archive entry has an unsafe parent.");
  }
  return entries;
}
/** The skills library index part of a staged archive, checked against its
 * manifest record (size, checksum, format, version, entry count), or null
 * when the archive has none. Its entries are adopted by the next boot under
 * the recovery's rules (capabilities-store-migration.ts). */
function readLibraryIndexPart(directory: string, manifest: Manifest): Record<string, unknown> | null {
  const part = manifest.parts?.skillsLibraryIndex;
  if (!part) return null;
  const path = join(directory, part.path);
  const stat = entryExists(path) ? lstatSync(path) : null;
  if (!stat || stat.isSymbolicLink() || !stat.isFile() || stat.size !== part.size || hashFile(path) !== part.sha256) throw new Error("The skills library index of this backup failed its checksum.");
  const value = privateJson(path);
  if (!record(value) || Object.keys(value).some((key) => !["format", "version", "entries"].includes(key)) ||
    value.format !== SKILLS_LIBRARY_INDEX_FORMAT || value.version !== SKILLS_LIBRARY_INDEX_VERSION || !record(value.entries) ||
    Object.keys(value.entries).length !== part.entries) throw new Error("Invalid or unsupported skills library index in this backup.");
  return value.entries;
}
function validateStaged(directory: string, expected?: Map<string, { type: string; size: number }>): Manifest {
  const manifest = validateManifest(privateJson(join(directory, "manifest.json")));
  const partCount = manifest.parts?.skillsLibraryIndex ? 1 : 0;
  if (expected && expected.size !== manifest.entries.length + 2 + partCount) throw new Error("Archive entries do not match the backup manifest.");
  if (expected && partCount && expected.get(SKILLS_LIBRARY_INDEX_PART)?.size !== manifest.parts!.skillsLibraryIndex!.size) throw new Error("Archive contents do not match the backup manifest.");
  if (!partCount && entryExists(join(directory, SKILLS_LIBRARY_INDEX_PART))) throw new Error("Staged workspace contains files absent from its manifest.");
  readLibraryIndexPart(directory, manifest);
  const declared = new Set(manifest.entries.map((entry) => entry.path));
  const inspect = (root: string, prefix = "") => {
    for (const name of readdirSync(root)) {
      const path = prefix ? `${prefix}/${name}` : name;
      if (!declared.has(path)) throw new Error("Staged workspace contains files absent from its manifest.");
      const stat = lstatSync(join(root, name));
      if (stat.isSymbolicLink()) throw new Error("Staged workspace contains a symbolic link.");
      if (stat.isDirectory()) inspect(join(root, name), path);
    }
  };
  inspect(join(directory, "data"));
  for (const entry of manifest.entries) {
    const path = join(directory, "data", entry.path);
    const stat = lstatSync(path);
    if (stat.isSymbolicLink() || (entry.type === "file" ? !stat.isFile() || stat.size !== entry.size : !stat.isDirectory())) {
      throw new Error("Staged workspace files do not match the backup manifest.");
    }
    if (expected) {
      const archive = expected.get(`data/${entry.path}`);
      if (!archive || archive.type !== (entry.type === "file" ? "File" : "Directory") || archive.size !== entry.size) throw new Error("Archive contents do not match the backup manifest.");
    }
    if (entry.type === "file" && hashFile(path) !== entry.sha256) throw new Error("A workspace backup file failed its checksum.");
    chmodSync(path, entry.mode);
  }
  const data = join(directory, "data");
  if (countJsonArray(join(data, "bots.json")) !== manifest.summary.bots || countJsonArray(join(data, "groups.json")) !== manifest.summary.groups) throw new Error("The backup roster does not match its summary.");
  if (existsSync(join(data, "config.json"))) {
    const config = privateJson(join(data, "config.json"));
    if (JSON.stringify(config) !== JSON.stringify(portableWorkspaceConfig(config))) throw new Error("Workspace backup contains non-portable connection settings.");
  }
  if (existsSync(join(data, "webhooks.json"))) {
    const value = privateJson(join(data, "webhooks.json"));
    if (!record(value) || Array.isArray(value.webhooks) && value.webhooks.some((webhook) => record(webhook) && ["secretHash", "pendingToken", "signingSecret"].some((key) => Object.hasOwn(webhook, key)))) throw new Error("Workspace backup contains webhook credentials.");
  }
  const counts = databaseCounts(join(data, "messages.db"));
  if (counts.messages !== manifest.summary.messages || counts.threads !== manifest.summary.threads) throw new Error("The message database does not match the backup summary.");
  return manifest;
}

export async function stageWorkspaceBackup(dataDir: string, archivePath: string, options: { password: string; currentAppVersion?: string }) {
  const job = newJob(dataDir);
  const plaintext = join(job.directory, "archive.tar");
  try {
    // No extraction, parser or metadata processing occurs until GCM final()
    // authenticates the complete encrypted file.
    await decryptArchive(archivePath, plaintext, options.password);
    const expected = await inspectTar(plaintext);
    const staged = join(job.directory, "staged");
    folder(staged);
    // tar 8: noChmod maps to chmod unset/false; compression is auto-detected.
    await tar.x({ file: plaintext, cwd: staged, strict: true, preservePaths: false, umask: 0o077, noChmod: true });
    const manifest = withoutConfidentialEngineSessions(staged, withoutConfidentialDataScopes(staged, withoutEngineCredentials(staged, validateStaged(staged, expected))));
    const versions = [manifest.summary.appVersion, options.currentAppVersion ?? ""].map((version) => /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(version)?.slice(1).map(Number));
    if (versions[0] && versions[1]) {
      for (let i = 0; i < 3; i++) {
        if (versions[0][i] > versions[1][i]) throw new Error("This backup was made by a newer Sagax version. Update the app before restoring it.");
        if (versions[0][i] < versions[1][i]) break;
      }
    }
    rmSync(plaintext);
    writeJson(join(job.directory, "ready.json"), { id: job.id, summary: manifest.summary });
    return { id: job.id, summary: manifest.summary };
  } catch (error) {
    rmSync(job.directory, { recursive: true, force: true });
    throw error;
  }
}

/** An archive from a release that exported secrets (the engines' sign-ins,
 * a person's sealed stores, the workspace's keys, phone registrations:
 * workspace-backup-policy.ts savedSignInPath) passed its checks whole; they
 * leave the staged copy at once, and the engines' settings lose their keys,
 * tokens and env or header values, with the manifest and summary recounted,
 * so no staged file keeps a secret on disk while a restore receipt holds the
 * job (prepareRestore filters them too). The preview lists what to
 * reconnect. */
function withoutEngineCredentials(staged: string, manifest: Manifest): Manifest {
  const data = join(staged, "data");
  const dropped = manifest.entries.filter((entry) => savedSignInPath(entry.path));
  const touched = new Set<string>();
  const unreadable = new Set<string>();
  const reconnect = new ReconnectTally(manifest.summary.reconnect);
  for (const entry of dropped) if (entry.type === "file") reconnect.path(entry.path, /^push-devices\//i.test(entry.path) ? "phones" : secretCategory(entry.path));
  for (const entry of manifest.entries) {
    if (entry.type !== "file" || !scrubbedSettingsPath(entry.path) || savedSignInPath(entry.path)) continue;
    const path = join(data, entry.path);
    try {
      const text = smallText(path);
      if (text === null) throw new Error("too large");
      const scrubbed = withoutSettingsSecrets(entry.path, text);
      if (scrubbed !== null) {
        writeFileSync(path, scrubbed, { mode: 0o600 });
        touched.add(entry.path);
        reconnect.path(entry.path, settingsCategory(entry.path, text));
      }
    } catch {
      // a settings file that cannot be read is not restored
      rmSync(path, { force: true });
      unreadable.add(entry.path);
      reconnect.path(entry.path, "engineSettings");
    }
  }
  if (!dropped.length && !touched.size && !unreadable.size) return manifest;
  for (const entry of dropped) rmSync(join(data, entry.path), { recursive: true, force: true });
  const gone = new Set([...dropped.map((entry) => entry.path), ...unreadable]);
  const entries: Entry[] = [];
  for (const entry of manifest.entries) {
    if (gone.has(entry.path)) continue;
    if (!touched.has(entry.path)) { entries.push(entry); continue; }
    const path = join(data, entry.path);
    entries.push({ ...entry, size: lstatSync(path).size, sha256: hashFile(path) });
  }
  const files = dropped.filter((entry) => entry.type === "file").length + unreadable.size;
  const reconnectList = reconnect.result();
  const summary: WorkspaceBackupSummary = {
    ...manifest.summary,
    files: entries.filter((entry) => entry.type === "file").length,
    directories: entries.filter((entry) => entry.type === "directory").length,
    bytes: entries.reduce((total, entry) => total + (entry.type === "file" ? entry.size : 0), 0),
    warnings: [
      ...manifest.summary.warnings,
      ...(files ? [`${files} file(s) in this backup hold secrets (sign-ins, keys, phone registrations) and are not restored. After the restore, reconnect what the reconnect list names.`] : []),
      ...(touched.size ? [`${touched.size} engine settings file(s) in this backup are restored without their keys, tokens and environment or header values.`] : []),
    ],
    ...(Object.keys(reconnectList).length ? { reconnect: reconnectList } : {}),
  };
  writeJson(join(staged, "manifest.json"), { ...manifest, entries, summary });
  return validateStaged(staged);
}

/** An archive from a release that exported a confidential thread's Data
 * folder (its sheet) passed its checks whole; the folder now leaves the
 * staged copy at once, with its manifest entries and summary counts, so
 * the restore preview counts nothing of it and no staged file keeps it on
 * disk while a restore receipt holds the job (prepareRestore filters it
 * too). */
function withoutConfidentialDataScopes(staged: string, manifest: Manifest): Manifest {
  const dropped = manifest.entries.filter((entry) => confidentialDataScopePath(entry.path));
  if (!dropped.length) return manifest;
  for (const entry of dropped) rmSync(join(staged, "data", entry.path), { recursive: true, force: true });
  const entries = manifest.entries.filter((entry) => !confidentialDataScopePath(entry.path));
  const summary = {
    ...manifest.summary,
    files: entries.filter((entry) => entry.type === "file").length,
    directories: entries.filter((entry) => entry.type === "directory").length,
    bytes: entries.reduce((total, entry) => total + (entry.type === "file" ? entry.size : 0), 0),
  };
  const next = { ...manifest, entries, summary };
  writeJson(join(staged, "manifest.json"), next);
  return validateStaged(staged);
}

/** An archive from a release that exported the engines' own transcripts
 * of its confidential threads (server/engines/engine-transcripts.ts) leaves them in
 * the staged copy at once: the entries their names give away, the lines of
 * prompt histories and logs, the rows of engine databases and Gemini-style
 * chat records of their sessions. The manifest follows, so the preview
 * counts nothing of them and a restore never installs them. */
function withoutConfidentialEngineSessions(staged: string, manifest: Manifest): Manifest {
  const data = join(staged, "data");
  const keys = confidentialEngineKeys(data, existsSync(join(data, "bots.json")) ? privateJson(join(data, "bots.json")) : [], manifest.sourceDataDir);
  if (!keys.size) return manifest;
  const touched = new Set<string>();
  const dropped = new Set<string>();
  for (const entry of manifest.entries) {
    if ([...dropped].some((parent) => entry.path.startsWith(`${parent}/`))) { dropped.add(entry.path); continue; }
    const path = join(data, entry.path);
    if (confidentialEngineSessionPath(entry.path, keys)) {
      rmSync(path, { recursive: true, force: true });
      dropped.add(entry.path);
      continue;
    }
    if (entry.type !== "file" || !engineHomeOf(entry.path)) continue;
    const kind = engineStoreKind(entry.path, path);
    if (kind === "database") {
      try {
        if (scrubEngineDatabase(path, keys)) touched.add(entry.path);
      } catch {
        // a database that cannot be cleaned is not restored
        rmSync(path, { force: true });
        dropped.add(entry.path);
      }
      // opening it (to widen the keys, to scrub it) may have folded or left
      // its journal files: they are recounted, or removed when undeclared
      for (const suffix of ["-wal", "-shm", "-journal"]) {
        const sidecar = `${entry.path}${suffix}`;
        touched.add(sidecar);
        if (!manifest.entries.some((other) => other.path === sidecar)) rmSync(join(data, sidecar), { force: true });
      }
      continue;
    }
    if (!kind) continue;
    const text = smallText(path);
    if (text === null || (kind === "chat" && chatOfKeys(text, keys))) {
      // too large to filter, or a chat record of their session: not restored
      rmSync(path, { force: true });
      dropped.add(entry.path);
      continue;
    }
    if (kind === "chat") continue;
    const filtered = engineStoreFiltered(kind, text, keys);
    if (filtered !== null) { writeFileSync(path, filtered, { mode: 0o600 }); touched.add(entry.path); }
  }
  if (!touched.size && !dropped.size) return manifest;
  const entries: Entry[] = [];
  for (const entry of manifest.entries) {
    if (dropped.has(entry.path)) continue;
    if (!touched.has(entry.path)) { entries.push(entry); continue; }
    const path = join(data, entry.path);
    if (!entryExists(path)) continue;
    entries.push({ ...entry, size: lstatSync(path).size, sha256: hashFile(path) });
  }
  const summary = {
    ...manifest.summary,
    files: entries.filter((entry) => entry.type === "file").length,
    directories: entries.filter((entry) => entry.type === "directory").length,
    bytes: entries.reduce((total, entry) => total + (entry.type === "file" ? entry.size : 0), 0),
  };
  writeJson(join(staged, "manifest.json"), { ...manifest, entries, summary });
  return validateStaged(staged);
}

export function readStagedWorkspaceBackup(dataDir: string, id: string): WorkspaceBackupPrivateMetadata & { id: string } {
  const directory = jobPath(dataDir, id);
  const ready = privateJson(join(directory, "ready.json"));
  if (!record(ready) || ready.id !== id) throw new Error("This workspace backup is not ready to restore.");
  const manifest = validateManifest(privateJson(join(directory, "staged", "manifest.json")));
  return { id, ...privateMetadata(manifest) };
}

export function commitPendingWorkspaceRestore(dataDir: string, id: string) {
  const root = backupRoot(dataDir);
  if (existsSync(join(root, "pending-restore.json"))) throw new Error("A workspace restore is already waiting for restart.");
  if (existsSync(join(root, `safety-${id}`))) throw new Error("This restore was already attempted. Preview the backup again to create a fresh restore attempt.");
  const metadata = readStagedWorkspaceBackup(dataDir, id);
  const manifest = validateStaged(join(jobPath(dataDir, id), "staged"));
  // Discover adaptation errors before persisting a restart request. A broken
  // legacy transcript or scheduler file must not trap subsequent app boots.
  prepareRestore(dataDir, id, manifest);
  writeJson(join(root, "pending-restore.json"), { id });
  return { id, restartRequired: true as const, summary: metadata.summary };
}

export function readPendingWorkspaceRestoreMetadata(dataDir: string): (WorkspaceBackupPrivateMetadata & { id: string }) | null {
  const root = backupRoot(dataDir);
  const path = join(root, "pending-restore.json");
  if (!existsSync(path)) return null;
  const pending = privateJson(path);
  if (!record(pending) || typeof pending.id !== "string") throw new Error("Invalid pending workspace restore.");
  return readStagedWorkspaceBackup(dataDir, pending.id);
}

function readJournal(path: string): RestoreJournal {
  const raw = privateJson(path);
  if (!record(raw) || typeof raw.id !== "string" || !ID.test(raw.id) || !["applying", "committed", "rolled-back"].includes(String(raw.phase))) throw new Error("Invalid restore recovery journal. Original data was preserved; recovery needs attention.");
  for (const key of ["existing", "incoming"] as const) {
    if (!Array.isArray(raw[key]) || !raw[key].every((name) => typeof name === "string" && validRelative(name) && !name.includes("/") && !preserved(name)) || new Set(raw[key]).size !== raw[key].length) throw new Error("Invalid restore recovery paths.");
  }
  return raw as unknown as RestoreJournal;
}
function rollback(dataDir: string, journal: RestoreJournal): void {
  const stage = join(jobPath(dataDir, journal.id), "apply", "data");
  const saved = join(backupRoot(dataDir), `safety-${journal.id}`, "data");
  // Existence on both sides resolves a crash between rename and journal I/O.
  // New data is moved back, never deleted; originals remain recoverable.
  for (const name of journal.incoming) {
    const live = join(dataDir, name);
    const staged = join(stage, name);
    const originalMoved = !journal.existing.includes(name) || entryExists(join(saved, name));
    if (originalMoved && !entryExists(staged) && entryExists(live)) renameSync(live, staged);
  }
  for (const name of journal.existing) {
    const original = join(saved, name);
    if (!entryExists(original)) continue;
    const live = join(dataDir, name);
    if (entryExists(live)) throw new Error("Restore rollback found conflicting files. Both copies are preserved for recovery.");
    renameSync(original, live);
  }
  const root = backupRoot(dataDir);
  const previousReceipt = join(root, `safety-${journal.id}`, "previous-restore.json");
  const last = join(root, "last-restore.json");
  if (existsSync(previousReceipt)) writeJson(last, privateJson(previousReceipt));
  else if (existsSync(last)) {
    const value = privateJson(last);
    if (record(value) && value.id === journal.id) rmSync(last);
  }
}

function rebasePath(value: string, source: string, destination: string): string {
  // Explicit old-root prefix, not a free-form text replacement. Normalize
  // Windows separators without interpreting unrelated external paths.
  const normalized = value.replaceAll("\\", "/");
  const original = source.replaceAll("\\", "/").replace(/\/$/, "");
  if (normalized !== original && !normalized.startsWith(`${original}/`)) return value;
  const suffix = normalized.slice(original.length).replace(/^\//, "");
  if (suffix && !validRelative(suffix)) return value;
  return suffix ? join(destination, suffix) : destination;
}
const PATH_KEYS = new Set(["cwd", "pinnedCwd", "workspace", "configDir", "profileDirectory", "agentDir", "dataDir", "home", "cli", "path", "filePath", "localPath"]);
function rebaseFields(value: unknown, source: string, destination: string): void {
  if (Array.isArray(value)) { for (const item of value) rebaseFields(item, source, destination); }
  else if (record(value)) {
    for (const [key, item] of Object.entries(value)) {
      if (PATH_KEYS.has(key) && typeof item === "string") value[key] = rebasePath(item, source, destination);
      else if (typeof item === "object") rebaseFields(item, source, destination);
    }
  }
}
function rebaseMessage(message: unknown, source: string, destination: string): void {
  if (!record(message)) return;
  for (const field of ["attachments", "images", "fileAttachments", "file", "card"]) rebaseFields(message[field], source, destination);
  if (typeof message.text !== "string") return;
  // Only actual top-level attachment markup is rewritten. Quoted prose,
  // code fences, pasted text and arbitrary mentions of the old path stay exact.
  const text = message.text;
  const edits: Array<{ from: number; to: number; text: string }> = [];
  // A tag after a single newline remains inline HTML within a Markdown
  // paragraph, even though the app's attachment parser treats its whole line
  // as a card. Do not descend into quotes/lists/code or arbitrary HTML blocks.
  const candidates = fromMarkdown(text).children.flatMap((node) => node.type === "html" ? [node] :
    node.type === "paragraph" ? node.children.filter((child) => child.type === "html") : []);
  for (const node of candidates) {
    if (node.position?.start.offset === undefined || node.position.end.offset === undefined || node.position.start.column !== 1) continue;
    const lineEnd = text.indexOf("\n", node.position.end.offset);
    if (text.slice(node.position.end.offset, lineEnd < 0 ? text.length : lineEnd).trim()) continue;
    const parsed = splitTranscriptAttachments(node.value, false);
    if (parsed.display.trim() || !parsed.images.length && !parsed.files.length) continue;
    const next = node.value.replace(/(<attached-(?:image|file)[\t ]+path=")([^"\r\n]*)(")/g, (whole, before: string, encoded: string, after: string) => {
      const attachment = [...parsed.images, ...parsed.files].find((item) => escapeAttribute(item.path) === encoded);
      return attachment ? `${before}${escapeAttribute(rebasePath(attachment.path, source, destination))}${after}` : whole;
    });
    if (next !== node.value) edits.push({ from: node.position.start.offset, to: node.position.end.offset, text: next });
  }
  let next = text;
  for (const edit of edits.reverse()) next = next.slice(0, edit.from) + edit.text + next.slice(edit.to);
  message.text = next;
}
function prepareRestore(dataDir: string, id: string, manifest: Manifest): string {
  assertLocalAuthOutsideSnapshot(dataDir);
  const job = jobPath(dataDir, id);
  const prepared = join(job, "apply", "data");
  if (existsSync(join(job, "apply"))) rmSync(join(job, "apply"), { recursive: true, force: true });
  folder(prepared);
  // Keep the authenticated original staging tree intact for reinspection and
  // recovery. Only this installation copy has paths/scheduling adapted.
  // An archive from a release that exported per-turn hook tokens still
  // restores; the dead tokens themselves are never installed. Nor is a
  // confidential thread's Data folder an older release exported (its sheet):
  // whoever the restored roster lets in, it never comes back.
  // Nor the engines' own transcripts of a confidential thread (staged
  // copies already lost them: withoutConfidentialEngineSessions). Its keys
  // are not widened here: that would open the staged databases, whose
  // journal files would then be absent from the manifest.
  const stagedData = join(job, "staged", "data");
  const engineKeys = confidentialEngineKeys(stagedData, existsSync(join(stagedData, "bots.json")) ? privateJson(join(stagedData, "bots.json")) : [], manifest.sourceDataDir, false);
  const installed = manifest.entries.filter((entry) => !ephemeralWorkspaceTokenPath(entry.path) && !restoredLibraryIndexPath(entry.path) && !confidentialDataScopePath(entry.path) && !savedSignInPath(entry.path) && !disposableEngineHomePath(entry.path) && !confidentialEngineSessionPath(entry.path, engineKeys) && !engineMacMetadataPath(entry.path));
  for (const entry of installed.filter((entry) => entry.type === "directory")) folder(join(prepared, entry.path));
  for (const entry of installed) {
    const destination = join(prepared, entry.path);
    if (entry.type === "file") copyRegular(join(job, "staged", "data", entry.path), destination);
  }
  // The organization skills library index (its own archive part): the
  // destination's sealed store stays in place, so the next boot adopts these
  // entries into it, for the skill files this restore brings (REPLACE: the
  // library becomes the archive's). Never a field of that store but these.
  const libraryIndex = readLibraryIndexPart(join(job, "staged"), manifest);
  if (libraryIndex) {
    folder(join(prepared, "skills-library"));
    writeJson(join(prepared, SKILLS_LIBRARY_RESTORE_IMPORT), { format: SKILLS_LIBRARY_INDEX_FORMAT, version: SKILLS_LIBRARY_INDEX_VERSION, mode: "replace", restoreId: id, entries: libraryIndex });
  }
  // A `*_FILE` secret inside the data folder stays where it is: a top-level
  // one in place (applyPendingWorkspaceRestore), a nested one copied into the
  // install copy, never the archive's.
  for (const path of environmentSecretPaths(dataDir)) {
    rmSync(join(prepared, path), { recursive: true, force: true });
    const parts = path.split("/");
    const source = join(dataDir, path);
    if (parts.length < 2 || !validRelative(path) || !entryExists(source) || !lstatSync(source).isFile()) continue;
    let parent = prepared;
    let usable = true;
    for (const part of parts.slice(0, -1)) {
      parent = join(parent, part);
      if (!entryExists(parent)) folder(parent);
      else if (!lstatSync(parent).isDirectory() || lstatSync(parent).isSymbolicLink()) { usable = false; break; }
    }
    if (usable) cpSync(source, join(prepared, path), { dereference: false, errorOnExist: true, force: false });
  }
  carryDestinationSecrets(dataDir, prepared);
  const changeJson = (name: string, change: (value: unknown) => void) => {
    const path = join(prepared, name);
    if (!existsSync(path)) return;
    const value = privateJson(path);
    change(value);
    writeJson(path, value);
  };
  for (const name of ["bots.json", "groups.json", "config.json", "routines.json", "calendar-calls.json"]) {
    changeJson(name, (value) => rebaseFields(value, manifest.sourceDataDir, resolve(dataDir)));
  }
  // Voice provider configuration and credentials deliberately stay with the
  // destination installation. Imported per-agent ids belong to the source
  // provider's catalog, so retaining them could send an incompatible id to
  // the destination provider.
  changeJson("bots.json", (value) => {
    if (!Array.isArray(value)) throw new Error("Invalid bot definitions in workspace backup.");
    for (const bot of value) if (record(bot)) delete bot.voice;
  });
  // Never install source connection settings. Destination keys, endpoints,
  // driver environments and MCP configuration remain paired and unchanged.
  const oldConfig = join(dataDir, "config.json");
  const newConfig = join(prepared, "config.json");
  if (existsSync(oldConfig) || existsSync(newConfig)) {
    writeJson(newConfig, restoredWorkspaceConfig(existsSync(newConfig) ? privateJson(newConfig) : {}, existsSync(oldConfig) ? privateJson(oldConfig) : {}));
  }
  // People keep their principal ids across a restore. The destination's
  // principals.json stays when the archive has none (a pre-principal backup);
  // when both exist they merge by id: destination entries stay as they are,
  // archive entries it lacks are added, and its local operator is never
  // replaced. The boot migration then maps the restored refs.
  const oldPrincipals = join(dataDir, "principals.json");
  const newPrincipals = join(prepared, "principals.json");
  if (existsSync(oldPrincipals)) {
    const readable = (path: string): unknown => {
      try {
        return privateJson(path);
      } catch {
        return undefined;
      }
    };
    const destination = readable(oldPrincipals);
    if (destination !== undefined) {
      writeJson(newPrincipals, mergePrincipalFiles(destination, existsSync(newPrincipals) ? readable(newPrincipals) : undefined));
    }
  }
  // Browser authentication lives alongside ordinary VM files. Copy only the
  // destination's excluded subtrees into the install copy, never the archive.
  // They then participate in the same top-level swap and crash rollback.
  const browserHomes = ["vm-home"];
  const vmHomes = join(dataDir, "vm-homes");
  if (entryExists(vmHomes)) {
    if (!lstatSync(vmHomes).isDirectory()) throw new Error("Stop managed desktops and repair the VM home directory before restoring.");
    for (const name of readdirSync(vmHomes)) if (validRelative(name)) browserHomes.push(`vm-homes/${name}`);
  }
  for (const home of browserHomes) {
    const homePath = join(dataDir, home);
    if (!entryExists(homePath)) continue;
    if (!lstatSync(homePath).isDirectory()) throw new Error("Stop managed desktops and repair the VM home directory before restoring.");
    const source = join(dataDir, home, ".browser-profiles");
    if (!entryExists(source)) continue;
    folder(join(prepared, home));
    cpSync(source, join(prepared, home, ".browser-profiles"), { recursive: true, dereference: false, verbatimSymlinks: true, errorOnExist: true, force: false });
  }
  changeJson("routines.json", (value) => {
    if (!record(value)) throw new Error("Invalid routine definitions in workspace backup.");
    if (Array.isArray(value.routines)) for (const routine of value.routines) if (record(routine)) routine.enabled = false;
    if (Array.isArray(value.runs)) for (const run of value.runs) {
      if (record(run) && ["queued", "running", "waiting"].includes(String(run.status))) {
        run.status = "failed";
        run.error = "This queued or active run was not resumed after workspace restore.";
        run.finishedAt = Date.now();
        if (run.target === "room-goal") run.goalStatus = "failed";
      }
    }
  });
  changeJson("webhooks.json", (value) => {
    if (!record(value)) throw new Error("Invalid webhook definitions in workspace backup.");
    const destination = existsSync(join(dataDir, "webhooks.json")) ? privateJson(join(dataDir, "webhooks.json")) : {};
    const oldHooks = record(destination) && Array.isArray(destination.webhooks) ? destination.webhooks : [];
    if (Array.isArray(value.webhooks)) for (const webhook of value.webhooks) if (record(webhook)) {
      webhook.enabled = false;
      webhook.verificationPending = false;
      const previous = oldHooks.find((old) => record(old) && old.id === webhook.id && old.endpointId === webhook.endpointId);
      // Unknown random hashes cannot authenticate a caller. A migrated hook
      // needs an explicit secret rotation before it can receive anything.
      webhook.secretHash = record(previous) && typeof previous.secretHash === "string" && /^[a-f0-9]{64}$/.test(previous.secretHash) ? previous.secretHash : randomBytes(32).toString("hex");
      // A typed trigger keeps the signing secret this server already has for
      // it; otherwise it has none, every delivery is refused, and the
      // Triggers pop-up asks for a new one.
      if (record(previous) && typeof previous.signingSecret === "string" && previous.signingSecret) webhook.signingSecret = previous.signingSecret;
      // The Graph subscription this server made for it stays this server's
      // (it is deleted or remade from here, never duplicated).
      if (record(previous) && record(previous.graphSubscription)) webhook.graphSubscription = previous.graphSubscription;
      else delete webhook.graphSubscription;
    }
  });
  changeJson("calendar-calls.json", (value) => {
    if (!record(value)) throw new Error("Invalid calendar definitions in workspace backup.");
    if (Array.isArray(value.calls)) for (const call of value.calls) if (record(call)) call.nextRunAt = null;
  });
  if (existsSync(join(prepared, "delegations.json"))) writeJson(join(prepared, "delegations.json"), {});
  if (existsSync(join(prepared, "browser-cleanups.json"))) writeJson(join(prepared, "browser-cleanups.json"), []);
  for (const entry of manifest.entries) {
    if (/^messages-[^/]+\.json$/.test(entry.path)) changeJson(entry.path, (value) => {
      if (Array.isArray(value)) for (const message of value) rebaseMessage(message, manifest.sourceDataDir, resolve(dataDir));
      else if (record(value) && Array.isArray(value.messages)) for (const message of value.messages) rebaseMessage(message, manifest.sourceDataDir, resolve(dataDir));
    });
  }
  const dbPath = join(prepared, "messages.db");
  if (existsSync(dbPath)) {
    const db = new DatabaseSync(dbPath);
    try {
      db.exec("BEGIN");
      if (manifest.sourceDataDir !== resolve(dataDir)) {
        const searchText = (db.prepare("PRAGMA table_info(messages)").all() as Array<{ name: string }>).some((column) => column.name === "search_text");
        const update = db.prepare(`UPDATE messages SET json = ?, text = ?${searchText ? ", search_text = ?" : ""} WHERE thread_id = ? AND id = ?`);
        for (const row of db.prepare("SELECT thread_id, id, json FROM messages").iterate()) {
          const message: unknown = JSON.parse(String(row.json));
          rebaseMessage(message, manifest.sourceDataDir, resolve(dataDir));
          const json = JSON.stringify(message);
          const text = record(message) && typeof message.text === "string" ? message.text : null;
          if (json !== row.json) update.run(json, text, ...(searchText ? [cjkSearchText(text)] : []), row.thread_id, row.id);
        }
      }
      // Import is not a server restart: the source may still be running.
      // Keep accepted words/receipts for review, but never execute a copy of
      // its pending work (including when restoring to the original home).
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'chat_followups'").get()) {
        const pause = db.prepare("UPDATE chat_followups SET status = 'interrupted', payload = ? WHERE id = ?");
        for (const row of db.prepare("SELECT id, payload FROM chat_followups WHERE status IN ('pending', 'dispatching', 'interrupted')").iterate()) {
          const payload: unknown = JSON.parse(String(row.payload));
          rebaseMessage(payload, manifest.sourceDataDir, resolve(dataDir));
          if (record(payload)) delete payload.prompt;
          pause.run(JSON.stringify(payload), row.id);
        }
      }
      db.exec("COMMIT");
    } finally { db.close(); }
  }
  // The job runtime's record: a restore is not a restart, and the source may
  // still be running its unsettled work, so the copy's ends here with the
  // reason instead of rerunning once at the next boot (runtime contract §5
  // applies to restarts, never to a copy). Settled rows travel as they are.
  const runtimePath = join(prepared, "runtime.db");
  if (existsSync(runtimePath)) {
    const db = new DatabaseSync(runtimePath);
    try {
      db.exec("BEGIN");
      const now = Date.now();
      const update = db.prepare("UPDATE assignments SET status = 'failed', finished_at = ?, json = ? WHERE id = ?");
      const event = db.prepare("INSERT INTO assignment_events (assignment_id, at, kind, detail) VALUES (?, ?, 'settled', ?)");
      for (const row of db.prepare("SELECT id, json FROM assignments WHERE status NOT IN ('completed', 'failed', 'cancelled')").iterate()) {
        const assignment: unknown = JSON.parse(String(row.json));
        if (!record(assignment)) continue;
        assignment.status = "failed";
        assignment.outcome = "interrupted";
        assignment.outcomeDetail = "Not resumed after workspace restore.";
        assignment.result = "Not resumed after workspace restore.";
        assignment.finishedAt = now;
        assignment.lastActivityAt = now;
        delete assignment.restart;
        delete assignment.question;
        delete assignment.answer;
        update.run(now, JSON.stringify(assignment), row.id);
        event.run(row.id, now, "failed: interrupted — Not resumed after workspace restore.");
      }
      db.exec("COMMIT");
      db.exec("PRAGMA journal_mode = DELETE");
    } finally { db.close(); }
  }
  return prepared;
}

/** The destination's own secrets (savedSignInPath) under its people and
 * engine homes (`principals/<id>/` of the same person only, `org/`,
 * `engine-policies/`) never left this machine, and
 * a restore does not take them away: each one goes into the install copy
 * at its path (one the archive cannot hold, savedSignInPath), and a
 * restored `.claude.json` gets back this machine's Claude sign-in fields.
 * A person the archive brings who has none here reconnects. */
function carryDestinationSecrets(dataDir: string, prepared: string): void {
  const visit = (relativePath: string) => {
    const source = join(dataDir, relativePath);
    let stat;
    try { stat = lstatSync(source); } catch { return; }
    if (stat.isSymbolicLink()) return;
    if (savedSignInPath(relativePath)) {
      const target = join(prepared, relativePath);
      if (entryExists(target)) return;
      const parent = relativePath.split("/").slice(0, -1);
      for (let i = 1; i <= parent.length; i++) {
        const path = join(prepared, ...parent.slice(0, i));
        if (!entryExists(path)) folder(path);
        else if (!lstatSync(path).isDirectory() || lstatSync(path).isSymbolicLink()) return;
      }
      cpSync(source, target, { recursive: true, dereference: false, verbatimSymlinks: true, errorOnExist: true, force: false });
      return;
    }
    if (stat.isDirectory()) {
      for (const name of readdirSync(source)) if (name !== "node_modules" && validRelative(`${relativePath}/${name}`)) visit(`${relativePath}/${name}`);
      return;
    }
    if (!stat.isFile() || !engineSettingsPath(relativePath) || !/(?:^|\/)\.claude\.json$/i.test(relativePath)) return;
    const target = join(prepared, relativePath);
    try {
      if (!lstatSync(target).isFile()) return;
      const own = privateJson(source);
      const restored = privateJson(target);
      if (!record(own) || !record(restored) || !CLAUDE_AUTH_FIELDS.some((key) => own[key] !== undefined)) return;
      for (const key of CLAUDE_AUTH_FIELDS) if (own[key] !== undefined) restored[key] = own[key];
      writeFileSync(target, JSON.stringify(restored, null, 2), { mode: 0o600 });
    } catch { /* absent or unreadable: the restored settings stay as they are */ }
  };
  visit("org");
  visit("engine-policies");
  // a person's only to the same person: an archive whose principal id names
  // someone else (another account behind the same id) never receives this
  // machine's secrets of that id; that person reconnects
  const same = samePrincipals(dataDir, prepared);
  const people = join(dataDir, "principals");
  let ids: string[] = [];
  try { ids = lstatSync(people).isDirectory() ? readdirSync(people) : []; } catch { /* none */ }
  for (const id of ids) if (same(id) && validRelative(`principals/${id}`)) visit(`principals/${id}`);
}

/** Whether a principal id names the same person in the destination's
 * principals.json and the archive's (by provider subject, else local
 * operator, else email): true when the archive does not name it (its folder
 * comes from this machine) or has no principals.json. */
function samePrincipals(dataDir: string, prepared: string): (id: string) => boolean {
  const read = (path: string): Map<string, Record<string, unknown>> | null => {
    try {
      const value = privateJson(path);
      const list = Array.isArray(value) ? value : record(value) && Array.isArray(value.principals) ? value.principals : null;
      if (!list) return null;
      return new Map(list.filter(record).filter((item) => typeof item.id === "string").map((item) => [(item.id as string).toLowerCase(), item]));
    } catch { return null; }
  };
  const own = read(join(dataDir, "principals.json"));
  const archived = existsSync(join(prepared, "principals.json")) ? read(join(prepared, "principals.json")) : new Map();
  return (id: string) => {
    const key = id.toLowerCase();
    const mine = own?.get(key);
    const theirs = archived?.get(key);
    if (!archived) return false;
    if (!theirs) return true;
    if (!mine) return false;
    const subject = (item: Record<string, unknown>) => record(item.subject) ? `${String(item.subject.iss)}\n${String(item.subject.sub)}` : null;
    if (subject(mine) || subject(theirs)) return subject(mine) === subject(theirs);
    if (mine.local === true || theirs.local === true) return mine.local === theirs.local;
    return typeof mine.email === "string" && mine.email.toLowerCase() === String(theirs.email ?? "").toLowerCase();
  };
}

export function readLastWorkspaceRestore(dataDir: string): LastWorkspaceRestore | null {
  const root = backupRoot(dataDir);
  const path = join(root, "last-restore.json");
  if (!existsSync(path)) return null;
  const raw = privateJson(path);
  if (!record(raw) || raw.restored !== true || typeof raw.id !== "string" || !ID.test(raw.id)) throw new Error("Invalid workspace restore receipt.");
  return raw as unknown as LastWorkspaceRestore;
}
function finishRestore(dataDir: string, id: string, consumePending = true): LastWorkspaceRestore {
  const root = backupRoot(dataDir);
  const { summary, clientState } = readStagedWorkspaceBackup(dataDir, id);
  const draftAttachments = clientState["omb-draft-attachments"];
  if (draftAttachments) {
    try {
      const value: unknown = JSON.parse(draftAttachments);
      const manifest = validateManifest(privateJson(join(jobPath(dataDir, id), "staged", "manifest.json")));
      rebaseFields(value, manifest.sourceDataDir, resolve(dataDir));
      clientState["omb-draft-attachments"] = JSON.stringify(value);
    } catch { /* A malformed client draft must not jeopardize durable server data. */ }
  }
  const result: LastWorkspaceRestore = { restored: true, id, safetyCopyPath: join(root, `safety-${id}`), summary, clientState };
  writeJson(join(root, "last-restore.json"), result);
  if (consumePending) rmSync(join(root, "pending-restore.json"), { force: true });
  return result;
}

/** Called after the data-directory lease, before anything reads app state.
 * The DATA_DIR itself and all destination identity/session/lease files stay
 * in place. The previous durable tree is retained under .backups/safety-ID. */
export function applyPendingWorkspaceRestore(dataDir: string): WorkspaceRestoreResult {
  const root = backupRoot(dataDir);
  const journalFile = join(root, "restore-journal.json");
  const pendingFile = join(root, "pending-restore.json");
  if (existsSync(journalFile)) {
    const previous = readJournal(journalFile);
    if (previous.phase === "applying") {
      rollback(dataDir, previous);
      writeJson(journalFile, { ...previous, phase: "rolled-back" });
      rmSync(pendingFile, { force: true });
      return { restored: false, rolledBack: true, id: previous.id, safetyCopyPath: join(root, `safety-${previous.id}`) };
    }
    if (previous.phase === "committed" && existsSync(pendingFile)) {
      const pending = privateJson(pendingFile);
      if (record(pending) && pending.id === previous.id) {
        return finishRestore(dataDir, previous.id);
      }
    }
  }
  const pending = readPendingWorkspaceRestoreMetadata(dataDir);
  if (!pending) return { restored: false };
  const safetyCopyPath = join(root, `safety-${pending.id}`);
  if (entryExists(safetyCopyPath)) {
    // Moves start only after the journal is written, so a safety tree with
    // nothing saved in it is a preparation that was interrupted: cancel that
    // restore instead of failing every later start (upstream #3828). A
    // linked folder, or one holding moved originals, is still refused.
    const saved = join(safetyCopyPath, "data");
    if (!lstatSync(safetyCopyPath).isDirectory() || (entryExists(saved) &&
      (!lstatSync(saved).isDirectory() || readdirSync(saved).length !== 0))) {
      throw new Error("A safety copy already exists for this restore. Original files have not been changed.");
    }
    rmSync(pendingFile, { force: true });
    return { restored: false, rolledBack: true, id: pending.id, safetyCopyPath };
  }
  const staged = join(jobPath(dataDir, pending.id), "staged");
  const manifest = validateStaged(staged);
  const prepared = prepareRestore(dataDir, pending.id, manifest);
  folder(join(safetyCopyPath, "data"));
  const journal: RestoreJournal = {
    id: pending.id, phase: "applying",
    existing: readdirSync(dataDir).filter((name) => !keptInPlace(name) && !environmentSecretPaths(dataDir).has(name)).sort(),
    incoming: readdirSync(prepared).sort(),
  };
  // Top-level source and destination names are checked before recording any
  // move; a restored root never traverses an archive-controlled directory.
  for (const name of [...journal.existing, ...journal.incoming]) {
    if (!validRelative(name) || name.includes("/") || preserved(name)) throw new Error("Unsafe workspace restore target.");
  }
  writeJson(join(safetyCopyPath, "manifest.json"), { id: pending.id, createdAt: new Date().toISOString(), originalEntries: journal.existing });
  if (existsSync(join(root, "last-restore.json"))) writeJson(join(safetyCopyPath, "previous-restore.json"), privateJson(join(root, "last-restore.json")));
  writeJson(journalFile, journal);
  try {
    for (const name of journal.existing) renameSync(join(dataDir, name), join(safetyCopyPath, "data", name));
    for (const name of journal.incoming) if (entryExists(join(prepared, name))) renameSync(join(prepared, name), join(dataDir, name));
    finishRestore(dataDir, pending.id, false);
    writeJson(journalFile, { ...journal, phase: "committed" });
  } catch (error) {
    rollback(dataDir, journal);
    writeJson(journalFile, { ...journal, phase: "rolled-back" });
    rmSync(pendingFile, { force: true });
    throw new Error("The workspace restore failed and the previous workspace was recovered.", { cause: error });
  }
  return finishRestore(dataDir, pending.id);
}

/** Delete only an unreferenced upload/export/staging job, never a safety copy
 * or a job needed by a pending restore or its latest recovery receipt. */
export function removeWorkspaceBackupJob(dataDir: string, id: string): void {
  const path = jobPath(dataDir, id);
  const root = backupRoot(dataDir);
  for (const name of ["pending-restore.json", "restore-journal.json", "last-restore.json"]) {
    if (!existsSync(join(root, name))) continue;
    const value = privateJson(join(root, name));
    if (record(value) && value.id === id) throw new Error("This backup is still needed for restore or recovery and cannot be removed.");
  }
  if (existsSync(join(root, `safety-${id}`))) throw new Error("This backup has a recovery copy and cannot be removed.");
  if (!entryExists(path)) return;
  if (!lstatSync(path).isDirectory() || lstatSync(path).isSymbolicLink()) throw new Error("Unsafe workspace backup cleanup target.");
  rmSync(path, { recursive: true, force: true });
}

/** Whether a snapshot leaves out this workspace-relative path, by the same
 * rules as the export walk (cloud-move.ts sizes a move with it). Symbolic
 * links are the caller's to skip. */
export function omittedFromWorkspaceBackup(path: string): boolean {
  return excluded(path.split("/")[0]) || excludedWorkspaceAuthPath(path) || ephemeralWorkspaceTokenPath(path) || redownloadedOrgLibraryPath(path) || restoredLibraryIndexPath(path) || liveDataEnginePath(path) || confidentialDataScopePath(path) || savedSignInPath(path) || disposableEngineHomePath(path);
}
