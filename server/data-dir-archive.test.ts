import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { recordTempDir } from "./testing/temp-dirs.ts";

import { botRegistry, REGISTRY_DB, registrySnapshot } from "./bots/bot-registry.ts";
import { REGISTRY_MARKER_TEXT, REGISTRY_VERSION } from "./bots/bot-registry-fence.ts";
import { createDataArchive, restoreDataArchive, verifyDataArchive } from "./data-dir-archive.ts";

/** The archive's file list: the line after its magic. */
function archivedPaths(archive: string): string[] {
  const text = readFileSync(archive).toString("latin1");
  const start = text.indexOf("\n") + 1;
  return (JSON.parse(text.slice(start, text.indexOf("\n", start))) as { files: Array<{ path: string }> }).files.map((file) => file.path);
}

/** An archive as sagax backup of 0.8.205 to 0.8.207 wrote it: every file as it sits on disk, the index included. */
function archiveOfReleases205To207(data: string, out: string): void {
  const files = readdirSync(data).sort().map((path) => ({ path, body: readFileSync(join(data, path)) }));
  const list = files.map(({ path, body }) => ({ path, bytes: body.length, sha256: createHash("sha256").update(body).digest("hex"), mode: 0o600 }));
  writeFileSync(out, Buffer.concat([Buffer.from("SGBK1\n"), Buffer.from(`${JSON.stringify({ v: 1, files: list })}\n`), ...files.map(({ body }) => body)]));
}

