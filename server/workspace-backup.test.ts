import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from "node:crypto";
import { Stats, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { brotliCompressSync, gzipSync, zstdCompressSync } from "node:zlib";
import { Header } from "tar";
import { botRegistry, REGISTRY_DB } from "./bots/bot-registry.ts";
import { REGISTRY_MARKER_TEXT } from "./bots/bot-registry-fence.ts";
import { openRuntimeStore } from "./runtime/store.ts";
import type { Assignment } from "./runtime/types.ts";
import { SessionRegistry } from "./auth/sessions.ts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { recordTempDir } from "./testing/temp-dirs.ts";
import {
  applyPendingWorkspaceRestore, commitPendingWorkspaceRestore, createWorkspaceBackup, createWorkspaceBackupSnapshot,
  readLastWorkspaceRestore, readPendingWorkspaceRestoreMetadata, readStagedWorkspaceBackup,
  removeWorkspaceBackupJob, stageWorkspaceBackup, stripConfidentialMessages,
} from "./workspace-backup.ts";
import { PrincipalRegistry } from "./auth/principals.ts";

const PASSWORD = "correct horse battery staple";
const AVATAR_BYTES = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
/** One settled assignment (server/runtime/types.ts) for the source's
 * runtime.db: the job runtime's record travels as a database snapshot. */
const RUNTIME_ROW: Assignment = {
  id: "handoff", rootId: "handoff", depth: 0,
  origin: { kind: "person", source: "chat", quote: "Ship it" },
  requester: { kind: "person", threadId: "thread" },
  assignee: { botId: "bot", destination: { kind: "standing_thread", threadId: "thread" } },
  mode: "work", reply: "resume", brief: "Ship it", status: "completed", outcome: "done", level: "ask", levelSource: "own",
  executions: 1, restarts: 0, createdAt: 1_000, lastActivityAt: 2_000, finishedAt: 2_000, result: "Built", rework: false, version: 1,
};
/** One unsettled assignment: a restore ends it instead of rerunning it. */
const RUNTIME_LIVE_ROW: Assignment = {
  ...RUNTIME_ROW, id: "live", rootId: "live", status: "running", executions: 1, restarts: 0, restart: "rerun", result: "",
  question: undefined, createdAt: 3_000, lastActivityAt: 3_000, startedAt: 3_000,
};
delete (RUNTIME_LIVE_ROW as { outcome?: unknown }).outcome;
delete (RUNTIME_LIVE_ROW as { finishedAt?: unknown }).finishedAt;
delete (RUNTIME_LIVE_ROW as { question?: unknown }).question;
const scratch: string[] = [];
function directory(): string {
  const path = mkdtempSync(join(tmpdir(), "omb-workspace-backup-"));
  scratch.push(path);
  return path;
}
function json(path: string, value: unknown): void { writeFileSync(path, JSON.stringify(value)); }
function readJson(path: string): any { return JSON.parse(readFileSync(path, "utf8")); }
function fixture(root: string): DatabaseSync {
  mkdirSync(join(root, "attachments"));
  writeFileSync(join(root, "attachments", "image.png"), Buffer.from([0, 1, 2, 255, 0, 128]));
  writeFileSync(join(root, "attachments", "avatar.png"), AVATAR_BYTES);
  mkdirSync(join(root, "task-workspaces", "bot", "thread"), { recursive: true });
  writeFileSync(join(root, "task-workspaces", "bot", "thread", "binary.bin"), Buffer.alloc(2 * 1024 * 1024, 0xa5));
  json(join(root, "config.json"), { language: "ja", instances: { custom: { driver: "claudeAgent", config: { configDir: join(root, "providers", "account") } } }, apiKey: "private-key-in-config" });
  json(join(root, "bots.json"), [{ id: "bot", threadId: "thread", cwd: join(root, "task-workspaces", "bot", "thread"), soul: `Do not rewrite this prose mentioning ${root}.`, avatarUrl: "/api/attachments/avatar.png", avatarCrop: "circle", voice: "source-provider-voice", tasks: [{ threadId: "thread", cwd: join(root, "task-workspaces", "bot", "thread") }] }]);
  json(join(root, "groups.json"), [{ id: "room", memberIds: ["bot"], cwd: "/external/project" }]);
  json(join(root, "routines.json"), { version: 1, routines: [{ id: "routine", enabled: true }], runs: [{ id: "waiting", status: "queued" }, { id: "historical", status: "completed" }] });
  json(join(root, "webhooks.json"), { version: 1, webhooks: [{ id: "hook", endpointId: "endpoint", enabled: true, secretHash: "a".repeat(64) }], deliveries: [{ id: "delivery" }] });
  json(join(root, "calendar-calls.json"), { version: 1, calls: [{ id: "call", nextRunAt: 100 }] });
  json(join(root, "delegations.json"), { thread: [{ id: "pending" }] });
  // The job runtime's record (server/runtime/store.ts): SQLite like messages.db.
  const runtime = openRuntimeStore(join(root, "runtime.db"));
  try {
    runtime.insert(RUNTIME_ROW, { kind: "enqueued", at: RUNTIME_ROW.createdAt });
    runtime.insert(RUNTIME_LIVE_ROW, { kind: "started", at: RUNTIME_LIVE_ROW.createdAt });
  } finally { runtime.close(); }
  json(join(root, "delegation-receipts.json"), [{ id: "receipt" }]);
  json(join(root, "sessions.json"), { identity: "source-session" });
  json(join(root, "cloud-owner.json"), { identity: "source-owner-record" });
  writeFileSync(join(root, "environment-id"), "source-environment");
  mkdirSync(join(root, "tools"));
  writeFileSync(join(root, "tools", "downloaded"), "reinstallable");
  mkdirSync(join(root, "agent-browser-profiles"));
  writeFileSync(join(root, "agent-browser-profiles", "Cookies"), "a kept Chrome profile stays on this machine");
  mkdirSync(join(root, "decider-log"));
  writeFileSync(join(root, "decider-log", "2026-09.ndjson"), '{"seam":"roomRouting"}\n');
  const db = new DatabaseSync(join(root, "messages.db"));
  db.exec("PRAGMA journal_mode=WAL; CREATE TABLE messages(thread_id TEXT, id TEXT, text TEXT, json TEXT, PRIMARY KEY(thread_id,id)); CREATE TABLE thread_state(thread_id TEXT PRIMARY KEY, active_leaf_id TEXT);");
  const message = {
    id: "message", role: "user", kind: "text", at: 123,
    text: `Keep prose ${root}.\n<attached-image path="${join(root, "attachments", "image.png")}" name="image.png" />\n\n\`\`\`\n<attached-image path="${join(root, "attachments", "image.png")}" />\n\`\`\``,
    attachments: [{ kind: "image", path: join(root, "attachments", "image.png"), mime: "image/png" }],
  };
  db.prepare("INSERT INTO messages VALUES (?, ?, ?, ?)").run("thread", message.id, message.text, JSON.stringify(message));
  db.prepare("INSERT INTO thread_state VALUES (?, ?)").run("thread", "message");
  db.exec("CREATE TABLE chat_followups(id TEXT PRIMARY KEY, kind TEXT, owner_id TEXT, thread_id TEXT, send_id TEXT, status TEXT, payload TEXT)");
  for (const status of ["pending", "dispatching", "cancelled"]) {
    db.prepare("INSERT INTO chat_followups VALUES (?, 'bot', 'bot', 'thread', ?, ?, ?)").run(status, `send-${status}`, status,
      JSON.stringify({ text: message.text, replyToId: "message", prompt: "Source-only reply context" }));
  }
  return db;
}
// One salt and key for every forged payload: the product scrypt (N = 2^17) is
// deliberately slow, and a test that forges many payloads would otherwise pay
// for it twice per payload and time out on a loaded machine.
let forgedKey: { salt: Buffer; key: Buffer } | undefined;
function encryptedPayload(root: string, plaintext: Buffer): string {
  if (!forgedKey) {
    const salt = randomBytes(16);
    forgedKey = { salt, key: scryptSync(PASSWORD, salt, 32, { N: 131_072, r: 8, p: 1, maxmem: 256 * 1024 ** 2 }) };
  }
  const { salt, key } = forgedKey;
  const iv = randomBytes(12);
  const header = Buffer.concat([Buffer.from("OMB-WORKSPACE-1\n"), salt, iv]);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(header);
  // The importer reads the encrypted bytes. The old extension is still accepted.
  const path = join(root, "malicious.ombbackup");
  writeFileSync(path, Buffer.concat([header, cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]));
  return path;
}
function decryptExportedPayload(archive: Buffer): Buffer {
  const header = archive.subarray(0, 44);
  const key = scryptSync(PASSWORD, header.subarray(16, 32), 32, { N: 131_072, r: 8, p: 1, maxmem: 256 * 1024 ** 2 });
  const decipher = createDecipheriv("aes-256-gcm", key, header.subarray(32, 44));
  decipher.setAAD(header);
  decipher.setAuthTag(archive.subarray(-16));
  return Buffer.concat([decipher.update(archive.subarray(44, -16)), decipher.final()]);
}
function tarEntry(path: string, type: "File" | "Directory" | "SymbolicLink" | "Link" | "FIFO" = "File", content = "", size = Buffer.byteLength(content)): Buffer {
  const header = new Header({ path, type, size, mode: 0o600, ...(type === "Link" || type === "SymbolicLink" ? { linkpath: "/outside" } : {}) });
  const block = Buffer.alloc(512);
  header.encode(block);
  const body = Buffer.from(content);
  return Buffer.concat([block, body, Buffer.alloc((512 - body.length % 512) % 512)]);
}
/** A real manifest as the releases before the skills library index part
 * wrote it (0.8.33 and older): the forged archives built from it hold no part. */
function olderReleaseManifest(manifest: any): any {
  const { parts: _parts, ...rest } = manifest;
  return rest;
}
afterEach(() => { for (const root of scratch.splice(0)) recordTempDir(root); });

describe("encrypted full workspace backups", () => {
  it("round-trips WAL conversations, binary files, drafts and IDs; preserves destination identity and connections", async () => {
    const source = directory();
    const db = fixture(source);
    // Production closes its sole live message handle after draining writes,
    // while the maintenance gate is held. No server mutation can reopen it.
    db.close();
    try {
      mkdirSync(join(source, "project-folders"), { recursive: true }); json(join(source, "project-folders", "state.json"), {}); json(join(source, "team-computers.json"), { version: 1, environmentId: "source-environment", computers: [{ id: "source-computer", name: "Source desktop", section: "Design" }] });
      const originalDb = readFileSync(join(source, "messages.db"));
      const originalRuntimeDb = readFileSync(join(source, "runtime.db"));
      const exported = await createWorkspaceBackup(source, {
        password: PASSWORD, appVersion: "test",
        clientState: { "omb-drafts": '{"thread":"unsent"}', "omb-draft-attachments": JSON.stringify({ thread: [{ kind: "file", path: join(source, "attachments", "image.png") }] }) },
      });
      expect(exported.path.endsWith("workspace.sagaxbackup")).toBe(true);
      expect(exported.summary).toMatchObject({ bots: 1, groups: 1, threads: 1, messages: 1 });
      expect(exported.summary).not.toHaveProperty("includesCredentials");
      const encrypted = readFileSync(exported.path);
      expect(encrypted.includes(Buffer.from("private-secret"))).toBe(false);
      expect(encrypted.includes(Buffer.from("private-key-in-config"))).toBe(false);
      expect(readFileSync(join(source, "messages.db"))).toEqual(originalDb);
      expect(readFileSync(join(source, "runtime.db"))).toEqual(originalRuntimeDb);
      const target = directory();
      const connections = { xai: { key: "destination-key", url: "https://destination.example" }, instances: { local: { driver: "claudeAgent", config: { configDir: join(target, "providers", "local") } } } };
      json(join(target, "config.json"), { ...connections, language: "en" });
      json(join(target, "bots.json"), [{ id: "old" }]);
      json(join(target, "sessions.json"), { identity: "target-session" });
      json(join(target, "cloud-owner.json"), { identity: "target-owner-record" });
      const targetComputers = { version: 1, environmentId: "target-environment", computers: [{ id: "target-computer", name: "Destination desktop", section: null }] };
      json(join(target, "team-computers.json"), targetComputers);
      writeFileSync(join(target, "environment-id"), "target-environment");
      writeFileSync(join(target, "openmausbot-server.lease"), "live-lease");
      writeFileSync(join(target, "messages.db-wal"), "old database WAL must not enter the new DB");
      writeFileSync(join(target, "messages.db-shm"), "old database shared memory");
      const staged = await stageWorkspaceBackup(target, exported.path, { password: PASSWORD });
      expect(staged.summary).toEqual(exported.summary);
      expect(readJson(join(target, "bots.json"))).toEqual([{ id: "old" }]);
      expect(readStagedWorkspaceBackup(target, staged.id)).not.toHaveProperty("credentials");
      const data = join(target, ".backups", staged.id, "staged", "data");
      expect(["team-computers.json", "project-folders"].filter((name) => existsSync(join(data, name)))).toEqual([]);
      expect(existsSync(join(data, "bots.json"))).toBe(true);
      expect(existsSync(join(data, "runtime.db"))).toBe(true);
      expect(existsSync(join(data, "cloud-owner.json"))).toBe(false);
      expect(readJson(join(data, "config.json"))).toEqual({ language: "ja" });
      expect(readJson(join(data, "webhooks.json")).webhooks[0]).not.toHaveProperty("secretHash");
      expect(commitPendingWorkspaceRestore(target, staged.id)).toMatchObject({ id: staged.id, restartRequired: true });
      expect(readPendingWorkspaceRestoreMetadata(target)?.id).toBe(staged.id);
      const result = applyPendingWorkspaceRestore(target);
      expect(result).toMatchObject({ restored: true, id: staged.id });
      const restoredBot = readJson(join(target, "bots.json"))[0];
      expect(restoredBot).toMatchObject({ id: "bot", cwd: join(target, "task-workspaces", "bot", "thread"), soul: `Do not rewrite this prose mentioning ${source}.`, avatarUrl: "/api/attachments/avatar.png", avatarCrop: "circle" });
      expect(restoredBot).not.toHaveProperty("voice");
      expect(readFileSync(join(target, restoredBot.avatarUrl.slice("/api/".length)))).toEqual(AVATAR_BYTES);
      expect(readJson(join(target, "groups.json"))[0].cwd).toBe("/external/project");
      expect(readJson(join(target, "config.json"))).toEqual({ ...connections, language: "ja" });
      expect(readFileSync(join(target, "task-workspaces", "bot", "thread", "binary.bin"))).toEqual(Buffer.alloc(2 * 1024 * 1024, 0xa5));
      expect(readJson(join(target, "sessions.json"))).toEqual({ identity: "target-session" });
      // A Cloud home's record of its owner is this machine's: never carried, kept in place.
      expect(readJson(join(target, "cloud-owner.json"))).toEqual({ identity: "target-owner-record" });
      expect(readJson(join(target, "team-computers.json"))).toEqual(targetComputers);
      expect(readFileSync(join(target, "environment-id"), "utf8")).toBe("target-environment");
      expect(readFileSync(join(target, "openmausbot-server.lease"), "utf8")).toBe("live-lease");
      expect(existsSync(join(target, "messages.db-wal"))).toBe(false);
      expect(readFileSync(join(result.safetyCopyPath!, "data", "messages.db-wal"), "utf8")).toBe("old database WAL must not enter the new DB");
      expect(existsSync(join(target, "tools"))).toBe(false);
      expect(existsSync(join(target, "agent-browser-profiles"))).toBe(false);
      // this machine's decision-model log stays on this machine
      expect(existsSync(join(target, "decider-log"))).toBe(false);
      expect(readJson(join(result.safetyCopyPath!, "data", "bots.json"))).toEqual([{ id: "old" }]);
      const restoredDb = new DatabaseSync(join(target, "messages.db"), { readOnly: true });
      try {
        const row = restoredDb.prepare("SELECT json FROM messages WHERE id='message'").get()!;
        const message = JSON.parse(String(row.json));
        expect(message.attachments[0].path).toBe(join(target, "attachments", "image.png"));
        expect(readFileSync(message.attachments[0].path)).toEqual(Buffer.from([0, 1, 2, 255, 0, 128]));
        expect(message.text).toContain(`Keep prose ${source}.`);
        expect(message.text).toContain(`<attached-image path="${join(target, "attachments", "image.png")}" name="image.png" />`);
        expect(message.text).toContain(`\`\`\`\n<attached-image path="${join(source, "attachments", "image.png")}" />\n\`\`\``);
        expect(restoredDb.prepare("SELECT active_leaf_id FROM thread_state").get()?.active_leaf_id).toBe("message");
        expect(restoredDb.prepare("SELECT id, status FROM chat_followups ORDER BY rowid").all()).toEqual([
          { id: "pending", status: "interrupted" }, { id: "dispatching", status: "interrupted" }, { id: "cancelled", status: "cancelled" },
        ]);
        const followup = JSON.parse(String(restoredDb.prepare("SELECT payload FROM chat_followups WHERE id = 'pending'").get()!.payload));
        expect(followup).toMatchObject({ replyToId: "message", text: expect.stringContaining(join(target, "attachments", "image.png")) });
        expect(followup).not.toHaveProperty("prompt");
      } finally { restoredDb.close(); }
      expect(readJson(join(target, "routines.json"))).toMatchObject({ routines: [{ enabled: false }], runs: [{ status: "failed" }, { status: "completed" }] });
      expect(readJson(join(target, "webhooks.json"))).toMatchObject({ webhooks: [{ enabled: false }], deliveries: [{ id: "delivery" }] });
      expect(readJson(join(target, "webhooks.json")).webhooks[0].secretHash).toMatch(/^[a-f0-9]{64}$/);
      expect(readJson(join(target, "webhooks.json")).webhooks[0].secretHash).not.toBe("a".repeat(64));
      expect(readJson(join(target, "calendar-calls.json")).calls[0].nextRunAt).toBeNull();
      expect(readJson(join(target, "delegations.json"))).toEqual({});
      // The runtime's record arrives as a database snapshot like messages.db,
      // never its WAL. Settled rows travel as they are; unsettled work ends
      // here with the reason, because the source may still be running it and
      // a restore is not a restart (the §5 rerun is for restarts only).
      expect(existsSync(join(target, "runtime.db-wal"))).toBe(false);
      const restoredRuntime = new DatabaseSync(join(target, "runtime.db"), { readOnly: true });
      try {
        const rows = restoredRuntime.prepare("SELECT json FROM assignments ORDER BY created_at").all().map((row) => JSON.parse(String(row.json)));
        expect(rows[0]).toEqual(RUNTIME_ROW);
        expect(rows[1]).toMatchObject({ id: "live", status: "failed", outcome: "interrupted", result: "Not resumed after workspace restore." });
        expect(rows[1]).not.toHaveProperty("restart");
        expect(restoredRuntime.prepare("SELECT status FROM assignments WHERE id = 'live'").get()).toEqual({ status: "failed" });
        expect(restoredRuntime.prepare("SELECT kind FROM assignment_events ORDER BY id").all().map((row) => row.kind)).toEqual(["enqueued", "started", "settled"]);
      } finally { restoredRuntime.close(); }
      expect(readJson(join(target, "delegation-receipts.json"))).toEqual([{ id: "receipt" }]);
      const receipt = readLastWorkspaceRestore(target)!;
      expect(receipt.id).toBe(staged.id);
      expect(receipt).not.toHaveProperty("credentials");
      expect(JSON.parse(receipt.clientState!["omb-draft-attachments"]).thread[0].path).toBe(join(target, "attachments", "image.png"));
      expect(applyPendingWorkspaceRestore(target)).toEqual({ restored: false });
      if (process.platform !== "win32") {
        expect(statSync(exported.path).mode & 0o777).toBe(0o600);
        expect(statSync(join(target, "attachments", "image.png")).mode & 0o777).toBe(0o600);
      }
    } finally { if (db.isOpen) db.close(); }
  });

  it.each([undefined, "full", "essentials"] as const)("restores the requested backup scope (%s)", async (scope) => {
    const source = directory();
    const target = directory();
    const roots = ["task-workspaces", "vm-home", "vm-homes/demo"];
    for (const root of [...roots, "workspaces"]) {
      for (const home of [source, target]) {
        mkdirSync(join(home, root), { recursive: true });
        writeFileSync(join(home, root, "note"), home === source ? "source" : "destination");
      }
    }
    const exported = await createWorkspaceBackup(source, { password: PASSWORD, scope });
    const staged = await stageWorkspaceBackup(target, exported.path, { password: PASSWORD });
    expect(staged.summary.files).toBe(scope === "essentials" ? 1 : 4);
    const manifest = readJson(join(target, ".backups", staged.id, "staged", "manifest.json"));
    expect(manifest.scope).toBe(scope === "essentials" ? scope : undefined);
    for (const summary of [exported.summary, manifest.summary, staged.summary]) {
      expect(summary.scope).toBe(manifest.scope);
      expect(summary.exclusions.join(" ").includes("durable files inside")).toBe(scope !== "essentials");
      expect(summary.warnings.join(" ").includes("Essentials only")).toBe(scope === "essentials");
      if (scope === "essentials") {
        expect(summary.warnings.join(" ")).toMatch(/conversation work folders and virtual desktop files.*destination/i);
        expect(summary.exclusions.join(" ")).toContain("VM/container disk layers and remote cloud data");
      }
    }
    commitPendingWorkspaceRestore(target, staged.id);
    expect(applyPendingWorkspaceRestore(target).restored).toBe(true);
    for (const root of roots) {
      expect(readFileSync(join(target, root, "note"), "utf8")).toBe(scope === "essentials" ? "destination" : "source");
    }
    expect(readFileSync(join(target, "workspaces", "note"), "utf8")).toBe("source");
  });

  it("rejects unknown scopes and entries that contradict an essentials archive", async () => {
    const source = directory();
    mkdirSync(join(source, "vm-home"));
    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    const target = directory();
    const staged = await stageWorkspaceBackup(target, exported.path, { password: PASSWORD });
    const path = join(target, ".backups", staged.id, "staged", "manifest.json");
    const manifest = readJson(path);
    json(path, { ...manifest, summary: { ...manifest.summary, scope: "essentials" } });
    expect(() => commitPendingWorkspaceRestore(target, staged.id)).toThrow(/metadata/);
    json(path, { ...manifest, scope: "unknown" });
    expect(() => commitPendingWorkspaceRestore(target, staged.id)).toThrow(/Update the app/);
    json(path, { ...manifest, scope: "essentials" });
    expect(() => commitPendingWorkspaceRestore(target, staged.id)).toThrow(/Unsafe/);
    expect(readPendingWorkspaceRestoreMetadata(target)).toBeNull();
  });

  it("also pauses pending chat follow-ups when restoring into the original home", async () => {
    const source = directory();
    fixture(source).close();
    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    const staged = await stageWorkspaceBackup(source, exported.path, { password: PASSWORD });
    commitPendingWorkspaceRestore(source, staged.id);
    applyPendingWorkspaceRestore(source);
    const db = new DatabaseSync(join(source, "messages.db"), { readOnly: true });
    try {
      expect(db.prepare("SELECT id, status FROM chat_followups ORDER BY rowid").all()).toEqual([
        { id: "pending", status: "interrupted" }, { id: "dispatching", status: "interrupted" }, { id: "cancelled", status: "cancelled" },
      ]);
    } finally { db.close(); }
  });

  it("authenticates before extraction and leaves the existing workspace unchanged for wrong passwords or damaged ciphertext", async () => {
    const source = directory();
    json(join(source, "bots.json"), []);
    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    const target = directory();
    writeFileSync(join(target, "untouched"), "original");
    await expect(stageWorkspaceBackup(target, exported.path, { password: "incorrect-password" })).rejects.toThrow(/password is incorrect/);
    expect(readdirSync(join(target, ".backups"))).toEqual([]);
    const corrupted = readFileSync(exported.path);
    corrupted[corrupted.length - 1] ^= 1;
    // A damaged .ombbackup is still rejected as an import, not by its name.
    const path = join(source, "corrupted.ombbackup");
    writeFileSync(path, corrupted);
    await expect(stageWorkspaceBackup(target, path, { password: PASSWORD })).rejects.toThrow(/damaged/);
    expect(readFileSync(join(target, "untouched"), "utf8")).toBe("original");
    expect(readdirSync(join(target, ".backups"))).toEqual([]);
  });

  it("leaves owned authentication stores out of the archive and retains only the destination copies", async () => {
    const source = directory();
    const target = directory();
    const authPaths = [
      "workspace-credentials.json", "browser-engine-key", "config.json.123.tmp",
      "external-runtimes.json", "external-runtimes.json.123.tmp",
      "providers/account/auth.json", "providers/antigravity/account/acp_token.json",
      "caddy/data/private.key", "chrome-profile/Cookies", ".agent-browser/auth.json",
      "vm-home/.browser-profiles/chrome/Cookies", "vm-homes/abc/.browser-profiles/chromium/Cookies",
      "tmp/omb-mcp-123/mcp.json", ".tmp/secret",
      // Saved website logins and their key (server/login-store.ts).
      "logins.json.enc", "logins-key", "logins.json.enc.123.05a7b3e0-1234.tmp",
    ];
    for (const root of [source, target]) {
      for (const path of authPaths) {
        mkdirSync(join(root, path, ".."), { recursive: true });
        writeFileSync(join(root, path), root === source ? "SOURCE_SAVED_SECRET" : "DESTINATION_SAVED_SECRET");
      }
    }
    mkdirSync(join(source, "attachments"));
    writeFileSync(join(source, "attachments", "user-note.txt"), "A user-pasted secret is not silently redacted.");
    writeFileSync(join(source, "vm-home", "project.txt"), "ordinary managed VM file");
    json(join(source, "config.json"), { xai: { key: "SOURCE_SAVED_SECRET", url: "https://source.example" }, language: "ja" });
    json(join(source, "webhooks.json"), { webhooks: [
      { id: "same", endpointId: "same-endpoint", secretHash: "a".repeat(64), enabled: true, verificationPending: true },
      { id: "typed", endpointId: "typed-endpoint", secretHash: "c".repeat(64), pendingToken: "whsec_SOURCE_PENDING", signingSecret: "whsec_SOURCE_SIGNING", source: { type: "github", events: [], filters: {} }, enabled: true },
      { id: "kept", endpointId: "kept-endpoint", secretHash: "d".repeat(64), signingSecret: "whsec_SOURCE_SIGNING_KEPT", source: { type: "email", events: [], filters: {}, graph: { connector: "ms365" } }, graphSubscription: { id: "SOURCE_SUBSCRIPTION", resource: "me/events", connector: "ms365", expiresAt: 1, clientStateHash: "x" }, enabled: true },
    ] });
    // A poller's sealed password store never travels in a backup.
    writeFileSync(join(source, "trigger-poller-credentials.enc"), "SOURCE_SAVED_SECRET_POLLER");
    json(join(target, "config.json"), { xai: { key: "DESTINATION_SAVED_SECRET", url: "https://destination.example" }, language: "en" });
    json(join(target, "webhooks.json"), { webhooks: [
      { id: "same", endpointId: "same-endpoint", secretHash: "b".repeat(64) },
      { id: "kept", endpointId: "kept-endpoint", secretHash: "e".repeat(64), signingSecret: "whsec_DESTINATION_SIGNING", graphSubscription: { id: "DESTINATION_SUBSCRIPTION", resource: "me/events", connector: "ms365", expiresAt: 1, clientStateHash: "y" } },
    ] });
    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    const staged = await stageWorkspaceBackup(target, exported.path, { password: PASSWORD });
    const staging = join(target, ".backups", staged.id, "staged");
    const manifest = readJson(join(staging, "manifest.json"));
    expect(manifest).not.toHaveProperty("credentials");
    expect(manifest.summary).not.toHaveProperty("includesCredentials");
    for (const path of authPaths) expect(existsSync(join(staging, "data", path))).toBe(false);
    for (const entry of manifest.entries) if (entry.type === "file") {
      const text = readFileSync(join(staging, "data", entry.path), "utf8");
      for (const secret of ["SOURCE_SAVED_SECRET", "SOURCE_PENDING", "SOURCE_SIGNING", "SOURCE_SUBSCRIPTION"]) expect(text).not.toContain(secret);
    }
    expect(existsSync(join(staging, "data", "trigger-poller-credentials.enc"))).toBe(false);
    commitPendingWorkspaceRestore(target, staged.id);
    applyPendingWorkspaceRestore(target);
    for (const path of authPaths) expect(readFileSync(join(target, path), "utf8")).toBe("DESTINATION_SAVED_SECRET");
    expect(readFileSync(join(target, "vm-home", "project.txt"), "utf8")).toBe("ordinary managed VM file");
    expect(readFileSync(join(target, "attachments", "user-note.txt"), "utf8")).toBe("A user-pasted secret is not silently redacted.");
    expect(readJson(join(target, "config.json"))).toEqual({ xai: { key: "DESTINATION_SAVED_SECRET", url: "https://destination.example" }, language: "ja" });
    const restoredHooks = readJson(join(target, "webhooks.json")).webhooks;
    expect(restoredHooks[0]).toMatchObject({ secretHash: "b".repeat(64), enabled: false, verificationPending: false });
    // A typed trigger new to this server has no signing secret (the pop-up
    // asks for a new one); one this server already knew keeps its own.
    expect(restoredHooks[1]).toMatchObject({ id: "typed", enabled: false });
    expect(restoredHooks[1]).not.toHaveProperty("signingSecret");
    expect(restoredHooks[1]).not.toHaveProperty("pendingToken");
    expect(restoredHooks[2]).toMatchObject({ id: "kept", signingSecret: "whsec_DESTINATION_SIGNING", graphSubscription: { id: "DESTINATION_SUBSCRIPTION" } });
    // Export is read-only: the original login stores and webhook hash remain.
    for (const path of authPaths) expect(readFileSync(join(source, path), "utf8")).toBe("SOURCE_SAVED_SECRET");
    expect(readJson(join(source, "webhooks.json")).webhooks[0].secretHash).toBe("a".repeat(64));
  });

  it("exports the current SQLite roster as scrubbed portable JSON", async () => {
    const source = directory();
    const file = join(source, "bots.json");
    json(file, [{ id: "old" }]);
    vi.stubEnv("SAGAX_REGISTRY_STORAGE", "sqlite");
    const registry = botRegistry(file);
    try {
      registry.read();
      registry.write(JSON.stringify([{ id: "fern", tasks: [{ threadId: "leaf", confidential: true, title: "Private sprout" }] }]));
    } finally { vi.unstubAllEnvs(); }
    // Export with a live WAL, then release the database before Windows removes the fixture.
    const exported = await createWorkspaceBackup(source, { password: PASSWORD }).finally(() => registry.close());
    const staged = await stageWorkspaceBackup(source, exported.path, { password: PASSWORD });
    const data = join(source, ".backups", staged.id, "staged", "data");
    expect(readdirSync(data).some((name) => name.startsWith(REGISTRY_DB))).toBe(false);
    const bots = readJson(join(data, "bots.json"));
    expect(bots[0].id).toBe("fern");
    expect(bots[0].tasks[0].title).not.toBe("Private sprout");
  });

  it("refuses to back up unreadable saved bots, and a restore moves the index into the safety copy (#8007)", async () => {
    const unreadable = directory();
    writeFileSync(join(unreadable, "bots.json"), REGISTRY_MARKER_TEXT);
    await expect(createWorkspaceBackup(unreadable, { password: PASSWORD })).rejects.toThrow(/Saved bots could not be read/);
    const source = directory();
    const file = join(source, "bots.json");
    json(file, [{ id: "fern", tasks: [{ threadId: "bud" }] }]);
    const registry = botRegistry(file);
    registry.read();
    registry.write(JSON.stringify([{ id: "fern", tasks: [{ threadId: "bud" }, { threadId: "after-import" }] }]));
    const exported = await createWorkspaceBackup(source, { password: PASSWORD }).finally(() => registry.close());
    const target = directory();
    json(join(target, "bots.json"), [{ id: "old" }]);
    const own = botRegistry(join(target, "bots.json"));
    own.read();
    own.close();
    const staged = await stageWorkspaceBackup(target, exported.path, { password: PASSWORD });
    commitPendingWorkspaceRestore(target, staged.id);
    const result = applyPendingWorkspaceRestore(target);
    expect(result).toMatchObject({ restored: true, id: staged.id });
    expect(existsSync(join(target, REGISTRY_DB))).toBe(false);
    expect(existsSync(join(result.safetyCopyPath!, "data", REGISTRY_DB))).toBe(true);
    const restoredRegistry = botRegistry(join(target, "bots.json"));
    const restored = JSON.parse(restoredRegistry.read());
    restoredRegistry.close();
    expect(restored.map((bot: { id: string; tasks: Array<{ threadId: string }> }) => [bot.id, bot.tasks.map((task) => task.threadId)])).toEqual([["fern", ["bud", "after-import"]]]);
  });

  it("never lists a per-turn hook token directory in a backup manifest", async () => {
    const source = directory();
    mkdirSync(join(source, "hook-tokens"), { mode: 0o700 });
    writeFileSync(join(source, "hook-tokens", `${"a".repeat(24)}.token`), "SOURCE_TURN_BEARER", { mode: 0o600 });
    mkdirSync(join(source, "attachments"));
    writeFileSync(join(source, "attachments", "note.txt"), "ordinary user file");
    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    const staged = await stageWorkspaceBackup(source, exported.path, { password: PASSWORD });
    const staging = join(source, ".backups", staged.id, "staged");
    const paths: string[] = readJson(join(staging, "manifest.json")).entries.map((entry: { path: string }) => entry.path);
    expect(paths).toContain("attachments/note.txt");
    expect(paths.filter((path) => /token/i.test(path))).toEqual([]);
    expect(existsSync(join(staging, "data", "hook-tokens"))).toBe(false);
    for (const path of paths) {
      if (statSync(join(staging, "data", path)).isFile()) expect(readFileSync(join(staging, "data", path), "utf8")).not.toContain("SOURCE_TURN_BEARER");
    }
  });

  it("leaves a log folder's line counts out and keeps its logs (#3666)", async () => {
    const source = directory();
    mkdirSync(join(source, "events"));
    writeFileSync(join(source, "events", "t1.ndjson"), '{"type":"turn.started"}\n');
    writeFileSync(join(source, "events", ".line-counts.json"), "{}");
    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    const staged = await stageWorkspaceBackup(source, exported.path, { password: PASSWORD });
    const paths: string[] = readJson(join(source, ".backups", staged.id, "staged", "manifest.json")).entries.map((entry: { path: string }) => entry.path);
    expect(paths.filter((path) => path.startsWith("events"))).toEqual(["events", "events/t1.ndjson"]);
  });

  it("leaves the Organization library's downloaded catalog and release files out, and keeps what the runtime added", async () => {
    const source = directory(), library = join(source, "org-library"), sha = "b".repeat(64);
    mkdirSync(join(library, "blobs"), { recursive: true, mode: 0o700 });
    json(join(library, "state.json"), { version: 1, source: null, appliedDigest: null, installs: {} });
    json(join(library, "presets.json"), { version: 1, presets: [] });
    writeFileSync(join(library, "catalog.json"), "ORGANIZATION_CATALOG_BYTES", { mode: 0o600 });
    writeFileSync(join(library, `catalog.json.${"0".repeat(8)}-0000-4000-8000-${"0".repeat(12)}.tmp`), "ORGANIZATION_CATALOG_BYTES", { mode: 0o600 });
    writeFileSync(join(library, "blobs", `${sha}.json`), "ORGANIZATION_RELEASE_BYTES", { mode: 0o600 });
    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    const staged = await stageWorkspaceBackup(source, exported.path, { password: PASSWORD });
    const staging = join(source, ".backups", staged.id, "staged");
    const paths: string[] = readJson(join(staging, "manifest.json")).entries.map((entry: { path: string }) => entry.path);
    expect(paths.filter((path) => path.startsWith("org-library"))).toEqual(["org-library", "org-library/presets.json", "org-library/state.json"]);
    expect(existsSync(join(staging, "data", "org-library", "blobs"))).toBe(false);
    for (const path of paths) {
      if (statSync(join(staging, "data", path)).isFile()) expect(readFileSync(join(staging, "data", path), "utf8")).not.toMatch(/ORGANIZATION_(?:CATALOG|RELEASE)_BYTES/);
    }
  });

  it("carries the organization skills library index as its own versioned part, never the sealed store, and leaves it for the boot to adopt", async () => {
    const source = directory(), target = directory();
    json(join(source, "bots.json"), []);
    const text = "---\nname: lib-check\ndescription: Library fixture.\n---\nLIBRARY_SKILL_MARKER\n";
    mkdirSync(join(source, "skills-library", "skills", "lib-check"), { recursive: true });
    writeFileSync(join(source, "skills-library", "skills", "lib-check", "SKILL.md"), text);
    // a pending import of an earlier restore is that restore's, never exported
    writeFileSync(join(source, "skills-library", "restore-import.json"), "{}");
    // the sealed store itself never leaves, whatever it holds
    writeFileSync(join(source, "installation-capabilities.enc"), "SEALED_STORE_MARKER");
    writeFileSync(join(target, "installation-capabilities.enc"), "DESTINATION_STORE");
    const entries = { "lib-check": { name: "lib-check", description: "Library fixture.", source: "local-import", sha256: createHash("sha256").update(text).digest("hex"), importedAt: "2026-11-01T00:00:00.000Z", reviewState: "approved", warnings: [], skippedFiles: [] } };
    const exported = await createWorkspaceBackup(source, { password: PASSWORD, skillsLibraryIndex: { entries } });
    const staged = await stageWorkspaceBackup(target, exported.path, { password: PASSWORD });
    const staging = join(target, ".backups", staged.id, "staged");
    const manifest = readJson(join(staging, "manifest.json"));
    expect(manifest.parts.skillsLibraryIndex).toMatchObject({ path: "skills-library-index.json", version: 1, entries: 1 });
    expect(readJson(join(staging, "skills-library-index.json"))).toEqual({ format: "sagax.skills-library-index", version: 1, entries });
    const paths: string[] = manifest.entries.map((entry: { path: string }) => entry.path);
    expect(paths).toContain("skills-library/skills/lib-check/SKILL.md");
    expect(paths.some((path) => path.includes("installation-capabilities") || path.includes("restore-import"))).toBe(false);
    expect(readFileSync(exported.path).includes(Buffer.from("LIBRARY_SKILL_MARKER"))).toBe(false);
    commitPendingWorkspaceRestore(target, staged.id);
    expect(applyPendingWorkspaceRestore(target).restored).toBe(true);
    expect(readJson(join(target, "skills-library", "restore-import.json"))).toEqual({ format: "sagax.skills-library-index", version: 1, mode: "replace", restoreId: staged.id, entries });
    expect(readFileSync(join(target, "skills-library", "skills", "lib-check", "SKILL.md"), "utf8")).toBe(text);
    expect(readFileSync(join(target, "installation-capabilities.enc"), "utf8")).toBe("DESTINATION_STORE");
  });

  it("says so when the library index cannot be read, and refuses a tampered or undeclared index part", async () => {
    const source = directory();
    json(join(source, "bots.json"), []);
    const unreadable = await createWorkspaceBackup(source, { password: PASSWORD, skillsLibraryIndex: { unreadable: true } });
    expect(unreadable.summary.warnings.some((warning) => /skills library index could not be read/.test(warning))).toBe(true);
    const target = directory();
    const staged = await stageWorkspaceBackup(target, unreadable.path, { password: PASSWORD });
    expect(readJson(join(target, ".backups", staged.id, "staged", "manifest.json")).parts).toBeUndefined();
    writeFileSync(join(target, ".backups", staged.id, "staged", "skills-library-index.json"), "{}");
    expect(() => commitPendingWorkspaceRestore(target, staged.id)).toThrow(/absent from its manifest/);

    const exported = await createWorkspaceBackup(source, { password: PASSWORD, skillsLibraryIndex: { entries: {} } });
    const other = directory();
    const tampered = await stageWorkspaceBackup(other, exported.path, { password: PASSWORD });
    writeFileSync(join(other, ".backups", tampered.id, "staged", "skills-library-index.json"), JSON.stringify({ format: "sagax.skills-library-index", version: 1, entries: { x: {} } }));
    expect(() => commitPendingWorkspaceRestore(other, tampered.id)).toThrow(/checksum/);
    expect(readPendingWorkspaceRestoreMetadata(other)).toBeNull();
  });

  it("keeps the destination's local operator when restoring an archive without principals", async () => {
    const source = directory();
    writeFileSync(join(source, "note.txt"), "from before principals");
    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    const target = directory();
    const local = new PrincipalRegistry({ path: join(target, "principals.json") }).localOperator("owner@example.com");
    const staged = await stageWorkspaceBackup(target, exported.path, { password: PASSWORD });
    commitPendingWorkspaceRestore(target, staged.id);
    expect(applyPendingWorkspaceRestore(target)).toMatchObject({ restored: true });
    expect(readFileSync(join(target, "note.txt"), "utf8")).toBe("from before principals");
    const after = new PrincipalRegistry({ path: join(target, "principals.json") });
    expect(after.local()?.id).toBe(local.id);
    expect(after.list()).toHaveLength(1);
  });

  it("merges an archive's principals by id and never replaces the destination's local operator", async () => {
    const source = directory();
    const sourceRegistry = new PrincipalRegistry({ path: join(source, "principals.json") });
    const sourceLocal = sourceRegistry.localOperator("old@example.com");
    const morgan = sourceRegistry.forAccount({ email: "morgan@example.com" });
    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    const target = directory();
    const targetRegistry = new PrincipalRegistry({ path: join(target, "principals.json") });
    const local = targetRegistry.localOperator("owner@example.com");
    const staged = await stageWorkspaceBackup(target, exported.path, { password: PASSWORD });
    commitPendingWorkspaceRestore(target, staged.id);
    expect(applyPendingWorkspaceRestore(target)).toMatchObject({ restored: true });
    const after = new PrincipalRegistry({ path: join(target, "principals.json") });
    expect(after.local()?.id).toBe(local.id);
    expect(after.list().filter((p) => p.local)).toHaveLength(1);
    expect(after.byId(morgan.id)).toMatchObject({ email: "morgan@example.com" });
    expect(after.byId(sourceLocal.id)).toMatchObject({ email: "old@example.com" });
    expect(after.byId(sourceLocal.id)?.local).toBeUndefined();
  });

  it("leaves the destination's session open-marker in place, so a crash before a restore still ends account sign-ins", async () => {
    const source = directory(), target = directory();
    json(join(source, "bots.json"), [{ id: "bot" }]);
    // The source is running: its marker exists, and is never exported.
    writeFileSync(join(source, "sessions.json.open"), "Session registry is open.\n");
    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    // The destination crashed with an account session saved.
    const sessions = new SessionRegistry({ file: join(target, "sessions.json") });
    sessions.issue({ label: "Member", scopes: ["client"], userId: "user-1" });
    expect(existsSync(join(target, "sessions.json.open"))).toBe(true);
    const staged = await stageWorkspaceBackup(target, exported.path, { password: PASSWORD });
    expect(readJson(join(target, ".backups", staged.id, "staged", "manifest.json")).entries.map((entry: { path: string }) => entry.path)).not.toContain("sessions.json.open");
    commitPendingWorkspaceRestore(target, staged.id);
    expect(applyPendingWorkspaceRestore(target)).toMatchObject({ restored: true });
    expect(existsSync(join(target, "sessions.json.open"))).toBe(true);
    expect(existsSync(join(target, ".backups", `safety-${staged.id}`, "data", "sessions.json.open"))).toBe(false);
    expect(new SessionRegistry({ file: join(target, "sessions.json") }).list()).toEqual([]);
  });

  it("accepts a plain backup and rejects the same payload compressed with gzip, zstd or Brotli", async () => {
    const source = directory();
    const target = directory();
    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    const payload = decryptExportedPayload(readFileSync(exported.path));
    const plain = await stageWorkspaceBackup(target, encryptedPayload(source, payload), { password: PASSWORD });
    removeWorkspaceBackupJob(target, plain.id);

    const formats = [
      ["gzip", gzipSync, /Compressed payloads are not supported/],
      ["zstd", zstdCompressSync, /Compressed payloads are not supported/],
      ["Brotli", brotliCompressSync, /archive|checksum/i],
    ] as const;
    for (const [name, compress, error] of formats) {
      const archive = encryptedPayload(source, compress(payload));
      await expect(stageWorkspaceBackup(target, archive, { password: PASSWORD }), name).rejects.toThrow(error);
      expect(readdirSync(join(target, ".backups")), name).toEqual([]);
    }
  });

  it("leaves a confidential thread's Data folder out of the backup and keeps every other sheet", async () => {
    const source = directory();
    const thread = join(source, "data-scopes", "bot", "t-0123456789abcdef");
    const person = join(source, "data-scopes", "bot", "p-0123456789abcdef");
    for (const folderPath of [join(thread, "data-exports"), person, join(source, "bots", "bot")]) mkdirSync(folderPath, { recursive: true });
    writeFileSync(join(thread, "sheet.json"), '{"cards":[{"sql":"SELECT CONFIDENTIAL_SHEET"}]}');
    writeFileSync(join(thread, "data-exports", "x.csv"), "CONFIDENTIAL_SHEET");
    writeFileSync(join(person, "sheet.json"), '{"cards":[{"sql":"SELECT PERSON_SHEET"}]}');
    writeFileSync(join(source, "bots", "bot", "sheet.json"), '{"cards":[{"sql":"SELECT BOT_SHEET"}]}');
    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    const staged = await stageWorkspaceBackup(source, exported.path, { password: PASSWORD });
    const staging = join(source, ".backups", staged.id, "staged");
    const paths: string[] = readJson(join(staging, "manifest.json")).entries.map((entry: { path: string }) => entry.path);
    expect(paths).toContain("data-scopes/bot/p-0123456789abcdef/sheet.json");
    expect(paths).toContain("bots/bot/sheet.json");
    expect(paths.filter((path) => path.includes("t-0123456789abcdef"))).toEqual([]);
    for (const path of paths) {
      if (statSync(join(staging, "data", path)).isFile()) expect(readFileSync(join(staging, "data", path), "utf8")).not.toContain("CONFIDENTIAL_SHEET");
    }
  });

  it("leaves a confidential thread's teammate work out of the runtime database it backs up", async () => {
    const source = directory();
    json(join(source, "bots.json"), [{ id: "bot", threadId: "plain", tasks: [{ threadId: "plain" }, { threadId: "secret", confidential: true }] }]);
    const runtime = openRuntimeStore(join(source, "runtime.db"));
    try {
      // the confidential thread asked a teammate (root and child), and did work for another tree
      runtime.insert({ ...RUNTIME_ROW, id: "asked", rootId: "asked", brief: "CONFIDENTIAL_BRIEF", result: "CONFIDENTIAL_RESULT",
        requester: { kind: "person", threadId: "secret" }, assignee: { botId: "bot", destination: { kind: "standing_thread", threadId: "secret" } } },
      { kind: "enqueued", detail: "needs_input: CONFIDENTIAL_QUESTION" });
      runtime.insert({ ...RUNTIME_ROW, id: "asked1", rootId: "asked", parentId: "asked", depth: 1, brief: "CONFIDENTIAL_CHILD",
        requester: { kind: "bot_turn", botId: "bot", threadId: "secret" }, assignee: { botId: "peer", destination: { kind: "work_thread", threadId: "w" } } },
      { kind: "enqueued" });
      runtime.addInbox({ id: "inbox", ownerThreadId: "secret", assignmentId: "asked1", kind: "settled", createdAt: 2_000 });
      runtime.insert({ ...RUNTIME_ROW, id: "theirs", rootId: "theirs", brief: "ORDINARY_BRIEF" }, { kind: "enqueued" });
      runtime.insert({ ...RUNTIME_ROW, id: "theirs1", rootId: "theirs", parentId: "theirs", depth: 1, brief: "CONFIDENTIAL_WORK",
        result: "CONFIDENTIAL_WORK_RESULT", requester: { kind: "bot_turn", botId: "bot", threadId: "thread" },
        assignee: { botId: "bot", destination: { kind: "work_thread", threadId: "secret" } } }, { kind: "enqueued" });
      runtime.insert({ ...RUNTIME_ROW, id: "plain", rootId: "plain", brief: "PLAIN_BRIEF",
        requester: { kind: "person", threadId: "plain" }, assignee: { botId: "bot", destination: { kind: "standing_thread", threadId: "plain" } } },
      { kind: "enqueued" });
    } finally { runtime.close(); }
    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    const target = directory();
    const staged = await stageWorkspaceBackup(target, exported.path, { password: PASSWORD });
    const snapshot = join(target, ".backups", staged.id, "staged", "data", "runtime.db");
    expect(readFileSync(snapshot).includes("CONFIDENTIAL")).toBe(false);
    const db = new DatabaseSync(snapshot, { readOnly: true });
    try {
      expect((db.prepare("SELECT id FROM assignments ORDER BY id").all() as Array<{ id: string }>).map((row) => row.id)).toEqual(["plain"]);
      expect(db.prepare("SELECT count(*) AS n FROM inbox").get()).toEqual({ n: 0 });
      expect(db.prepare("SELECT count(*) AS n FROM assignment_events WHERE assignment_id <> 'plain'").get()).toEqual({ n: 0 });
    } finally { db.close(); }
    // the live database itself is untouched by the backup
    const live = openRuntimeStore(join(source, "runtime.db"));
    try { expect(live.all().map((row) => row.id).sort()).toEqual(["asked", "asked1", "plain", "theirs", "theirs1"]); } finally { live.close(); }
  });

  it("strips a confidential thread's receipts and search terms from the message snapshot, and the terms of a thread deleted live", () => {
    const root = directory();
    const path = join(root, "messages-snapshot.db");
    const db = new DatabaseSync(path);
    db.exec(`CREATE TABLE messages(thread_id TEXT, id TEXT, text TEXT, json TEXT, PRIMARY KEY(thread_id,id));
      CREATE VIRTUAL TABLE messages_fts USING fts5(text, content='messages', content_rowid='rowid', tokenize='unicode61');
      CREATE TRIGGER messages_fts_ai AFTER INSERT ON messages BEGIN INSERT INTO messages_fts(rowid, text) VALUES (new.rowid, new.text); END;
      CREATE TRIGGER messages_fts_ad AFTER DELETE ON messages BEGIN INSERT INTO messages_fts(messages_fts, rowid, text) VALUES ('delete', old.rowid, old.text); END;
      CREATE TABLE command_receipts(kind TEXT NOT NULL, key TEXT NOT NULL, at INTEGER NOT NULL, result TEXT NOT NULL, PRIMARY KEY (kind, key));`);
    const insert = db.prepare("INSERT INTO messages VALUES (?, ?, ?, ?)");
    insert.run("secret", "m1", "confidentialterm alpha", "{}");
    insert.run("gone", "m1", "deletedterm beta", "{}");
    insert.run("plain", "m1", "ordinaryterm gamma", "{}");
    const receipt = db.prepare("INSERT INTO command_receipts VALUES ('digest.append', ?, 1, ?)");
    receipt.run("secret:turn", JSON.stringify({ text: "confidentialreceipt" }));
    receipt.run("plain:turn", JSON.stringify({ text: "ordinaryreceipt" }));
    // a thread deleted live before the backup: only a delete marker in the index
    db.prepare("DELETE FROM messages WHERE thread_id = 'gone'").run();
    db.close();
    stripConfidentialMessages(path, new Set(["secret"]));
    const bytes = readFileSync(path);
    for (const term of ["confidentialterm", "confidentialreceipt", "deletedterm"]) expect(bytes.includes(term)).toBe(false);
    const after = new DatabaseSync(path, { readOnly: true });
    try {
      expect(after.prepare("SELECT key FROM command_receipts").all()).toEqual([{ key: "plain:turn" }]);
      expect(after.prepare("SELECT rowid FROM messages_fts WHERE messages_fts MATCH 'ordinaryterm'").all()).toHaveLength(1);
    } finally { after.close(); }
    // with no confidential thread left, a deletion since the last backup still cleans the copy
    const second = join(root, "second.db");
    const db2 = new DatabaseSync(second);
    db2.exec("CREATE TABLE messages(thread_id TEXT, id TEXT, text TEXT, json TEXT, PRIMARY KEY(thread_id,id));");
    db2.prepare("INSERT INTO messages VALUES ('gone', 'm1', ?, '{}')").run(`freepageterm ${"x".repeat(8_000)}`);
    db2.prepare("DELETE FROM messages").run();
    db2.close();
    // nothing to do without a confidential thread or a deletion since the last backup
    stripConfidentialMessages(second, new Set());
    expect(readFileSync(second).includes("freepageterm")).toBe(true);
    stripConfidentialMessages(second, new Set(), true);
    expect(readFileSync(second).includes("freepageterm")).toBe(false);
  });

  // The engines' own transcripts of a confidential thread (server/engines/engine-transcripts.ts).
  const SECRET_T = "5ec5ec5e-1111-4111-8111-111111111111";
  const SECRET_SID = "aaaaaaaa-3333-4333-8333-333333333333";
  const OLD_SID = "abababab-3333-4333-8333-444444444444";
  const LOGGED_SID = "acacacac-3333-4333-8333-555555555555";
  const PLAIN_SID = "bbbbbbbb-4444-4444-8444-444444444444";
  const CODEX_SECRET = "019a0000-5555-7555-8555-555555555555";
  const CODEX_PLAIN = "019a0000-6666-7666-8666-666666666666";
  const put = (path: string, content: string | Buffer) => { mkdirSync(join(path, ".."), { recursive: true }); writeFileSync(path, content); };
  function engineHomes(root: string, logged = true): void {
    const claude = join(root, "principals", "pr_ana", "claude");
    put(join(claude, "projects", `-x-task-workspaces-bot-${SECRET_T}`, `${SECRET_SID}.jsonl`), "CONFIDENTIAL_ENGINE transcript\n");
    put(join(claude, "projects", "-x-task-workspaces-bot-plain", `${PLAIN_SID}.jsonl`), `ORDINARY transcript that lists ${SECRET_T}\n`);
    put(join(claude, "todos", `${OLD_SID}-agent-${OLD_SID}.json`), "CONFIDENTIAL_ENGINE todo");
    put(join(claude, "history.jsonl"), `${JSON.stringify({ display: "CONFIDENTIAL_ENGINE prompt", project: `/x/task-workspaces/bot/${SECRET_T}`, sessionId: SECRET_SID })}\n${JSON.stringify({ display: "ORDINARY prompt", project: "/x/task-workspaces/bot/plain", sessionId: PLAIN_SID })}\n`);
    const codex = join(root, "principals", "pr_ana", "codex");
    put(join(codex, "sessions", "2026", "10", "18", `rollout-2026-10-18T10-00-00-${CODEX_SECRET}.jsonl`), "CONFIDENTIAL_ENGINE rollout\n");
    put(join(codex, "sessions", "2026", "10", "18", `rollout-2026-10-18T11-00-00-${CODEX_PLAIN}.jsonl`), "ORDINARY rollout\n");
    const state = new DatabaseSync(join(codex, "state_5.sqlite"));
    state.exec("PRAGMA journal_mode = WAL; CREATE TABLE threads (id TEXT PRIMARY KEY, cwd TEXT NOT NULL, title TEXT NOT NULL)");
    state.prepare("INSERT INTO threads VALUES (?, ?, 'CONFIDENTIAL_ENGINE title')").run(CODEX_SECRET, `/x/task-workspaces/bot/${SECRET_T}`);
    state.prepare("INSERT INTO threads VALUES (?, ?, 'ORDINARY title')").run(CODEX_PLAIN, "/x/task-workspaces/bot/plain");
    state.close();
    put(join(root, "engine-policies", "hermes-org", "sessions", `session_${SECRET_SID}.json`), "CONFIDENTIAL_ENGINE hermes");
    // a session only the thread's event log names (no archive carries that log)
    if (logged) put(join(root, "principals", "pr_ana", "grok", ".grok", "sessions", "shared", LOGGED_SID, "chat_history.jsonl"), "CONFIDENTIAL_ENGINE grok");
  }
  const roster = [{ id: "bot", threadId: "plain", tasks: [
    { threadId: "plain", resumeCursors: { claude: PLAIN_SID } },
    { threadId: SECRET_T, confidential: true, resumeCursors: { claude: SECRET_SID }, engineSessions: [OLD_SID, SECRET_SID] },
  ] }];
  function expectNoEngineTranscript(data: string, paths: string[]): void {
    for (const path of paths) {
      const at = join(data, path);
      if (!statSync(at).isFile()) continue;
      expect(readFileSync(at).includes("CONFIDENTIAL_ENGINE"), path).toBe(false);
    }
    for (const path of [`principals/pr_ana/claude/projects/-x-task-workspaces-bot-plain/${PLAIN_SID}.jsonl`, `principals/pr_ana/codex/sessions/2026/10/18/rollout-2026-10-18T11-00-00-${CODEX_PLAIN}.jsonl`]) expect(paths).toContain(path);
    expect(readFileSync(join(data, "principals/pr_ana/claude/history.jsonl"), "utf8")).toContain("ORDINARY prompt");
    // read from a copy: opening the staged file would leave journal files beside it
    const copy = join(directory(), "state.sqlite");
    cpSync(join(data, "principals/pr_ana/codex/state_5.sqlite"), copy);
    const state = new DatabaseSync(copy, { readOnly: true });
    try { expect(state.prepare("SELECT id FROM threads").all()).toEqual([{ id: CODEX_PLAIN }]); } finally { state.close(); }
  }

  it("leaves the engines' own transcripts of a confidential thread out of the backup, and every other thread's in", async () => {
    const source = directory();
    json(join(source, "bots.json"), roster);
    engineHomes(source);
    // a session only its event log still names
    put(join(source, "events", `${SECRET_T}.ndjson`), `${JSON.stringify({ type: "session.started", sessionId: LOGGED_SID })}\n`);
    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    const staged = await stageWorkspaceBackup(source, exported.path, { password: PASSWORD });
    const data = join(source, ".backups", staged.id, "staged", "data");
    const paths: string[] = readJson(join(source, ".backups", staged.id, "staged", "manifest.json")).entries.map((entry: { path: string }) => entry.path);
    expect(paths.filter((path) => [SECRET_T, SECRET_SID, OLD_SID, LOGGED_SID, CODEX_SECRET].some((key) => path.includes(key)))).toEqual([]);
    expect(paths.filter((path) => /state_5\.sqlite-(?:wal|shm)$/.test(path))).toEqual([]);
    expectNoEngineTranscript(data, paths);
    // the live homes are untouched: a backup only copies
    expect(existsSync(join(source, "principals", "pr_ana", "claude", "projects", `-x-task-workspaces-bot-${SECRET_T}`, `${SECRET_SID}.jsonl`))).toBe(true);
  });

  it("restores an archive that holds a confidential thread's engine transcripts without installing them", async () => {
    // an archive from a release that copied the engine homes whole
    const forged = directory();
    json(join(forged, "bots.json"), roster);
    engineHomes(forged, false);
    const probeSource = directory();
    const probeArchive = await createWorkspaceBackup(probeSource, { password: PASSWORD });
    const probe = await stageWorkspaceBackup(probeSource, probeArchive.path, { password: PASSWORD });
    const base = olderReleaseManifest(readJson(join(probeSource, ".backups", probe.id, "staged", "manifest.json")));
    const entries: Array<{ path: string; type: "file" | "directory"; size: number; mode: number; sha256?: string }> = [];
    const blocks: Buffer[] = [];
    const add = (dir: string, prefix = "") => {
      for (const name of readdirSync(dir).sort()) {
        const path = prefix ? `${prefix}/${name}` : name;
        const at = join(dir, name);
        if (statSync(at).isDirectory()) {
          entries.push({ path, type: "directory", size: 0, mode: 0o700 });
          blocks.push(tarEntry(`data/${path}`, "Directory"));
          add(at, path);
        } else {
          const content = readFileSync(at);
          entries.push({ path, type: "file", size: content.length, mode: 0o600, sha256: createHash("sha256").update(content).digest("hex") });
          const header = new Header({ path: `data/${path}`, type: "File", size: content.length, mode: 0o600 });
          const block = Buffer.alloc(512);
          header.encode(block);
          blocks.push(block, content, Buffer.alloc((512 - content.length % 512) % 512));
        }
      }
    };
    add(forged);
    const manifest = { ...base, sourceDataDir: "/x", entries, summary: { ...base.summary, bots: 1,
      files: entries.filter((entry) => entry.type === "file").length, directories: entries.filter((entry) => entry.type === "directory").length,
      bytes: entries.reduce((total, entry) => total + entry.size, 0) } };
    const archive = encryptedPayload(forged, Buffer.concat([tarEntry("manifest.json", "File", JSON.stringify(manifest)), tarEntry("data", "Directory"), ...blocks, Buffer.alloc(1024)]));
    const target = directory();
    const staged = await stageWorkspaceBackup(target, archive, { password: PASSWORD });
    const staging = join(target, ".backups", staged.id, "staged");
    const stagedPaths: string[] = readJson(join(staging, "manifest.json")).entries.map((entry: { path: string }) => entry.path);
    expect(stagedPaths.filter((path) => [SECRET_SID, OLD_SID, CODEX_SECRET].some((key) => path.includes(key)) || path.includes(SECRET_T) && path.startsWith("principals/"))).toEqual([]);
    expectNoEngineTranscript(join(staging, "data"), stagedPaths);
    commitPendingWorkspaceRestore(target, staged.id);
    expect(applyPendingWorkspaceRestore(target)).toMatchObject({ restored: true });
    expect(existsSync(join(target, "principals", "pr_ana", "claude", "projects", `-x-task-workspaces-bot-${SECRET_T}`))).toBe(false);
    expect(existsSync(join(target, "principals", "pr_ana", "claude", "todos", `${OLD_SID}-agent-${OLD_SID}.json`))).toBe(false);
    expect(readFileSync(join(target, "principals", "pr_ana", "claude", "projects", "-x-task-workspaces-bot-plain", `${PLAIN_SID}.jsonl`), "utf8")).toContain("ORDINARY");
    expect(readFileSync(join(target, "principals", "pr_ana", "claude", "history.jsonl"), "utf8")).not.toContain("CONFIDENTIAL_ENGINE");
  });

  it("cleans the database copies after a confidential thread was deleted, then clears the note", async () => {
    const source = directory();
    json(join(source, "bots.json"), [{ id: "bot", threadId: "plain", tasks: [{ threadId: "plain" }] }]);
    const db = new DatabaseSync(join(source, "messages.db"));
    db.exec("CREATE TABLE messages(thread_id TEXT, id TEXT, text TEXT, json TEXT, PRIMARY KEY(thread_id,id)); CREATE TABLE thread_state(thread_id TEXT PRIMARY KEY, active_leaf_id TEXT);");
    db.prepare("INSERT INTO messages VALUES ('gone', 'm1', ?, '{}')").run(`deletedconfidential ${"x".repeat(8_000)}`);
    db.prepare("INSERT INTO messages VALUES ('plain', 'm1', 'kept', '{}')").run();
    db.prepare("DELETE FROM messages WHERE thread_id = 'gone'").run();
    db.close();
    writeFileSync(join(source, "confidential-forgotten"), "");
    writeFileSync(join(source, "room-handoffs.json.migrated"), "[]");
    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    expect(existsSync(join(source, "confidential-forgotten"))).toBe(false);
    const target = directory();
    const staged = await stageWorkspaceBackup(target, exported.path, { password: PASSWORD });
    const data = join(target, ".backups", staged.id, "staged", "data");
    expect(readFileSync(join(data, "messages.db")).includes("deletedconfidential")).toBe(false);
    for (const name of ["confidential-forgotten", "room-handoffs.json.migrated"]) expect(existsSync(join(data, name))).toBe(false);
  });

  it("restores an archive that holds a confidential thread's sheet without ever installing it", async () => {
    const source = directory();
    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    const probe = await stageWorkspaceBackup(source, exported.path, { password: PASSWORD });
    const base = olderReleaseManifest(readJson(join(source, ".backups", probe.id, "staged", "manifest.json")));
    const sheet = '{"cards":[{"sql":"SELECT CONFIDENTIAL_SHEET"}]}';
    const other = '{"cards":[{"sql":"SELECT PERSON_SHEET"}]}';
    const file = (path: string, content: string) => ({ path, type: "file", size: Buffer.byteLength(content), mode: 0o600, sha256: createHash("sha256").update(content).digest("hex") });
    const dir = (path: string) => ({ path, type: "directory", size: 0, mode: 0o700 });
    const confidential = "data-scopes/bot/t-0123456789abcdef";
    const person = "data-scopes/bot/p-0123456789abcdef";
    // another spelling of the same folder, and an empty thread folder alone
    const cased = "data-scopes/other/T-fedcba9876543210";
    const empty = "data-scopes/bot/t-00000000000000ff";
    const manifest = {
      ...base,
      entries: [dir("data-scopes"), dir("data-scopes/bot"), dir(confidential), file(`${confidential}/sheet.json`, sheet), dir(person), file(`${person}/sheet.json`, other),
        dir("data-scopes/other"), dir(cased), file(`${cased}/sheet.json`, sheet), dir(empty)],
      summary: { ...base.summary, directories: 7, files: 3, bytes: 2 * Buffer.byteLength(sheet) + Buffer.byteLength(other) },
    };
    const archive = encryptedPayload(source, Buffer.concat([
      tarEntry("manifest.json", "File", JSON.stringify(manifest)), tarEntry("data", "Directory"), tarEntry("data/data-scopes", "Directory"),
      tarEntry("data/data-scopes/bot", "Directory"), tarEntry(`data/${confidential}`, "Directory"), tarEntry(`data/${confidential}/sheet.json`, "File", sheet),
      tarEntry(`data/${person}`, "Directory"), tarEntry(`data/${person}/sheet.json`, "File", other),
      tarEntry("data/data-scopes/other", "Directory"), tarEntry(`data/${cased}`, "Directory"), tarEntry(`data/${cased}/sheet.json`, "File", sheet),
      tarEntry(`data/${empty}`, "Directory"), Buffer.alloc(1024),
    ]));
    const target = directory();
    // the destination's own confidential Data is not carried into the restored workspace either
    mkdirSync(join(target, confidential), { recursive: true });
    writeFileSync(join(target, confidential, "sheet.json"), "DESTINATION_SHEET");
    const staged = await stageWorkspaceBackup(target, archive, { password: PASSWORD });
    // the staged copy keeps nothing of it, and the preview counts nothing of it
    expect(staged.summary).toMatchObject({ files: 1, directories: 4, bytes: Buffer.byteLength(other) });
    const staging = join(target, ".backups", staged.id, "staged");
    const stagedPaths: string[] = readJson(join(staging, "manifest.json")).entries.map((entry: { path: string }) => entry.path);
    expect(stagedPaths.filter((path) => /\/t-/i.test(path))).toEqual([]);
    for (const path of [confidential, cased, empty]) expect(existsSync(join(staging, "data", path))).toBe(false);
    expect(readStagedWorkspaceBackup(target, staged.id).summary).toMatchObject({ files: 1 });
    commitPendingWorkspaceRestore(target, staged.id);
    expect(applyPendingWorkspaceRestore(target)).toMatchObject({ restored: true });
    expect(readFileSync(join(target, person, "sheet.json"), "utf8")).toBe(other);
    for (const path of [confidential, cased, empty]) expect(existsSync(join(target, path))).toBe(false);
  });

  it("keeps every engine's settings and never its sign-in: the person signs in again after a restore", async () => {
    const source = directory();
    const put = (path: string, content: string) => { mkdirSync(join(path, ".."), { recursive: true }); writeFileSync(path, content); };
    const ana = join(source, "principals", "pr_ana");
    const secrets: Record<string, string> = {
      "claude/.credentials.json": '{"claudeAiOauth":{"accessToken":"ENGINE_TOKEN_claude"}}',
      "claude/backups/.claude.json.backup.1792350746720": '{"oauthAccount":{"emailAddress":"ENGINE_TOKEN_backup"}}',
      "claude/.pulsabot-login.json": '{"at":1}',
      "codex/auth.json": '{"OPENAI_API_KEY":"ENGINE_TOKEN_codex"}',
      "codex/.credentials.json": '{"mcp":"ENGINE_TOKEN_codex_mcp"}',
      "grok/.grok/auth.json": '{"x":{"key":"ENGINE_TOKEN_grok","refresh_token":"ENGINE_TOKEN_grok"}}',
      "grok/.grok/mcp_credentials.json": '{"x":{"token_response":{"access_token":"ENGINE_TOKEN_grok_mcp"}}}',
      "kimi/credentials/kimi-code.json": '{"access_token":"ENGINE_TOKEN_kimi"}',
      "piAgent-key/auth.json": '{"anthropic":{"type":"api_key","key":"ENGINE_TOKEN_pi"}}',
      "geminiAgent-key/.gemini/oauth_creds.json": '{"refresh_token":"ENGINE_TOKEN_gemini"}',
    };
    const settings: Record<string, string> = {
      "claude/settings.json": '{"model":"opus"}', "claude/CLAUDE.md": "Ana's rules", "codex/config.toml": 'model = "gpt-5"\n',
      "grok/.grok/config.toml": "[ui]\n", "kimi/config.toml": "[kimi]\n", "piAgent-key/settings.json": '{"defaultModel":"x"}',
      "geminiAgent-key/.gemini/settings.json": '{"theme":"x"}',
    };
    for (const [path, content] of Object.entries({ ...secrets, ...settings })) put(join(ana, path), content);
    put(join(ana, "claude", ".claude.json"), JSON.stringify({ theme: "dark", oauthAccount: { emailAddress: "ENGINE_TOKEN_account" }, primaryApiKey: "ENGINE_TOKEN_apikey", customApiKeyResponses: { approved: ["ENGINE_TOKEN_suffix"] } }));
    put(join(source, "org", "grokAgent-key", ".grok", "auth.json"), "ENGINE_TOKEN_org");
    put(join(source, "engine-policies", "hermes-org", "config.yaml"), "model: x\n");
    put(join(source, "engine-policies", "hermes-org", "auth.json"), "ENGINE_TOKEN_hermes");
    // Sagax's own sign-ins: a person's MCP OAuth tokens and cloud agent keys,
    // the marketplace Git tokens, revocations pending, a turn's bearer
    put(join(ana, "mcp-oauth.enc"), "ENGINE_TOKEN_mcp");
    put(join(ana, "cloud-agent-credentials.enc"), "ENGINE_TOKEN_cloud");
    put(join(source, "marketplace-tokens.enc"), "ENGINE_TOKEN_marketplace");
    put(join(source, "idp-revocations.enc"), "ENGINE_TOKEN_revocations");
    put(join(source, "comms-tokens", "abc.token"), "ENGINE_TOKEN_comms");
    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    expect(exported.summary.exclusions.join(" ")).toMatch(/No secret is included/);
    const target = directory();
    // the destination's own sign-in under the same person stays this machine's
    put(join(target, "principals", "pr_ana", "claude", ".credentials.json"), "DESTINATION_TOKEN");
    // the workspace's own Git tokens stay this machine's
    put(join(target, "marketplace-tokens.enc"), "DESTINATION_MARKETPLACE");
    const staged = await stageWorkspaceBackup(target, exported.path, { password: PASSWORD });
    const stagedRoot = join(target, ".backups", staged.id, "staged");
    const paths: string[] = readJson(join(stagedRoot, "manifest.json")).entries.map((entry: { path: string }) => entry.path);
    for (const path of Object.keys(secrets)) expect(paths, path).not.toContain(`principals/pr_ana/${path}`);
    expect(paths).not.toContain("org/grokAgent-key/.grok/auth.json");
    expect(paths).not.toContain("engine-policies/hermes-org/auth.json");
    for (const path of Object.keys(settings)) expect(paths, path).toContain(`principals/pr_ana/${path}`);
    const everything = (root: string): string => readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile()).map((entry) => readFileSync(join(entry.parentPath, entry.name), "utf8")).join("\n");
    expect(everything(join(stagedRoot, "data"))).not.toContain("ENGINE_TOKEN");
    commitPendingWorkspaceRestore(target, staged.id);
    expect(applyPendingWorkspaceRestore(target)).toMatchObject({ restored: true });
    for (const [path, content] of Object.entries(settings)) expect(readFileSync(join(target, "principals", "pr_ana", path), "utf8")).toBe(content);
    expect(readJson(join(target, "principals", "pr_ana", "claude", ".claude.json"))).toEqual({ theme: "dark" });
    expect(readFileSync(join(target, "principals", "pr_ana", "claude", ".credentials.json"), "utf8")).toBe("DESTINATION_TOKEN");
    for (const path of Object.keys(secrets).filter((path) => path !== "claude/.credentials.json")) expect(existsSync(join(target, "principals", "pr_ana", path)), path).toBe(false);
    expect(existsSync(join(target, "engine-policies", "hermes-org", "auth.json"))).toBe(false);
    expect(readFileSync(join(target, "engine-policies", "hermes-org", "config.yaml"), "utf8")).toBe("model: x\n");
    for (const path of ["principals/pr_ana/mcp-oauth.enc", "principals/pr_ana/cloud-agent-credentials.enc", "idp-revocations.enc", "comms-tokens"]) expect(existsSync(join(target, path)), path).toBe(false);
    expect(readFileSync(join(target, "marketplace-tokens.enc"), "utf8")).toBe("DESTINATION_MARKETPLACE");
  });

  it("restores an archive from a release that exported engine sign-ins without installing them, and says so", async () => {
    const source = directory();
    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    const probe = await stageWorkspaceBackup(source, exported.path, { password: PASSWORD });
    const base = olderReleaseManifest(readJson(join(source, ".backups", probe.id, "staged", "manifest.json")));
    const file = (path: string, content: string) => ({ path, type: "file", size: Buffer.byteLength(content), mode: 0o600, sha256: createHash("sha256").update(content).digest("hex") });
    const dir = (path: string) => ({ path, type: "directory", size: 0, mode: 0o700 });
    const token = '{"claudeAiOauth":{"accessToken":"OLD_ENGINE_TOKEN"}}';
    const codex = '{"tokens":{"refresh_token":"OLD_ENGINE_TOKEN"}}';
    const config = 'model = "gpt-5"\n';
    const account = JSON.stringify({ theme: "light", oauthAccount: { emailAddress: "OLD_ENGINE_TOKEN" } });
    const home = "principals/pr_ana";
    const entries = [dir("principals"), dir(home), dir(`${home}/claude`), file(`${home}/claude/.credentials.json`, token), file(`${home}/claude/.claude.json`, account),
      dir(`${home}/CODEX`), file(`${home}/CODEX/Auth.json`, codex), file(`${home}/CODEX/config.toml`, config), dir(`${home}/kimi`), dir(`${home}/kimi/credentials`), file(`${home}/kimi/credentials/kimi-code.json`, token)];
    const manifest = {
      ...base, entries,
      summary: { ...base.summary, directories: 6, files: 5, bytes: entries.reduce((total, entry) => total + entry.size, 0) },
    };
    const archive = encryptedPayload(source, Buffer.concat([
      tarEntry("manifest.json", "File", JSON.stringify(manifest)), tarEntry("data", "Directory"), tarEntry("data/principals", "Directory"), tarEntry(`data/${home}`, "Directory"),
      tarEntry(`data/${home}/claude`, "Directory"), tarEntry(`data/${home}/claude/.credentials.json`, "File", token), tarEntry(`data/${home}/claude/.claude.json`, "File", account),
      tarEntry(`data/${home}/CODEX`, "Directory"), tarEntry(`data/${home}/CODEX/Auth.json`, "File", codex), tarEntry(`data/${home}/CODEX/config.toml`, "File", config),
      tarEntry(`data/${home}/kimi`, "Directory"), tarEntry(`data/${home}/kimi/credentials`, "Directory"), tarEntry(`data/${home}/kimi/credentials/kimi-code.json`, "File", token),
      Buffer.alloc(1024),
    ]));
    const target = directory();
    const staged = await stageWorkspaceBackup(target, archive, { password: PASSWORD });
    expect(staged.summary.warnings.join(" ")).toMatch(/3 file\(s\) in this backup hold secrets/);
    expect(staged.summary).toMatchObject({ files: 2, reconnect: { engines: { count: 3, people: 1 } } });
    const stagedData = join(target, ".backups", staged.id, "staged", "data");
    for (const path of [`${home}/claude/.credentials.json`, `${home}/CODEX/Auth.json`, `${home}/kimi/credentials`]) expect(existsSync(join(stagedData, path)), path).toBe(false);
    expect(readFileSync(join(stagedData, home, "claude", ".claude.json"), "utf8")).not.toContain("OLD_ENGINE_TOKEN");
    commitPendingWorkspaceRestore(target, staged.id);
    expect(applyPendingWorkspaceRestore(target)).toMatchObject({ restored: true });
    expect(readFileSync(join(target, home, "CODEX", "config.toml"), "utf8")).toBe(config);
    expect(readJson(join(target, home, "claude", ".claude.json"))).toEqual({ theme: "light" });
    for (const path of [`${home}/claude/.credentials.json`, `${home}/CODEX/Auth.json`, `${home}/kimi/credentials`]) expect(existsSync(join(target, path)), path).toBe(false);
  });

  it("holds no secret anywhere: every byte of the archive, its staging and the restored folder is free of them (Owner 2026-10-18 « Exclure tout »)", async () => {
    const source = directory();
    fixture(source).close();
    let n = 0;
    const fake = () => `FAKE_SECRET_DO_NOT_USE_${++n}_END`;
    const put = (path: string, content: string) => { mkdirSync(join(source, path, ".."), { recursive: true }); writeFileSync(join(source, path), content); };
    // the engines' sign-ins, a person's and the organization's
    for (const path of ["principals/pr_ana/claude/.credentials.json", "principals/pr_ana/codex/auth.json", "principals/pr_ana/grok/.grok/auth.json",
      "principals/pr_ana/grok/.grok/mcp_credentials.json", "principals/pr_ana/kimi/credentials/kimi-code.json", "principals/pr_ana/geminiAgent-key/.gemini/oauth_creds.json",
      "principals/pr_ana/geminiAgent-key/.gemini/.env", "principals/pr_ana/claude/.pulsabot-login.json", "org/grokAgent-key/.grok/auth.json", "engine-policies/hermes-org/auth.json",
      "engine-policies/hermes-org/.env", "org/droid/.factory/auth.encrypted", "org/cline/.cline/data/secrets.json"]) put(path, `{"token":"${fake()}"}`);
    // the engines' settings, with keys, tokens, env and headers in them
    put("principals/pr_ana/claude/.claude.json", JSON.stringify({ theme: "dark", oauthAccount: { emailAddress: fake() }, primaryApiKey: fake(), customApiKeyResponses: { approved: [fake()] },
      mcpServers: { docs: { command: "docs", env: { DOCS_TOKEN: fake() }, headers: { Authorization: fake() } } } }));
    put("principals/pr_ana/claude/settings.json", JSON.stringify({ model: "opus", env: { ANY_NAME: fake() } }));
    put("principals/pr_ana/codex/config.toml", ['model = "gpt-5"', "[mcp_servers.docs]", 'command = "docs"', `bearer_token = "${fake()}"`, `http_headers = { "X-Key" = "${fake()}" }`, "[mcp_servers.docs.env]", `ANY = "${fake()}"`, ""].join("\n"));
    put("principals/pr_ana/grok/.grok/config.toml", ['[model."local"]', 'base_url = "http://127.0.0.1:1234/v1"', `api_key = "${fake()}"`, ""].join("\n"));
    put("engine-policies/hermes-org/config.yaml", ["providers:", "  local:", "    base_url: http://127.0.0.1:1234/v1", `    api_key: ${fake()}`, ""].join("\n"));
    put("principals/pr_ana/piAgent-key/models.json", JSON.stringify({ providers: { local: { baseUrl: "http://127.0.0.1:1234/v1", apiKey: fake(), models: [{ id: "m", maxTokens: 1 }] } } }));
    put("org/opencode/.config/opencode/opencode.json", JSON.stringify({ provider: { local: { options: { baseURL: "http://127.0.0.1:1234/v1", apiKey: fake() } } } }));
    put("org/droid/.factory/settings.json", JSON.stringify({ customModels: [{ id: "m", baseUrl: "http://127.0.0.1:1234/v1", apiKey: fake() }] }));
    put("org/cline/.cline/data/cline_mcp_settings.json", JSON.stringify({ mcpServers: { a: { url: "https://mcp.example/a", headers: { "X-Api-Key": fake() } } } }));
    // a person's sealed stores, and the workspace's keys and stores
    for (const name of ["connections.enc", "credential-vault.enc", "engine-api-keys.enc", "mcp-oauth.enc", "cloud-agent-credentials.enc"]) put(`principals/pr_ana/${name}`, fake());
    for (const name of ["marketplace-tokens.enc", "idp-revocations.enc", "agent-api.key", "media-proxy.key", "published-pages.key", "template-links.key", "org-github-tokens.enc",
      "engine-api-keys.enc", "mcp-oauth.enc", "mcp-oauth.key", "trigger-poller-credentials.enc", "idp-grants.enc", "idp-grants.key", "browser-engine-key", "workspace-credentials.json",
      "tunnel-account.json", "comms-tokens/a.token", "hook-tokens/b.token", "providers/chatgpt-plan/x/credentials.json", "push-devices/pr_ana.json", "linked/perspicax-link.json",
      "confined-writes.json"]) put(name, fake());
    json(join(source, "published-pages.json"), { version: 2, pages: [{ id: "p1" }, { id: "p2" }] });
    json(join(source, "template-links.json"), { version: 1, links: [{ id: "t1" }] });
    // settings that hold secrets beside the portable ones
    json(join(source, "config.json"), { language: "fr", profile: { name: "Ana" }, features: { browser: true }, xai: { key: fake() }, mail: { password: fake() },
      mcpServers: { docs: { command: "docs", env: { DOCS_TOKEN: fake() } } }, instances: { claude: { driver: "claudeAgent", environment: { ANTHROPIC_TOKEN: fake() } } } });
    json(join(source, "webhooks.json"), { version: 1, webhooks: [{ id: "hook", endpointId: "endpoint", enabled: true, secretHash: fake(), pendingToken: fake(), signingSecret: fake() }] });
    // a *_FILE secret the server reads from inside its data folder
    process.env.SAGAX_TEST_LINK_FILE = join(source, "linked", "perspicax-link.json");
    let exported;
    try { exported = await createWorkspaceBackup(source, { password: PASSWORD }); } finally { delete process.env.SAGAX_TEST_LINK_FILE; }
    const MARKER = "FAKE_SECRET_DO_NOT_USE";
    // the archive: ciphertext, then every byte of its plaintext
    const archive = readFileSync(exported.path);
    expect(archive.includes(MARKER)).toBe(false);
    const plaintext = decryptExportedPayload(archive);
    expect(plaintext.length).toBeGreaterThan(0);
    for (let i = 1; i <= n; i++) expect(plaintext.includes(`${MARKER}_${i}_END`), `${MARKER}_${i}_END`).toBe(false);
    expect(plaintext.includes(MARKER)).toBe(false);
    // settings travel without their secrets
    expect(plaintext.includes("http://127.0.0.1:1234/v1")).toBe(true);
    expect(exported.summary.reconnect).toEqual({
      engines: { count: 9, people: 1 }, providerKeys: { count: 6, people: 1 }, connections: { count: 1, people: 1 }, credentialVault: { count: 1, people: 1 },
      mcp: { count: 3, people: 1 }, github: { count: 2 }, cloudAgents: { count: 1, people: 1 }, triggers: { count: 2 }, phones: { count: 1 }, sharedLinks: { count: 3 },
      engineSettings: { count: 8, people: 1 },
    });
    // staging and restoring leave none on disk either; the destination keeps its own
    const target = directory();
    mkdirSync(join(target, "principals", "pr_ana", "codex"), { recursive: true });
    writeFileSync(join(target, "principals", "pr_ana", "codex", "auth.json"), "DESTINATION_OWN_SIGN_IN");
    writeFileSync(join(target, "principals", "pr_ana", "connections.enc"), "DESTINATION_OWN_CONNECTIONS");
    writeFileSync(join(target, "agent-api.key"), "DESTINATION_OWN_KEY");
    mkdirSync(join(target, "push-devices"));
    writeFileSync(join(target, "push-devices", "pr_ana.json"), "DESTINATION_OWN_PHONE");
    const staged = await stageWorkspaceBackup(target, exported.path, { password: PASSWORD });
    expect(staged.summary.reconnect).toEqual(exported.summary.reconnect);
    // this server's own *_FILE secret in a folder the archive also brings
    mkdirSync(join(target, "linked"));
    writeFileSync(join(target, "linked", "perspicax-link.json"), "DESTINATION_OWN_LINK");
    process.env.SAGAX_TEST_LINK_FILE = join(target, "linked", "perspicax-link.json");
    try {
      commitPendingWorkspaceRestore(target, staged.id);
      expect(applyPendingWorkspaceRestore(target)).toMatchObject({ restored: true, summary: { reconnect: exported.summary.reconnect } });
    } finally { delete process.env.SAGAX_TEST_LINK_FILE; }
    expect(readFileSync(join(target, "linked", "perspicax-link.json"), "utf8")).toBe("DESTINATION_OWN_LINK");
    const scan = (root: string): string[] => readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
      .filter((entry) => readFileSync(join(entry.parentPath, entry.name)).includes(MARKER)).map((entry) => join(entry.parentPath, entry.name));
    expect(scan(target)).toEqual([]);
    expect(readFileSync(join(target, "principals", "pr_ana", "codex", "auth.json"), "utf8")).toBe("DESTINATION_OWN_SIGN_IN");
    expect(readFileSync(join(target, "principals", "pr_ana", "connections.enc"), "utf8")).toBe("DESTINATION_OWN_CONNECTIONS");
    expect(readFileSync(join(target, "agent-api.key"), "utf8")).toBe("DESTINATION_OWN_KEY");
    expect(readFileSync(join(target, "push-devices", "pr_ana.json"), "utf8")).toBe("DESTINATION_OWN_PHONE");
    expect(readJson(join(target, "principals", "pr_ana", "codex", "..", "piAgent-key", "models.json"))).toEqual({ providers: { local: { baseUrl: "http://127.0.0.1:1234/v1", models: [{ id: "m", maxTokens: 1 }] } } });
    expect(readJson(join(target, "principals", "pr_ana", "claude", ".claude.json"))).toEqual({ theme: "dark", mcpServers: { docs: { command: "docs", env: {}, headers: {} } } });
    expect(readLastWorkspaceRestore(target)?.summary?.reconnect).toEqual(exported.summary.reconnect);
  });

  it("holds none of the secrets the security review found, whatever their form: deep or suffixed stores, dotted and inline TOML, flow and multi-line YAML, names with a secret word in them, tools' sign-in files", async () => {
    const source = directory();
    fixture(source).close();
    let n = 0;
    // obvious fakes, each also shaped like a real key so that the value check sees them
    const fake = (shape = "sk-") => `${shape}FAKESECRETDONOTUSE${String(++n).padStart(3, "0")}xxxxxxxxxxxxxxxxxxxx`;
    const put = (path: string, content: string) => { mkdirSync(join(source, path, ".."), { recursive: true }); writeFileSync(join(source, path), content); };
    // 1. sealed stores and keys at any depth, and with a copy, lock or temp suffix
    for (const path of ["bots/bot/vault.enc", "principals/pr_ana/sub/deep.enc", "principals/pr_ana/connections.enc.bak", "agent-api.key.lock", "mcp-oauth.enc.tmp",
      "data-scopes/bot/s/store.key~", "browser-state/x.json.enc.previous", "principals/pr_ana/codex/auth.json.bak", "principals/pr_ana/claude/.credentials.json.lock",
      "org/codex/.codex/auth.json.1.tmp", "principals/pr_ana/codex/.ssh/id_ed25519", "principals/pr_ana/codex/server.pem"]) put(path, fake());
    // 2. TOML: dotted keys, inline tables, env tables in every form, multi-line values
    put("principals/pr_ana/codex/config.toml", [
      'model = "gpt-5"', "model_max_output_tokens = 4000", 'api_key_env = "OPENAI_API_KEY"',
      `providers.local.api_key = "${fake()}"`,
      `local = { base_url = "http://127.0.0.1:1234/v1", api_key = "${fake()}", nested = { token = "${fake()}", keep = 1 } }`,
      `mcp_servers.a.env = { ANY = "${fake()}" }`, `mcp_servers.b.env.ANY = "${fake()}"`, `"mcp_servers"."c".'env' = { X = '${fake()}' }`,
      "[mcp_servers.docs]", 'command = "docs"', "args = [", '  "--token",', `  "${fake("ghp_")}",`, '  "--verbose",', "]",
      `openai_api_key = """`, fake(), '"""', `github_token = '''${fake("ghp_")}'''`,
      `servers = [{ name = "x", headers = { Authorization = "Bearer ${fake("")}" } }]`,
      "[mcp_servers.docs.env.nested]", `ANY = "${fake()}"`, "[ui]", 'theme = "dark"', "",
    ].join("\n"));
    // 3. YAML: flow mappings, quoted keys, block and folded values, header and env sequences, args
    put("engine-policies/hermes-org/config.yaml", [
      "model:", "  default: x", "  max_tokens: 1000", "providers:", `  local: { base_url: "http://127.0.0.1:1234/v1", api_key: ${fake()} }`,
      "  other:", "    api_key: |", `      ${fake()}`, "    secret_key: >", `      ${fake()}`, `  "github_token": "${fake("ghp_")}"`,
      "mcp_servers:", "  docs:", "    command: docs", `    args: [--key, ${fake()}]`, "    headers:", `      - "Authorization: Bearer ${fake("")}"`,
      "    env:", `      TOKEN: ${fake()}`, `url: https://user:${fake("")}@example.com/x`, "",
    ].join("\n"));
    // 4. field names with a secret word in them, in JSON settings
    put("principals/pr_ana/claude/settings.json", JSON.stringify({ model: "opus", maxTokens: 8, apiKeyHelper: "/usr/local/bin/key-helper",
      openai_api_key: fake(), github_token: fake(), apiToken: fake(), GITHUB_PAT: fake(), credentials: { user: fake() }, db_password: fake(), XAI_API_KEY: fake(),
      mcpServers: { a: { command: "a", args: ["--api-key", fake()] } } }));
    put("principals/pr_ana/grok/.grok/mcp.json", JSON.stringify({ servers: [{ url: "https://mcp.example", clientSecret: fake(), sessionKey: fake() }] }));
    // 5. the tools' own sign-in files, in an engine home and in a work folder
    for (const name of [".netrc", ".git-credentials", ".pypirc", "_netrc", ".pgpass"]) {
      put(`principals/pr_ana/codex/${name}`, fake());
      put(`task-workspaces/bot/thread/${name}`, fake());
    }
    // npm and Yarn settings stay, without their tokens
    put("task-workspaces/bot/thread/.npmrc", `registry=https://registry.example/\n//registry.example/:_authToken=${fake("")}\n_auth=${fake("")}\n`);
    put("principals/pr_ana/codex/.yarnrc.yml", `npmRegistryServer: "https://registry.example"\nnpmAuthToken: ${fake("")}\n`);
    // names that end with key, more key shapes, the value after a secret flag
    put("principals/pr_ana/claude/.mcp.json", JSON.stringify({ key: fake(""), OPENAI_KEY: fake(""), groqKey: fake(""), sort_key: "name",
      mcpServers: { b: { command: "b", args: ["--token", fake(""), `--api-key=${fake("")}`, "--port", "8080"] } }, other: [fake("gsk_"), fake("hf_")] }));
    put("principals/pr_ana/grok/.grok/config.toml", ['[mcp_servers.x]', `args = ["--token", "${fake("")}", "--port", "8080"]`, `key = "${fake("")}"`, ""].join("\n"));
    put("task-workspaces/bot/thread/.ssh/id_rsa", fake());
    put("task-workspaces/bot/thread/.ssh/id_rsa.pub", "ssh-ed25519 PUBLIC_KEY_KEPT");
    put("attachments/talk.key", "KEYNOTE_DOCUMENT_KEPT");
    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    const MARKER = "FAKESECRETDONOTUSE";
    const archive = readFileSync(exported.path);
    expect(archive.includes(MARKER)).toBe(false);
    const plaintext = decryptExportedPayload(archive).toString("latin1");
    const left = Array.from({ length: n }, (_, i) => `${MARKER}${String(i + 1).padStart(3, "0")}`).filter((marker) => plaintext.includes(marker));
    expect(left).toEqual([]);
    // what is not a secret travels
    for (const kept of ["model_max_output_tokens = 4000", 'api_key_env = "OPENAI_API_KEY"', "http://127.0.0.1:1234/v1", '"--verbose"', 'theme = "dark"', "max_tokens: 1000",
      "command: docs", "/usr/local/bin/key-helper", "PUBLIC_KEY_KEPT", "KEYNOTE_DOCUMENT_KEPT", "keep = 1", "registry=https://registry.example/",
      "npmRegistryServer", '"--port", "8080"', '"sort_key": "name"']) expect(plaintext, kept).toContain(kept);
    expect(exported.summary.reconnect?.files?.count).toBeGreaterThanOrEqual(7);
    // restoring brings none back and leaves the destination's own deep store in place
    const target = directory();
    mkdirSync(join(target, "principals", "pr_ana", "sub"), { recursive: true });
    writeFileSync(join(target, "principals", "pr_ana", "sub", "deep.enc"), "DESTINATION_OWN_VAULT");
    const staged = await stageWorkspaceBackup(target, exported.path, { password: PASSWORD });
    commitPendingWorkspaceRestore(target, staged.id);
    expect(applyPendingWorkspaceRestore(target)).toMatchObject({ restored: true });
    const scan = (root: string): string[] => readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
      .filter((entry) => readFileSync(join(entry.parentPath, entry.name)).includes(MARKER)).map((entry) => join(entry.parentPath, entry.name));
    expect(scan(target)).toEqual([]);
    expect(readFileSync(join(target, "principals", "pr_ana", "sub", "deep.enc"), "utf8")).toBe("DESTINATION_OWN_VAULT");
    expect(readFileSync(join(target, "attachments", "talk.key"), "utf8")).toBe("KEYNOTE_DOCUMENT_KEPT");
  });

  it("never hands this machine's secrets of a principal id to another person the archive puts behind that id", async () => {
    const principalsFile = (sub: string) => ({ version: 1, principals: [{ id: "pr_ana", kind: "human", subject: { iss: "https://idp.example", sub }, createdAt: 1 }] });
    const source = directory();
    fixture(source).close();
    json(join(source, "principals.json"), principalsFile("someone-else"));
    mkdirSync(join(source, "principals", "pr_ana"), { recursive: true });
    writeFileSync(join(source, "principals", "pr_ana", "notes.md"), "archive person");
    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    const restore = async (sub: string) => {
      const target = directory();
      json(join(target, "principals.json"), principalsFile(sub));
      mkdirSync(join(target, "principals", "pr_ana", "codex"), { recursive: true });
      writeFileSync(join(target, "principals", "pr_ana", "connections.enc"), "DESTINATION_OWN_CONNECTIONS");
      writeFileSync(join(target, "principals", "pr_ana", "codex", "auth.json"), "DESTINATION_OWN_SIGN_IN");
      const staged = await stageWorkspaceBackup(target, exported.path, { password: PASSWORD });
      commitPendingWorkspaceRestore(target, staged.id);
      expect(applyPendingWorkspaceRestore(target)).toMatchObject({ restored: true });
      return target;
    };
    const other = await restore("ana");
    expect(existsSync(join(other, "principals", "pr_ana", "connections.enc"))).toBe(false);
    expect(existsSync(join(other, "principals", "pr_ana", "codex", "auth.json"))).toBe(false);
    const same = await restore("someone-else");
    expect(readFileSync(join(same, "principals", "pr_ana", "connections.enc"), "utf8")).toBe("DESTINATION_OWN_CONNECTIONS");
    expect(readFileSync(join(same, "principals", "pr_ana", "codex", "auth.json"), "utf8")).toBe("DESTINATION_OWN_SIGN_IN");
  });

  it("restores an archive from a release that exported secrets without them, says so, and lists what to reconnect", async () => {
    const source = directory();
    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    const probe = await stageWorkspaceBackup(source, exported.path, { password: PASSWORD });
    const base = olderReleaseManifest(readJson(join(source, ".backups", probe.id, "staged", "manifest.json")));
    const file = (path: string, content: string) => ({ path, type: "file", size: Buffer.byteLength(content), mode: 0o600, sha256: createHash("sha256").update(content).digest("hex") });
    const dir = (path: string) => ({ path, type: "directory", size: 0, mode: 0o700 });
    const secret = (i: number) => `FAKE_SECRET_DO_NOT_USE_OLD_${i}`;
    const toml = `model = "gpt-5"\napi_key = "${secret(7)}"\n`;
    const files: Array<[string, string]> = [
      ["principals/pr_ana/connections.enc", secret(1)], ["principals/pr_ana/credential-vault.enc", secret(2)], ["agent-api.key", secret(3)],
      ["media-proxy.key", secret(4)], ["push-devices/pr_ana.json", secret(5)], ["published-pages.key", secret(6)], ["principals/pr_ana/codex/config.toml", toml],
    ];
    const dirs = ["principals", "principals/pr_ana", "principals/pr_ana/codex", "push-devices"];
    const entries = [...dirs.map(dir), ...files.map(([path, content]) => file(path, content))];
    const manifest = {
      ...base, entries,
      summary: { ...base.summary, directories: dirs.length, files: files.length, bytes: files.reduce((total, [, content]) => total + Buffer.byteLength(content), 0) },
    };
    const archive = encryptedPayload(source, Buffer.concat([
      tarEntry("manifest.json", "File", JSON.stringify(manifest)), tarEntry("data", "Directory"),
      ...dirs.map((path) => tarEntry(`data/${path}`, "Directory")), ...files.map(([path, content]) => tarEntry(`data/${path}`, "File", content)),
      Buffer.alloc(1024),
    ]));
    const target = directory();
    writeFileSync(join(target, "media-proxy.key"), "DESTINATION_OWN_KEY");
    const staged = await stageWorkspaceBackup(target, archive, { password: PASSWORD });
    expect(staged.summary.warnings.join(" ")).toMatch(/6 file\(s\) in this backup hold secrets.*reconnect/);
    expect(staged.summary.warnings.join(" ")).toMatch(/1 engine settings file\(s\)/);
    expect(staged.summary).toMatchObject({ files: 1, reconnect: { connections: { count: 1, people: 1 }, credentialVault: { count: 1, people: 1 }, phones: { count: 1 }, engineSettings: { count: 1, people: 1 } } });
    const scan = (root: string): string[] => readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
      .filter((entry) => readFileSync(join(entry.parentPath, entry.name)).includes("FAKE_SECRET_DO_NOT_USE")).map((entry) => join(entry.parentPath, entry.name));
    expect(scan(join(target, ".backups"))).toEqual([]);
    commitPendingWorkspaceRestore(target, staged.id);
    expect(applyPendingWorkspaceRestore(target)).toMatchObject({ restored: true });
    expect(scan(target)).toEqual([]);
    expect(readFileSync(join(target, "principals", "pr_ana", "codex", "config.toml"), "utf8")).toBe('model = "gpt-5"\n');
    expect(readFileSync(join(target, "media-proxy.key"), "utf8")).toBe("DESTINATION_OWN_KEY");
    for (const path of ["principals/pr_ana/connections.enc", "agent-api.key", "push-devices"]) expect(existsSync(join(target, path)), path).toBe(false);
  });

  it("still restores an archive from a release that exported hook tokens, without installing them", async () => {
    const source = directory();
    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    const probe = await stageWorkspaceBackup(source, exported.path, { password: PASSWORD });
    const base = olderReleaseManifest(readJson(join(source, ".backups", probe.id, "staged", "manifest.json")));
    const token = "STALE_TURN_BEARER";
    const note = "kept";
    const file = (path: string, content: string) => ({ path, type: "file", size: Buffer.byteLength(content), mode: 0o600, sha256: createHash("sha256").update(content).digest("hex") });
    const manifest = {
      ...base,
      entries: [{ path: "hook-tokens", type: "directory", size: 0, mode: 0o700 }, file("hook-tokens/old.token", token), file("note.txt", note)],
      summary: { ...base.summary, directories: 1, files: 2, bytes: Buffer.byteLength(token) + Buffer.byteLength(note) },
    };
    const archive = encryptedPayload(source, Buffer.concat([
      tarEntry("manifest.json", "File", JSON.stringify(manifest)), tarEntry("data", "Directory"), tarEntry("data/hook-tokens", "Directory"),
      tarEntry("data/hook-tokens/old.token", "File", token), tarEntry("data/note.txt", "File", note), Buffer.alloc(1024),
    ]));
    const target = directory();
    const staged = await stageWorkspaceBackup(target, archive, { password: PASSWORD });
    commitPendingWorkspaceRestore(target, staged.id);
    expect(applyPendingWorkspaceRestore(target)).toMatchObject({ restored: true });
    expect(readFileSync(join(target, "note.txt"), "utf8")).toBe(note);
    expect(existsSync(join(target, "hook-tokens"))).toBe(false);
  });

  it("corrects early essentials previews and explains newer formats before checking unknown fields", async () => {
    const source = directory();
    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    const staged = await stageWorkspaceBackup(source, exported.path, { password: PASSWORD });
    const base = olderReleaseManifest(readJson(join(source, ".backups", staged.id, "staged", "manifest.json")));
    const preview = (extra: object) => stageWorkspaceBackup(directory(), encryptedPayload(source, Buffer.concat([
      tarEntry("manifest.json", "File", JSON.stringify({ ...base, scope: "essentials", ...extra })),
      tarEntry("data", "Directory"), Buffer.alloc(1024),
    ])), { password: PASSWORD, currentAppVersion: "1.0.0" });
    await expect(preview({ future: true, summary: { ...base.summary, appVersion: "2.0.0" } })).rejects.toThrow(/Update the app/);
    const { summary } = await preview({});
    expect(summary.scope).toBe("essentials");
    expect(summary.warnings.join(" ")).toContain("Essentials only");
    expect(summary.exclusions.join(" ")).not.toContain("durable files inside");
  });

  it("rejects authenticated credential metadata, saved auth paths, and connection-bearing config", async () => {
    const source = directory();
    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    const staged = await stageWorkspaceBackup(source, exported.path, { password: PASSWORD });
    const base = olderReleaseManifest(readJson(join(source, ".backups", staged.id, "staged", "manifest.json")));
    for (const variant of [
      { credentials: { xaiApiKey: "secret" } },
      { summary: { ...base.summary, includesCredentials: false } },
    ]) {
      const path = encryptedPayload(source, Buffer.concat([tarEntry("manifest.json", "File", JSON.stringify({ ...base, ...variant })), tarEntry("data", "Directory"), Buffer.alloc(1024)]));
      await expect(stageWorkspaceBackup(directory(), path, { password: PASSWORD })).rejects.toThrow(/metadata/);
    }
    for (const [name, content] of [
      ["team-computers.json", '{"computers":[{"id":"foreign-computer","section":"Design"}]}'],
      ["workspace-credentials.json", '{"xaiApiKey":"secret"}'],
      ["external-runtimes.json", '{"bot-id":"external-runtime-secret"}'],
      ["External-Runtimes.json", "external-runtime-secret"],
      ["Sessions.json", "secret"],
      ["Providers", "secret"],
      ["Caddy", "secret"],
      ["Browser-Engine-Key", "secret"],
      ["vm-home/.Browser-Profiles", "secret"],
      ["vm-homes/bot/.BROWSER-PROFILES", "secret"],
      ["Config.json", '{"xai":{"key":"secret"}}'],
      ["Webhooks.json", '{"webhooks":[{"secretHash":"secret"}]}'],
      ["browser-engine-key", "secret"],
      ["config.json", '{"xai":{"key":"secret","url":"https://source.example"}}'],
      ["config.json", '{"futureAuth":{"field":"secret"}}'],
      ["webhooks.json", '{"webhooks":[{"secretHash":"secret"}]}'],
      ["webhooks.json", '{"webhooks":[{"signingSecret":"secret"}]}'],
      ["webhooks.json", '{"webhooks":[{"pendingToken":"secret"}]}'],
    ]) {
      const entry = { path: name, type: "file", size: Buffer.byteLength(content), mode: 0o600, sha256: createHash("sha256").update(content).digest("hex") };
      const parents = name.split("/").slice(0, -1).map((_part, index) => name.split("/").slice(0, index + 1).join("/"));
      const manifest = { ...base, entries: [...parents.map((path) => ({ path, type: "directory", size: 0, mode: 0o700 })), entry], summary: { ...base.summary, directories: parents.length, files: 1, bytes: entry.size } };
      const path = encryptedPayload(source, Buffer.concat([tarEntry("manifest.json", "File", JSON.stringify(manifest)), tarEntry("data", "Directory"), ...parents.map((parent) => tarEntry(`data/${parent}`, "Directory")), tarEntry(`data/${name}`, "File", content), Buffer.alloc(1024)]));
      await expect(stageWorkspaceBackup(directory(), path, { password: PASSWORD })).rejects.toThrow(/Unsafe|connection settings|webhook credentials/);
    }
   }, 120_000); // 20 restores, each one real scrypt by design

  it("retains differently cased destination auth roots and refuses them in recovery journals", async () => {
    const source = directory();
    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    const target = directory();
    mkdirSync(join(target, "Providers"));
    writeFileSync(join(target, "Providers", "auth.json"), "destination-login");
    writeFileSync(join(target, "Sessions.json"), "destination-session");
    const staged = await stageWorkspaceBackup(target, exported.path, { password: PASSWORD });
    commitPendingWorkspaceRestore(target, staged.id);
    applyPendingWorkspaceRestore(target);
    expect(readFileSync(join(target, "Providers", "auth.json"), "utf8")).toBe("destination-login");
    expect(readFileSync(join(target, "Sessions.json"), "utf8")).toBe("destination-session");
    json(join(target, ".backups", "restore-journal.json"), { id: staged.id, phase: "applying", existing: [], incoming: ["Sessions.json"] });
    expect(() => applyPendingWorkspaceRestore(target)).toThrow(/recovery paths/);
    expect(readFileSync(join(target, "Sessions.json"), "utf8")).toBe("destination-session");
  });

  it("fails explicitly on noncanonical source auth paths rather than silently skipping them", async () => {
    const source = directory();
    mkdirSync(join(source, "vm-home", ".Browser-Profiles"), { recursive: true });
    writeFileSync(join(source, "vm-home", ".Browser-Profiles", "Cookies"), "source-login");
    await expect(createWorkspaceBackup(source, { password: PASSWORD })).rejects.toThrow(/protected authentication/);
    expect(readFileSync(join(source, "vm-home", ".Browser-Profiles", "Cookies"), "utf8")).toBe("source-login");
  });

  it("refuses registered custom auth homes inside ordinary workspace files before export or restore", async () => {
    const source = directory();
    const config = (field: string) => ({ instances: { custom: { driver: "claudeAgent", ...(field === "configDir" ? { config: { configDir: join(source, "custom-login") } } : { environment: { [field]: join(source, "custom-login") } }) } } });
    mkdirSync(join(source, "custom-login"));
    writeFileSync(join(source, "custom-login", "auth.json"), "registered-source-secret");
    for (const field of ["configDir", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "HOME", "XDG_DATA_HOME"]) {
      json(join(source, "config.json"), config(field));
      await expect(createWorkspaceBackup(source, { password: PASSWORD })).rejects.toThrow(/Provider authentication storage/);
      expect(existsSync(join(source, ".backups"))).toBe(false);
    }
    rmSync(join(source, "custom-login"), { recursive: true });
    json(join(source, "config.json"), { instances: { custom: { driver: "claudeAgent", config: { configDir: join(source, "providers", "custom") } } } });
    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    const target = directory();
    json(join(target, "config.json"), { instances: { custom: { driver: "claudeAgent", config: { configDir: join(target, "custom-login") } } } });
    mkdirSync(join(target, "custom-login"));
    writeFileSync(join(target, "custom-login", "auth.json"), "registered-destination-secret");
    const staged = await stageWorkspaceBackup(target, exported.path, { password: PASSWORD });
    expect(() => commitPendingWorkspaceRestore(target, staged.id)).toThrow(/Provider authentication storage/);
    expect(readPendingWorkspaceRestoreMetadata(target)).toBeNull();
    expect(readFileSync(join(target, "custom-login", "auth.json"), "utf8")).toBe("registered-destination-secret");
  });

  it.each([
    ["traversal", () => tarEntry("../escape")],
    ["absolute", () => tarEntry("/escape")],
    ["backslash", () => tarEntry("data\\escape")],
    ["symbolic link", () => tarEntry("data/link", "SymbolicLink")],
    ["hard link", () => tarEntry("data/link", "Link")],
    ["special entry", () => tarEntry("data/pipe", "FIFO")],
    ["duplicate", () => Buffer.concat([tarEntry("data/file"), tarEntry("data/file")])],
    ["case collision", () => Buffer.concat([tarEntry("data/FILE"), tarEntry("data/file")])],
    ["gzip payload", () => gzipSync(Buffer.alloc(1024))],
  ] as const)("rejects authenticated hostile archives: %s", async (_name, payload) => {
    const root = directory();
    const path = encryptedPayload(root, Buffer.concat([payload(), Buffer.alloc(1024)]));
    await expect(stageWorkspaceBackup(root, path, { password: PASSWORD })).rejects.toThrow(/unsafe|unsupported entries|Compressed payloads/);
    expect(readdirSync(join(root, ".backups"))).toEqual([]);
  });

  it("refuses external and arbitrary internal symlinks while reporting omitted managed discovery links", async () => {
    const root = directory();
    const outside = directory();
    writeFileSync(join(outside, "secret"), "must never be read");
    symlinkSync(join(outside, "secret"), join(root, "external"));
    await expect(createWorkspaceBackup(root, { password: PASSWORD })).rejects.toThrow(/outside the workspace/);
    rmSync(join(root, "external"));
    writeFileSync(join(root, "regular"), "data");
    symlinkSync(join(root, "regular"), join(root, "internal"));
    await expect(createWorkspaceBackup(root, { password: PASSWORD })).rejects.toThrow(/user-created symbolic link/);
    rmSync(join(root, "internal"));
    const skill = join(root, "workspaces", "bot", "skills", "example");
    mkdirSync(skill, { recursive: true });
    writeFileSync(join(skill, "SKILL.md"), "# Example");
    const native = join(root, "workspaces", "bot", ".claude", "skills");
    mkdirSync(native, { recursive: true });
    symlinkSync(skill, join(native, "example"), process.platform === "win32" ? "junction" : "dir");
    const exported = await createWorkspaceBackup(root, { password: PASSWORD });
    expect(exported.summary.warnings.some((warning) => warning.includes("1 managed skill"))).toBe(true);
  });

  it("saves links inside one workspace as copies of what they point to, and refuses loops and links to other workspaces", async () => {
    const root = directory();
    const project = join(root, "workspaces", "ws", "project");
    mkdirSync(join(project, ".agents", "skills", "review"), { recursive: true });
    mkdirSync(join(project, ".claude"), { recursive: true });
    writeFileSync(join(project, ".agents", "skills", "review", "SKILL.md"), "# Review");
    writeFileSync(join(project, "AGENTS.md"), "Be brief.");
    symlinkSync(join("..", ".agents", "skills"), join(project, ".claude", "skills"), process.platform === "win32" ? "junction" : "dir");
    symlinkSync("AGENTS.md", join(project, "CLAUDE.md"));
    const exported = await createWorkspaceBackup(root, { password: PASSWORD });
    expect(exported.summary.warnings.some((warning) => warning.startsWith("2 symbolic link(s) inside a workspace were saved as copies"))).toBe(true);
    const target = directory();
    const staged = await stageWorkspaceBackup(target, exported.path, { password: PASSWORD });
    const data = join(target, ".backups", staged.id, "staged", "data", "workspaces", "ws", "project");
    expect(readFileSync(join(data, ".claude", "skills", "review", "SKILL.md"), "utf8")).toBe("# Review");
    expect(readFileSync(join(data, "CLAUDE.md"), "utf8")).toBe("Be brief.");

    symlinkSync(".", join(project, "loop"), process.platform === "win32" ? "junction" : "dir");
    await expect(createWorkspaceBackup(root, { password: PASSWORD })).rejects.toThrow(/folder that contains it: workspaces\/ws\/project\/loop/);
    rmSync(join(project, "loop"));
    mkdirSync(join(root, "workspaces", "other"), { recursive: true });
    writeFileSync(join(root, "workspaces", "other", "notes.md"), "theirs");
    symlinkSync(join(root, "workspaces", "other", "notes.md"), join(project, "borrowed.md"));
    await expect(createWorkspaceBackup(root, { password: PASSWORD })).rejects.toThrow(/user-created symbolic link/);
    rmSync(join(project, "borrowed.md"));

    // A link leaving the workspace tree entirely is never followed.
    const outside = directory();
    writeFileSync(join(outside, "secret.txt"), "outside");
    symlinkSync(join(outside, "secret.txt"), join(project, "escape.txt"));
    await expect(createWorkspaceBackup(root, { password: PASSWORD })).rejects.toThrow(/outside the workspace/);
  });

  // A client's export failed on task-workspaces/<bot>/<thread>/node_modules, a
  // link an agent made to another checkout's install.
  it("leaves out node_modules and links in conversation work folders, and says so", async () => {
    const root = directory();
    const outside = directory();
    writeFileSync(join(outside, "secret"), "must never be read");
    const work = join(root, "task-workspaces", "bot", "thread");
    mkdirSync(work, { recursive: true });
    writeFileSync(join(work, "app.js"), "console.log(1)");
    symlinkSync(outside, join(work, "node_modules"), process.platform === "win32" ? "junction" : "dir");
    symlinkSync(join(outside, "secret"), join(work, "linked-secret"));
    const installed = join(root, "workspaces", "bot", "project", "node_modules", "left-pad");
    mkdirSync(installed, { recursive: true });
    writeFileSync(join(installed, "index.js"), "module.exports = 1");
    const exported = await createWorkspaceBackup(root, { password: PASSWORD });
    expect(exported.summary.warnings.some((warning) => warning.startsWith("2 installed dependency folder(s) (node_modules)"))).toBe(true);
    expect(exported.summary.warnings.some((warning) => warning.startsWith("1 symbolic link(s) in conversation work folders"))).toBe(true);
    const target = directory();
    const staged = await stageWorkspaceBackup(target, exported.path, { password: PASSWORD });
    const data = join(target, ".backups", staged.id, "staged", "data");
    expect(readFileSync(join(data, "task-workspaces", "bot", "thread", "app.js"), "utf8")).toBe("console.log(1)");
    expect(existsSync(join(data, "task-workspaces", "bot", "thread", "node_modules"))).toBe(false);
    expect(existsSync(join(data, "task-workspaces", "bot", "thread", "linked-secret"))).toBe(false);
    expect(existsSync(join(data, "workspaces", "bot", "project", "node_modules"))).toBe(false);
    // Outside a work folder, a link out of the workspace still stops the export.
    symlinkSync(join(outside, "secret"), join(root, "workspaces", "bot", "external"));
    await expect(createWorkspaceBackup(root, { password: PASSWORD })).rejects.toThrow(/outside the workspace/);
  });

  // upstream #3828: a restore interrupted while it was being prepared left an
  // empty safety folder that made every later start fail.
  it.each([
    "safety directory", "data directory", "partial manifest", "manifest",
    "partial previous receipt", "previous receipt", "partial journal", "journal",
  ])("cancels an interrupted restore preparation after %s without changing original data", async (step) => {
    const source = directory();
    writeFileSync(join(source, "note.txt"), "new workspace");
    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    const target = directory();
    const original = join(target, "note.txt");
    writeFileSync(original, "original workspace");
    const before = statSync(original);
    const staged = await stageWorkspaceBackup(target, exported.path, { password: PASSWORD });
    commitPendingWorkspaceRestore(target, staged.id);
    const root = join(target, ".backups");
    const safety = join(root, `safety-${staged.id}`);
    const receipt = { restored: true, id: "00000000-0000-4000-8000-000000000000", clientState: {} };
    json(join(root, "last-restore.json"), receipt);
    const journal = { id: staged.id, phase: "applying", existing: ["note.txt"], incoming: ["note.txt"] };
    const steps = ["safety directory", "data directory", "partial manifest", "manifest", "partial previous receipt", "previous receipt", "partial journal", "journal"];
    const reached = (name: string) => steps.indexOf(step) >= steps.indexOf(name);
    mkdirSync(safety);
    if (reached("data directory")) mkdirSync(join(safety, "data"));
    if (step === "partial manifest") writeFileSync(join(safety, "manifest.json.123.crash.tmp"), '{"id":');
    if (reached("manifest")) json(join(safety, "manifest.json"), { id: staged.id, originalEntries: ["note.txt"] });
    if (step === "partial previous receipt") writeFileSync(join(safety, "previous-restore.json.123.crash.tmp"), '{"restored":');
    if (reached("previous receipt")) json(join(safety, "previous-restore.json"), receipt);
    if (step === "partial journal") writeFileSync(join(root, "restore-journal.json.123.crash.tmp"), '{"id":');
    if (step === "journal") json(join(root, "restore-journal.json"), journal);

    expect(applyPendingWorkspaceRestore(target)).toMatchObject({ restored: false, rolledBack: true, id: staged.id });
    expect(readFileSync(original, "utf8")).toBe("original workspace");
    expect(statSync(original).ino).toBe(before.ino);
    expect(readJson(join(root, "last-restore.json"))).toEqual(receipt);
    expect(readPendingWorkspaceRestoreMetadata(target)).toBeNull();
    expect(applyPendingWorkspaceRestore(target)).toEqual({ restored: false });
  });

  it("keeps refusing when originals were already moved into the safety copy without a journal", async () => {
    const source = directory();
    writeFileSync(join(source, "note.txt"), "new workspace");
    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    const target = directory();
    writeFileSync(join(target, "note.txt"), "original workspace");
    const staged = await stageWorkspaceBackup(target, exported.path, { password: PASSWORD });
    commitPendingWorkspaceRestore(target, staged.id);
    const saved = join(target, ".backups", `safety-${staged.id}`, "data");
    mkdirSync(saved, { recursive: true });
    renameSync(join(target, "note.txt"), join(saved, "note.txt"));
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(() => applyPendingWorkspaceRestore(target)).toThrow(/safety copy already exists/i);
      expect(readFileSync(join(saved, "note.txt"), "utf8")).toBe("original workspace");
      expect(readPendingWorkspaceRestoreMetadata(target)?.id).toBe(staged.id);
    }
  });

  it.each(["safety", "data"])("refuses an unjournaled restore with a linked %s directory", async (linked) => {
    const source = directory();
    writeFileSync(join(source, "note.txt"), "new workspace");
    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    const target = directory();
    writeFileSync(join(target, "note.txt"), "original workspace");
    const staged = await stageWorkspaceBackup(target, exported.path, { password: PASSWORD });
    commitPendingWorkspaceRestore(target, staged.id);
    const safety = join(target, ".backups", `safety-${staged.id}`);
    const outside = directory();
    if (linked === "data") mkdirSync(safety);
    symlinkSync(outside, linked === "safety" ? safety : join(safety, "data"), process.platform === "win32" ? "junction" : "dir");
    expect(() => applyPendingWorkspaceRestore(target)).toThrow(/safety copy already exists/i);
    expect(readFileSync(join(target, "note.txt"), "utf8")).toBe("original workspace");
    expect(readPendingWorkspaceRestoreMetadata(target)?.id).toBe(staged.id);
    expect(readdirSync(outside)).toEqual([]);
  });

  it("recovers an interrupted top-level swap before any application state is loaded", async () => {
    const source = directory();
    json(join(source, "bots.json"), []);
    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    const target = directory();
    json(join(target, "bots.json"), [{ id: "original" }]);
    const staged = await stageWorkspaceBackup(target, exported.path, { password: PASSWORD });
    commitPendingWorkspaceRestore(target, staged.id);
    const root = join(target, ".backups");
    const apply = join(root, staged.id, "apply", "data");
    cpSync(join(root, staged.id, "staged", "data"), apply, { recursive: true });
    const saved = join(root, `safety-${staged.id}`, "data");
    mkdirSync(saved, { recursive: true });
    json(join(root, "restore-journal.json"), { id: staged.id, phase: "applying", existing: ["bots.json"], incoming: ["bots.json"] });
    renameSync(join(target, "bots.json"), join(saved, "bots.json"));
    renameSync(join(apply, "bots.json"), join(target, "bots.json"));
    expect(applyPendingWorkspaceRestore(target)).toMatchObject({ restored: false, rolledBack: true, id: staged.id });
    expect(readJson(join(target, "bots.json"))).toEqual([{ id: "original" }]);
    expect(applyPendingWorkspaceRestore(target)).toEqual({ restored: false });
  });

  it("sets aside an unreadable staged manifest at startup and keeps the current workspace", async () => {
    const source = directory();
    json(join(source, "bots.json"), []);
    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    const target = directory();
    json(join(target, "bots.json"), [{ id: "original" }]);
    const staged = await stageWorkspaceBackup(target, exported.path, { password: PASSWORD });
    commitPendingWorkspaceRestore(target, staged.id);
    const root = join(target, ".backups");
    const apply = join(root, staged.id, "apply");
    expect(existsSync(apply)).toBe(true);
    using warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    writeFileSync(join(root, staged.id, "staged", "manifest.json"), "private-marker");
    expect(applyPendingWorkspaceRestore(target)).toMatchObject({ restored: false, rolledBack: true });
    expect.soft(warning).toHaveBeenCalledWith("Workspace restore metadata failed: invalid JSON");
    expect.soft(existsSync(apply)).toBe(false);
    expect(readJson(join(target, "bots.json"))).toEqual([{ id: "original" }]);
    expect(readPendingWorkspaceRestoreMetadata(target)).toBeNull();
    expect(applyPendingWorkspaceRestore(target)).toEqual({ restored: false });
  });

  it("detects staged-file tampering before committing or replacing original data", async () => {
    const source = directory();
    json(join(source, "bots.json"), []);
    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    const target = directory();
    const staged = await stageWorkspaceBackup(target, exported.path, { password: PASSWORD });
    writeFileSync(join(target, ".backups", staged.id, "staged", "data", "bots.json"), "[{}]");
    expect(() => commitPendingWorkspaceRestore(target, staged.id)).toThrow(/match|checksum/);
    expect(readPendingWorkspaceRestoreMetadata(target)).toBeNull();
  });

  it("validates password strength, client preferences and downgrade compatibility", async () => {
    const root = directory();
    await expect(createWorkspaceBackup(root, { password: "short-password".slice(0, 11) })).rejects.toThrow(/at least 12/);
    await expect(createWorkspaceBackup(root, { password: PASSWORD, clientState: { untrusted: "not an app preference" } })).rejects.toThrow(/preferences/);
    const exported = await createWorkspaceBackup(root, { password: PASSWORD, appVersion: "2.0.0" });
    await expect(stageWorkspaceBackup(directory(), exported.path, { password: PASSWORD, currentAppVersion: "1.99.99" })).rejects.toThrow(/newer/);
    expect((await stageWorkspaceBackup(directory(), exported.path, { password: PASSWORD, currentAppVersion: "2.0.0" })).summary.appVersion).toBe("2.0.0");
  });

  it("cleans only unreferenced jobs and refuses traversal or pending/last/safety restore jobs", async () => {
    const root = directory();
    const exported = await createWorkspaceBackup(root, { password: PASSWORD });
    const staged = await stageWorkspaceBackup(root, exported.path, { password: PASSWORD });
    removeWorkspaceBackupJob(root, exported.id);
    expect(existsSync(exported.path)).toBe(false);
    expect(() => removeWorkspaceBackupJob(root, "../escape")).toThrow(/identifier/);
    commitPendingWorkspaceRestore(root, staged.id);
    expect(() => removeWorkspaceBackupJob(root, staged.id)).toThrow(/needed/);
    applyPendingWorkspaceRestore(root);
    expect(() => removeWorkspaceBackupJob(root, staged.id)).toThrow(/needed/);
  });

  // A managed desktop leaves runtime files no backup can copy: a browser's
  // SingletonLock pointing at nothing, its installed programs, its caches. They
  // belong to this computer; one of them used to fail the whole export.
  it("leaves out a local desktop's dangling link, installed programs and caches, and keeps them on restore", async () => {
    const source = directory();
    const home = join(source, "vm-homes", "desktop");
    mkdirSync(join(home, ".config", "chromium"), { recursive: true });
    symlinkSync(join(source, "nowhere"), join(home, ".config", "chromium", "SingletonLock"));
    for (const path of ["apps/demo/bin", ".cache/fontconfig", ".dbus/session-bus", ".local/share/Trash/files"]) {
      mkdirSync(join(home, path), { recursive: true });
      writeFileSync(join(home, path, "runtime"), "stays on this computer");
    }
    mkdirSync(join(home, "notes"), { recursive: true });
    writeFileSync(join(home, "notes", "keep.txt"), "durable desktop note");
    const exported = await createWorkspaceBackup(source, { password: PASSWORD });
    const target = directory();
    const staged = await stageWorkspaceBackup(target, exported.path, { password: PASSWORD });
    const data = join(target, ".backups", staged.id, "staged", "data", "vm-homes", "desktop");
    expect(readFileSync(join(data, "notes", "keep.txt"), "utf8")).toBe("durable desktop note");
    for (const path of [".config/chromium/SingletonLock", "apps", ".cache", ".dbus", ".local/share/Trash"]) {
      expect(existsSync(join(data, path)), path).toBe(false);
    }
    // The destination keeps its own programs and caches: they are not in the archive.
    const kept = join(target, "vm-homes", "desktop", "apps", "installed");
    mkdirSync(kept, { recursive: true });
    writeFileSync(join(kept, "bin"), "destination program");
    mkdirSync(join(target, "vm-homes", "desktop", ".cache"), { recursive: true });
    writeFileSync(join(target, "vm-homes", "desktop", ".cache", "index"), "destination cache");
    commitPendingWorkspaceRestore(target, staged.id);
    expect(applyPendingWorkspaceRestore(target)).toMatchObject({ restored: true });
    expect(readFileSync(join(target, "vm-homes", "desktop", "notes", "keep.txt"), "utf8")).toBe("durable desktop note");
    expect(readFileSync(join(kept, "bin"), "utf8")).toBe("destination program");
    expect(readFileSync(join(target, "vm-homes", "desktop", ".cache", "index"), "utf8")).toBe("destination cache");
  });

  it.each(process.platform === "win32" ? ["simulated"] : ["live", "simulated"])(
    "leaves out a %s socket of a local desktop instead of failing the export", async (kind) => {
      // A short folder name keeps the socket path inside the platform's limit.
      const source = mkdtempSync(join(tmpdir(), "sagax-bk-"));
      scratch.push(source);
      const home = join(source, "vm-homes", "desktop");
      mkdirSync(home, { recursive: true });
      writeFileSync(join(home, "keep.txt"), "desktop note");
      const socket = join(home, "SingletonSocket");
      const server = createNetServer();
      let restore: (() => void) | undefined;
      try {
        if (kind === "live") {
          await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(socket, resolve); });
        } else {
          // Windows named pipes never appear in a directory walk. Report just this
          // entry as a socket and let the real exporter decide whether to copy it.
          writeFileSync(socket, "must not be copied");
          const marker = statSync(socket);
          const original = Stats.prototype.isSocket;
          const spy = vi.spyOn(Stats.prototype, "isSocket").mockImplementation(function (this: Stats) {
            return (this.dev === marker.dev && this.ino === marker.ino) || original.call(this);
          });
          restore = () => spy.mockRestore();
        }
        // Run the worker implementation in this process for the simulated stat.
        const exportBackup = kind === "live" ? createWorkspaceBackup : createWorkspaceBackupSnapshot;
        const exported = await exportBackup(source, { password: PASSWORD });
        expect(exported.summary.warnings.join(" ")).toContain("SingletonSocket");
        const target = directory();
        const staged = await stageWorkspaceBackup(target, exported.path, { password: PASSWORD });
        const desktop = join(target, ".backups", staged.id, "staged", "data", "vm-homes", "desktop");
        expect(readFileSync(join(desktop, "keep.txt"), "utf8")).toBe("desktop note");
        expect(existsSync(join(desktop, "SingletonSocket"))).toBe(false);
      } finally {
        restore?.();
        if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    },
  );
});
