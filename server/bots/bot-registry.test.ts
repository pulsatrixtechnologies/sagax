import { existsSync, statSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { flushOwnedFilesSync } from "../atomic.ts";
import { botRegistry, REGISTRY_DB, registrySnapshot } from "./bot-registry.ts";

let root: string;
let file: string;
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
  rmSync(root, { recursive: true, force: true });
});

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
  expect(readFileSync(file, "utf8")).toBe(JSON.stringify(seed, null, 2));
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
  const initial = statSync(wal);
  const archived = [{ id: "fern", tasks: [{ threadId: "bud", archivedAt: 1700000000000 }] }];
  for (const bots of [archived, seed]) {
    registry.writeSoon(() => JSON.stringify(bots));
    await registry.flush();
    expect(registrySnapshot(root)).toEqual(bots);
    expect(statSync(wal).ino).toBe(initial.ino);
  }
  botRegistry(file);
  expect(existsSync(wal)).toBe(false);
});
