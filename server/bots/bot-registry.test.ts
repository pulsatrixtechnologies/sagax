import { cpSync, existsSync, statSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { flushOwnedFilesSync } from "../atomic.ts";
import { botRegistry, REGISTRY_DB, registryHasBots, registrySnapshot } from "./bot-registry.ts";
import { REGISTRY_MARKER_TEXT, REGISTRY_VERSION } from "./bot-registry-fence.ts";

// Simulate two successive file ids on a volume where Number loses the low bit.
const replacement = vi.hoisted(() => ({ path: "", ino: 2n ** 53n }));
vi.mock("node:fs", async importOriginal => {
  const fs = await importOriginal<typeof import("node:fs")>();
  return {
    ...fs,
    lstatSync(path: string, options?: { bigint?: boolean }) {
      const stat = fs.lstatSync(path, options);
      if (stat && path === replacement.path) stat.ino = options?.bigint ? replacement.ino : Number(replacement.ino);
      return stat;
    },
  };
});

let root: string;
let file: string;
const copies: string[] = [];
const seed = [{ id: "fern", tasks: [{ threadId: "bud" }, { threadId: "leaf" }] }, { id: "mint" }];
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "registry-"));
  file = join(root, "bots.json");
  writeFileSync(file, JSON.stringify(seed, null, 2));
  vi.stubEnv("SAGAX_REGISTRY_STORAGE", undefined);
});
afterEach(() => {
  flushOwnedFilesSync();
  vi.unstubAllEnvs();
  for (const dir of [root, ...copies.splice(0)]) rmSync(dir, { recursive: true, force: true });
});

const inode = (path: string) => statSync(path, { bigint: true }).ino;
const stamp = (path: string) => { const stat = statSync(path); return `${stat.ino}:${stat.size}:${stat.mtimeMs}`; };
const userVersion = (dir: string) => {
  const db = new DatabaseSync(join(dir, REGISTRY_DB), { readOnly: true });
  try { return Number(db.prepare("PRAGMA user_version").get()!.user_version); } finally { db.close(); }
};
const storedSource = (dir: string) => {
  const db = new DatabaseSync(join(dir, REGISTRY_DB), { readOnly: true });
  try { return String(db.prepare("SELECT source FROM registry").get()!.source); } finally { db.close(); }
};

it("hands deferred edits to a new owner and preserves order and removals", () => {
  const registry = botRegistry(file);
  registry.loaded(registry.read());
  const next = [{ id: "mint", tasks: [] }, { id: "fern", tasks: [{ threadId: "leaf" }] }];
  registry.writeSoon(() => JSON.stringify(next));
  expect(JSON.parse(botRegistry(file).read())).toEqual(next);
  expect(registrySnapshot(root)).toEqual(next);
});

it("rolls back a changed shell when the task update fails", () => {
  const registry = botRegistry(file);
  registry.loaded(registry.read());
  const db = new DatabaseSync(join(root, REGISTRY_DB));
  try {
    db.exec("CREATE TRIGGER refuse BEFORE UPDATE ON records WHEN old.thread='bud' BEGIN SELECT RAISE(ABORT,'refused'); END");
    expect(() => registry.write(JSON.stringify([{ id: "fern", name: "New", tasks: [{ threadId: "bud", title: "New" }] }]))).toThrow();
    expect(registrySnapshot(root)).toEqual(seed);
  } finally { db.close(); }
});

it("imports the original roster once by default and honors a later restore", () => {
  const registry = botRegistry(file);
  expect(JSON.parse(registry.read())).toEqual(seed);
  const edited = [{ id: "fern", tasks: [{ threadId: "bud", title: "New" }, { threadId: "leaf" }] }, seed[1]];
  registry.write(JSON.stringify(edited));
  // Saves never write bots.json; since #8007 the import leaves the marker in its place.
  expect(readFileSync(file, "utf8")).toBe(REGISTRY_MARKER_TEXT);
  expect(JSON.parse(botRegistry(file).read())).toEqual(edited);
  const restored = [{ id: "ivy" }];
  writeFileSync(file, JSON.stringify(restored));
  expect(JSON.parse(botRegistry(file).read())).toEqual(restored);
  expect(registrySnapshot(root)).toEqual(restored);
});

it("keeps the WAL open between deferred archive saves and independent snapshots", async () => {
  const registry = botRegistry(file);
  registry.loaded(registry.read());
  const wal = join(root, REGISTRY_DB + "-wal");
  // Closing the last connection lets a polling reader race the next save for WAL recovery.
  const initial = inode(wal);
  const archived = [{ id: "fern", tasks: [{ threadId: "bud", archivedAt: 1700000000000 }] }];
  for (const bots of [archived, seed]) {
    registry.writeSoon(() => JSON.stringify(bots));
    await registry.flush();
    expect(registrySnapshot(root)).toEqual(bots);
    expect(inode(wal)).toBe(initial);
  }
  botRegistry(file);
  expect(existsSync(wal)).toBe(false);
});

