// What an older release and a broken index meet in a folder this release
// used (#8007): the marker in place of bots.json, never imported.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A release older than the index (pulsa-v0.8.204, store.ts:772) kept its
// bots in bots.json itself, read and written whole: the same Store, on that
// file layer.
const older = vi.hoisted(() => ({ release: false }));
vi.mock("./bot-registry.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./bot-registry.ts")>();
  const { OwnedFile } = await import("../atomic.ts");
  class LegacyRoster extends OwnedFile {
    loadBots() {
      const text = this.read();
      const bots: unknown = JSON.parse(text);
      if (!Array.isArray(bots)) throw new Error("bots.json must be an array");
      this.loaded(text);
      return bots;
    }
  }
  return { ...actual, botRegistry: (file: string) => older.release ? new LegacyRoster(file, { mode: 0o600 }) : actual.botRegistry(file) };
});

import { flushOwnedFilesSync } from "../atomic.ts";
import { DATA_DIR } from "../config.ts";
import { Store } from "../store.ts";
import { botRegistry, REGISTRY_DB, REGISTRY_FILES } from "./bot-registry.ts";
import { REGISTRY_MARKER_TEXT } from "./bot-registry-fence.ts";

const selection = () => ({ instanceId: "claude", model: "claude-sonnet-5" });
const BOTS_FILE = join(DATA_DIR, "bots.json");

/** The store's connection to the index closes when another owner takes the path over. */
function releaseIndex(): void {
  botRegistry(BOTS_FILE).close();
}

describe("the bot index fence (#8007)", () => {
  let logged: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    rmSync(DATA_DIR, { recursive: true, force: true });
    logged = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    older.release = false;
    logged.mockRestore();
  });

  it("an older release reads the marker as unreadable: no bots, no seed, no write", () => {
    older.release = true;
    const before = new Store(selection);
    const bot = before.createBot({ name: "Fern" }, { seedMessages: false });
    flushOwnedFilesSync();
    expect(Array.isArray(JSON.parse(readFileSync(BOTS_FILE, "utf8")))).toBe(true);

    older.release = false;
    const current = new Store(selection);
    expect(current.bot(bot.id)?.name).toBe("Fern");
    const later = current.createTask(bot.id)!;
    flushOwnedFilesSync();
    releaseIndex();
    const index = readFileSync(join(DATA_DIR, REGISTRY_DB));

    older.release = true;
    const old = new Store(selection);
    expect(old.bots).toEqual([]);
    expect(old.needsSeed()).toBe(false);
    expect(old.seedIfEmpty()).toBeNull();
    expect(() => old.createBot({ name: "Must not appear" })).toThrow(/Repair bots\.json/);
    flushOwnedFilesSync();
    expect(readFileSync(BOTS_FILE, "utf8")).toBe(REGISTRY_MARKER_TEXT);
    expect(readFileSync(join(DATA_DIR, REGISTRY_DB))).toEqual(index);
    expect(logged.mock.calls.flat().join("\n")).toMatch(/ignoring unreadable/);

    older.release = false;
    expect(new Store(selection).bot(bot.id)?.tasks?.map((task) => task.threadId)).toContain(later.threadId);
  });

  it.each(["missing", "empty"])("a %s index beside the marker leaves the bots unreadable and the folder untouched", (state) => {
    const first = new Store(selection);
    first.createBot({ name: "Fern" }, { seedMessages: false });
    flushOwnedFilesSync();
    releaseIndex();
    for (const name of REGISTRY_FILES) rmSync(join(DATA_DIR, name), { force: true });
    if (state === "empty") writeFileSync(join(DATA_DIR, REGISTRY_DB), "");

    const store = new Store(selection);
    expect(store.bots).toEqual([]);
    expect(store.needsSeed()).toBe(false);
    expect(store.seedIfEmpty()).toBeNull();
    expect(() => store.createBot({ name: "Must not appear" })).toThrow(/Repair bots\.json/);
    flushOwnedFilesSync();
    releaseIndex();
    expect(readFileSync(BOTS_FILE, "utf8")).toBe(REGISTRY_MARKER_TEXT);
    if (state === "empty") expect(readFileSync(join(DATA_DIR, REGISTRY_DB))).toHaveLength(0);
    else expect(existsSync(join(DATA_DIR, REGISTRY_DB))).toBe(false);
    for (const name of REGISTRY_FILES.slice(1)) expect(existsSync(join(DATA_DIR, name))).toBe(false);
    expect(logged.mock.calls.flat().join("\n")).toMatch(/ignoring unreadable .*missing or empty/);
  });
});
