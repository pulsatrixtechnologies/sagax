import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";

import { botRegistry, REGISTRY_DB, registrySnapshot } from "./bots/bot-registry.ts";
import { REGISTRY_MARKER_TEXT, REGISTRY_VERSION } from "./bots/bot-registry-fence.ts";
import { createDataArchive, restoreDataArchive, verifyDataArchive } from "./data-dir-archive.ts";

/** The archive's file list: the line after its magic. */
function archivedPaths(archive: string): string[] {
  const text = readFileSync(archive).toString("latin1");
  const start = text.indexOf("\n") + 1;
  return (JSON.parse(text.slice(start, text.indexOf("\n", start))) as { files: Array<{ path: string }> }).files.map((file) => file.path);
}

describe("sagax backup and restore --verify", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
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
    expect(JSON.parse(botRegistry(file).read())).toEqual(grown);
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
});