it("puts the marker in place of bots.json once, right after the import, with its stamp, and never imports it (#8007)", () => {
  const registry = botRegistry(file);
  expect(JSON.parse(registry.read())).toEqual(seed);
  expect(readFileSync(file, "utf8")).toBe(REGISTRY_MARKER_TEXT);
  // Not a list: every release since #1712 reads it as unreadable.
  expect(Array.isArray(JSON.parse(readFileSync(file, "utf8")))).toBe(false);
  expect(storedSource(root)).toBe(stamp(file));
  expect(userVersion(root)).toBe(REGISTRY_VERSION);
  const written = stamp(file);
  const grown = [...seed, { id: "ivy", tasks: [{ threadId: "sprout" }] }];
  registry.write(JSON.stringify(grown));
  expect(JSON.parse(botRegistry(file).read())).toEqual(grown);
  expect(JSON.parse(botRegistry(file).read())).toEqual(grown);
  expect(stamp(file)).toBe(written);
});

// As releases 0.8.205 to 0.8.207 leave a folder: rows changed since the import, bots.json as it was then.
const kept = [{ id: "fern", tasks: [{ threadId: "bud" }, { threadId: "leaf" }, { threadId: "after-import" }] }, { id: "mint" }];
function leftByReleases205To207(): void {
  const db = new DatabaseSync(join(root, REGISTRY_DB));
  try {
    db.exec(`CREATE TABLE registry (source TEXT NOT NULL);
      CREATE TABLE records (bot TEXT NOT NULL, thread TEXT NOT NULL, position INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY(bot, thread)) WITHOUT ROWID;`);
    db.prepare("INSERT INTO registry VALUES (?)").run(stamp(file));
    const put = db.prepare("INSERT INTO records VALUES (?, ?, ?, ?)");
    put.run("fern", "", 0, JSON.stringify({ id: "fern", tasks: [] }));
    for (const [index, threadId] of ["bud", "leaf", "after-import"].entries()) put.run("fern", threadId, index, JSON.stringify({ threadId }));
    put.run("mint", "", 1, JSON.stringify({ id: "mint" }));
  } finally { db.close(); }
}

it("keeps the newer rows of a folder whose stored stamp matches its old bots.json, and gives it the marker (#8007)", () => {
  leftByReleases205To207();
  expect(JSON.parse(botRegistry(file).read())).toEqual(kept);
  expect(readFileSync(file, "utf8")).toBe(REGISTRY_MARKER_TEXT);
  expect(JSON.parse(botRegistry(file).read())).toEqual(kept);
});

it("reopens a replaced registry even when adjacent file ids round to the same number", () => {
  const registry = botRegistry(file);
  replacement.path = join(root, REGISTRY_DB);
  const close = vi.spyOn(DatabaseSync.prototype, "close");
  try {
    registry.read();
    registry.write(JSON.stringify(seed));
    expect(close).not.toHaveBeenCalled();
    expect(Number(replacement.ino + 1n)).toBe(Number(replacement.ino));
    replacement.ino++;
    registry.read();
    expect(close).toHaveBeenCalledTimes(1);
  } finally {
    close.mockRestore();
    replacement.path = "";
    replacement.ino = 2n ** 53n;
    registry.close();
  }
});

it("keeps every row of a folder copied with new inodes (#8007)", () => {
  const registry = botRegistry(file);
  registry.read();
  const grown = [...seed, { id: "ivy", tasks: [{ threadId: "sprout" }] }];
  registry.write(JSON.stringify(grown));
  registry.close();
  const copy = mkdtempSync(join(tmpdir(), "registry-copy-"));
  copies.push(copy);
  cpSync(root, copy, { recursive: true });
  expect(inode(join(copy, "bots.json"))).not.toBe(inode(file));
  expect(JSON.parse(botRegistry(join(copy, "bots.json")).read())).toEqual(grown);
  expect(registrySnapshot(copy)).toEqual(grown);
});

it("keeps the newer rows of a 0.8.205 to 0.8.207 folder copied with its exact mtimes (cp -Rp, ditto) (#8007)", () => {
  // Whole seconds, which cpSync keeps exactly, as cp -Rp and ditto keep any mtime.
  utimesSync(file, 1_700_000_000, 1_700_000_000);
  leftByReleases205To207();
  const copy = mkdtempSync(join(tmpdir(), "registry-copy-"));
  copies.push(copy);
  cpSync(root, copy, { recursive: true, preserveTimestamps: true });
  const copied = join(copy, "bots.json");
  // A new inode, the same size and mtime: the list the rows were imported from.
  expect(inode(copied)).not.toBe(inode(file));
  expect(stamp(copied).split(":").slice(1)).toEqual(stamp(file).split(":").slice(1));
  expect(JSON.parse(botRegistry(copied).read())).toEqual(kept);
  expect(readFileSync(copied, "utf8")).toBe(REGISTRY_MARKER_TEXT);
});