describe("sagax backup and restore --verify", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) recordTempDir(dir);
  });

  it("copies sealed bytes, leaves the clear key out, and does not write without --apply", async () => {
    const root = mkdtempSync(join(tmpdir(), "sagax-backup-"));
    dirs.push(root);
    const data = join(root, "data");
    const dest = join(root, "restored");
    const archive = join(root, "copy.sgbk");
    mkdirSync(data, { recursive: true });
    mkdirSync(dest, { recursive: true });
    writeFileSync(join(data, "messages.db"), "sealed-row-ciphertext", { mode: 0o600 });
    writeFileSync(join(data, "mcp-oauth.key"), "clear-key-material\n", { mode: 0o600 });
    writeFileSync(join(dest, "mcp-oauth.key"), "destination-key\n", { mode: 0o600 });
    const report = await createDataArchive(data, archive);
    expect(report.files).toBe(1);
    const bytes = readFileSync(archive);
    expect(bytes.includes(Buffer.from("sealed-row-ciphertext"))).toBe(true);
    expect(bytes.includes(Buffer.from("clear-key-material"))).toBe(false);
    expect(verifyDataArchive(archive)).toMatchObject({ ok: true, files: 1 });
    bytes[bytes.length - 1] ^= 0xff;
    writeFileSync(archive, bytes);
    expect(verifyDataArchive(archive).ok).toBe(false);
    // the tamper stands: verify must not have written the destination
    expect(readFileSync(join(dest, "mcp-oauth.key"), "utf8")).toBe("destination-key\n");
    expect(restoreDataArchive(archive, dest, false).ok).toBe(false);
    expect(readFileSync(join(dest, "mcp-oauth.key"), "utf8")).toBe("destination-key\n");
  });

  it("writes only when apply is true, and keeps a key the archive did not carry", async () => {
    const root = mkdtempSync(join(tmpdir(), "sagax-backup-"));
    dirs.push(root);
    const data = join(root, "data");
    const dest = join(root, "restored");
    const archive = join(root, "copy.sgbk");
    mkdirSync(data, { recursive: true });
    mkdirSync(dest, { recursive: true });
    writeFileSync(join(data, "messages.db"), "sealed-row-ciphertext");
    writeFileSync(join(data, "mcp-oauth.key"), "clear-key-material\n");
    writeFileSync(join(dest, "mcp-oauth.key"), "destination-key\n");
    await createDataArchive(data, archive);
    const checked = restoreDataArchive(archive, dest, false);
    expect(checked).toMatchObject({ ok: true, files: 1 });
    expect(readFileSync(join(dest, "mcp-oauth.key"), "utf8")).toBe("destination-key\n");
    expect(() => readFileSync(join(dest, "messages.db"))).toThrow();
    const applied = restoreDataArchive(archive, dest, true);
    expect(applied).toMatchObject({ ok: true, applied: true });
    expect(readFileSync(join(dest, "messages.db"), "utf8")).toBe("sealed-row-ciphertext");
    expect(readFileSync(join(dest, "mcp-oauth.key"), "utf8")).toBe("destination-key\n");
  });

  it("keeps a conversation created after the import through sagax backup and restore --apply, and archives no bot-registry.db (#8007)", async () => {
    const root = mkdtempSync(join(tmpdir(), "sagax-backup-"));
    dirs.push(root);
    const data = join(root, "data");
    const archive = join(root, "copy.sgbk");
    mkdirSync(data, { recursive: true });
    const file = join(data, "bots.json");
    writeFileSync(file, JSON.stringify([{ id: "fern", tasks: [{ threadId: "bud" }] }]));
    const registry = botRegistry(file);
    registry.loaded(registry.read());
    const grown = [{ id: "fern", tasks: [{ threadId: "bud" }, { threadId: "after-import", title: "Made after the import" }] }];
    registry.write(JSON.stringify(grown));
    // the index open, as on a running server
    await createDataArchive(data, archive);
    registry.close();
    expect(restoreDataArchive(archive, data, true)).toMatchObject({ ok: true, applied: true });
    const grownRegistry = botRegistry(file);
    expect(JSON.parse(grownRegistry.read())).toEqual(grown);
    grownRegistry.close();
    expect(registrySnapshot(data)).toEqual(grown);
    const paths = archivedPaths(archive);
    expect(paths).toContain("bots.json");
    expect(paths.filter((path) => path.startsWith(REGISTRY_DB))).toEqual([]);
  });

  it("refuses to back up a folder whose saved bots cannot be read, says why, and writes no archive (#8007)", async () => {
    const root = mkdtempSync(join(tmpdir(), "sagax-backup-"));
    dirs.push(root);
    const data = join(root, "data");
    const archive = join(root, "copy.sgbk");
    mkdirSync(data, { recursive: true });
    writeFileSync(join(data, "bots.json"), REGISTRY_MARKER_TEXT);
    await expect(createDataArchive(data, archive)).rejects.toThrow(/Saved bots could not be read \(.*missing or empty.*\), so this backup would lose them/);
    expect(existsSync(archive)).toBe(false);
    const db = new DatabaseSync(join(data, REGISTRY_DB));
    try { db.exec(`CREATE TABLE records (bot TEXT); PRAGMA user_version=${REGISTRY_VERSION + 1}`); } finally { db.close(); }
    await expect(createDataArchive(data, archive)).rejects.toThrow(/Saved bots could not be read \(.*newer release/);
    expect(existsSync(archive)).toBe(false);
  });
  it("restores an archive of 0.8.205 to 0.8.207, which holds the index beside the old bots.json, with every row; a list put in place by hand afterwards still wins (#8007)", () => {
    const root = mkdtempSync(join(tmpdir(), "sagax-backup-"));
    dirs.push(root);
    const data = join(root, "data");
    const dest = join(root, "restored");
    const archive = join(root, "copy.sgbk");
    mkdirSync(data, { recursive: true });
    // bots.json as it was at the import; the rows changed since, with that list's stamp stored
    writeFileSync(join(data, "bots.json"), JSON.stringify([{ id: "fern", tasks: [{ threadId: "bud" }] }, { id: "mint" }]));
    const stat = statSync(join(data, "bots.json"));
    const db = new DatabaseSync(join(data, REGISTRY_DB));
    try {
      db.exec(`PRAGMA journal_mode=WAL; CREATE TABLE registry (source TEXT NOT NULL);
        CREATE TABLE records (bot TEXT NOT NULL, thread TEXT NOT NULL, position INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY(bot, thread)) WITHOUT ROWID;`);
      db.prepare("INSERT INTO registry VALUES (?)").run(`${stat.ino}:${stat.size}:${stat.mtimeMs}`);
      const put = db.prepare("INSERT INTO records VALUES (?, ?, ?, ?)");
      put.run("fern", "", 0, JSON.stringify({ id: "fern", tasks: [] }));
      put.run("fern", "bud", 0, JSON.stringify({ threadId: "bud" }));
      put.run("fern", "after-import", 1, JSON.stringify({ threadId: "after-import" }));
      put.run("mint", "", 1, JSON.stringify({ id: "mint" }));
      put.run("ivy", "", 2, JSON.stringify({ id: "ivy" }));
      // the index open, as on a running server: its -wal and -shm go in too
      archiveOfReleases205To207(data, archive);
    } finally { db.close(); }
    expect(archivedPaths(archive)).toEqual(expect.arrayContaining(["bots.json", REGISTRY_DB, `${REGISTRY_DB}-wal`]));
    expect(restoreDataArchive(archive, dest, true)).toMatchObject({ ok: true, applied: true });
    const file = join(dest, "bots.json");
    const rows = [{ id: "fern", tasks: [{ threadId: "bud" }, { threadId: "after-import" }] }, { id: "mint" }, { id: "ivy" }];
    const restoredRegistry = botRegistry(file);
    expect(JSON.parse(restoredRegistry.read())).toEqual(rows);
    restoredRegistry.close();
    expect(readFileSync(file, "utf8")).toBe(REGISTRY_MARKER_TEXT);
    expect(registrySnapshot(dest)).toEqual(rows);
    const byHand = [{ id: "oak" }];
    writeFileSync(file, JSON.stringify(byHand));
    const byHandRegistry = botRegistry(file);
    expect(JSON.parse(byHandRegistry.read())).toEqual(byHand);
    byHandRegistry.close();
  });

  it("restores an archive of 0.8.205 to 0.8.207 that holds the index without bots.json over a folder that still holds a list, with every row (#8007)", () => {
    const root = mkdtempSync(join(tmpdir(), "sagax-backup-"));
    dirs.push(root);
    const data = join(root, "data");
    const dest = join(root, "restored");
    const archive = join(root, "copy.sgbk");
    mkdirSync(data, { recursive: true });
    mkdirSync(dest, { recursive: true });
    // an install that never had bots.json: those releases stored an empty stamp
    const db = new DatabaseSync(join(data, REGISTRY_DB));
    try {
      db.exec(`CREATE TABLE registry (source TEXT NOT NULL);
        CREATE TABLE records (bot TEXT NOT NULL, thread TEXT NOT NULL, position INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY(bot, thread)) WITHOUT ROWID;`);
      db.prepare("INSERT INTO registry VALUES (?)").run("");
      db.prepare("INSERT INTO records VALUES (?, ?, ?, ?)").run("oak", "", 0, JSON.stringify({ id: "oak" }));
    } finally { db.close(); }
    archiveOfReleases205To207(data, archive);
    expect(archivedPaths(archive)).toEqual([REGISTRY_DB]);
    const file = join(dest, "bots.json");
    writeFileSync(file, JSON.stringify([{ id: "pine" }]));
    expect(restoreDataArchive(archive, dest, true)).toMatchObject({ ok: true, applied: true });
    const oakRegistry = botRegistry(file);
    expect(JSON.parse(oakRegistry.read())).toEqual([{ id: "oak" }]);
    oakRegistry.close();
    expect(readFileSync(file, "utf8")).toBe(REGISTRY_MARKER_TEXT);
  });
});
