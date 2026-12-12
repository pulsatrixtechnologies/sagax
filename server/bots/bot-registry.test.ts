import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { botRegistry, REGISTRY_DB, registrySnapshot } from "./bot-registry.ts";

let root: string;
let file: string;
const seed = [{ id: "fern", tasks: [{ threadId: "bud" }, { threadId: "leaf" }] }, { id: "mint" }];
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "registry-"));
  file = join(root, "bots.json");
  writeFileSync(file, JSON.stringify(seed, null, 2));
  vi.stubEnv("SAGAX_REGISTRY_STORAGE", "sqlite");
});
afterEach(() => {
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