it("keeps the newer rows of a 0.8.205 to 0.8.207 folder copied by macOS's bundled rsync -a, which cuts mtimes to the second (#8007)", () => {
  // A sub-second mtime, as a list written by a running release has; the copy keeps only its whole second.
  utimesSync(file, 1_700_000_000.987, 1_700_000_000.987);
  leftByReleases205To207();
  const copy = mkdtempSync(join(tmpdir(), "registry-copy-"));
  copies.push(copy);
  cpSync(root, copy, { recursive: true });
  const copied = join(copy, "bots.json");
  utimesSync(copied, 1_700_000_000, 1_700_000_000);
  expect(statSync(copied).mtimeMs).toBe(1_700_000_000_000);
  expect(statSync(file).mtimeMs).toBeGreaterThan(1_700_000_000_000);
  expect(JSON.parse(botRegistry(copied).read())).toEqual(kept);
  expect(readFileSync(copied, "utf8")).toBe(REGISTRY_MARKER_TEXT);
});

it("stores the marker's stamp when it finds the marker without it, so releases 0.8.205 to 0.8.207 keep reading the rows (#8007)", () => {
  botRegistry(file).read();
  // As a crash between the marker's rename and its stamp leaves the folder: the stamp of the list it replaced.
  const db = new DatabaseSync(join(root, REGISTRY_DB));
  try { db.prepare("UPDATE registry SET source=?").run("1:2:3"); } finally { db.close(); }
  expect(JSON.parse(botRegistry(file).read())).toEqual(seed);
  // Those releases read the rows only when the whole stored stamp matches bots.json.
  expect(storedSource(root)).toBe(stamp(file));
  expect(readFileSync(file, "utf8")).toBe(REGISTRY_MARKER_TEXT);
});

it("replaces the rows with a real bots.json put in place by hand, then puts the marker back (#8007)", () => {
  botRegistry(file).read();
  const restored = [{ id: "ivy", tasks: [{ threadId: "sprout" }] }];
  writeFileSync(file, JSON.stringify(restored));
  expect(JSON.parse(botRegistry(file).read())).toEqual(restored);
  expect(registrySnapshot(root)).toEqual(restored);
  expect(readFileSync(file, "utf8")).toBe(REGISTRY_MARKER_TEXT);
  expect(JSON.parse(botRegistry(file).read())).toEqual(restored);
});

it("refuses an index of a newer user_version: nothing read, nothing imported, nothing written (#8007)", () => {
  const registry = botRegistry(file);
  registry.read();
  registry.close();
  const path = join(root, REGISTRY_DB);
  const db = new DatabaseSync(path);
  try { db.exec(`PRAGMA user_version=${REGISTRY_VERSION + 1}`); } finally { db.close(); }
  const bytes = readFileSync(path);
  const newer = botRegistry(file);
  expect(() => newer.read()).toThrow(/newer release/);
  expect(() => newer.write(JSON.stringify([{ id: "ivy" }]))).toThrow(/newer release/);
  expect(() => registrySnapshot(root)).toThrow(/newer release/);
  // A real list put in place is not imported over it either.
  writeFileSync(file, JSON.stringify([{ id: "ivy" }]));
  expect(() => botRegistry(file).read()).toThrow(/newer release/);
  newer.close();
  expect(readFileSync(path)).toEqual(bytes);
  expect(readFileSync(file, "utf8")).toBe(JSON.stringify([{ id: "ivy" }]));
});

it("reads a snapshot without parsing a second copy of the entire roster", () => {
  botRegistry(file).read();
  const parse = vi.spyOn(JSON, "parse");
  try {
    const bots = registrySnapshot(root);
    expect(parse.mock.calls.some(([text]) => text.startsWith("["))).toBe(false);
    expect(bots).toEqual(seed);
  } finally {
    parse.mockRestore();
  }
});

it("checks presence without decoding bodies or taking over a pending save", () => {
  expect(registryHasBots(root)).toBeUndefined();
  const owner = botRegistry(file);
  expect(owner.loadBots()).toEqual(seed);
  owner.writeSoon(() => "[]");
  const parse = vi.spyOn(JSON, "parse");
  try {
    const present = registryHasBots(root);
    expect(parse).not.toHaveBeenCalled();
    expect(present).toBe(true);
  } finally {
    parse.mockRestore();
  }
  expect(botRegistry(file).loadBots()).toEqual([]);
  expect(registryHasBots(root)).toBe(false);
});
