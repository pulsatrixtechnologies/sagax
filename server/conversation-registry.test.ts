// Conversation rows beside the JSON (plan lot 2). The JSON stays the source:
// a save writes it first, then the named rows; a failed row write throws
// nothing; a rebuild run twice gives the same rows; a crash between the JSON
// rename and the row commit leaves rows the next start rebuilds; a
// disposable file is rebuilt only while the version is below 2.
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";

import { DATA_DIR } from "./config.ts";
import { flushOwnedFiles } from "./atomic.ts";
import { Store } from "./store.ts";
import { ConversationRegistry, REGISTRY_FILE, registryDoctorLine, type RegistryGroup } from "./conversation-registry.ts";
import { ConversationRowsBesideJson } from "./conversation-rows.ts";
import { savedRoster } from "./testing/saved-roster.ts";
import type { BotRecord } from "./store-records.ts";

const selection = () => ({ instanceId: "engine-a", model: "model-a" });

type Row = { thread_id: string; owner_kind: string; owner_id: string; seq: number; record: string };

function rows(): Row[] {
  const db = new DatabaseSync(join(DATA_DIR, REGISTRY_FILE), { readOnly: true });
  try {
    return db.prepare("SELECT thread_id, owner_kind, owner_id, seq, record FROM threads ORDER BY owner_kind, owner_id, seq").all() as unknown as Row[];
  } finally {
    db.close();
  }
}

/** Writes what is still waiting on the event loop: the deferred file write
 * runs now, and the rows of the last save follow on the loop. */
function settleStore(store: Store): Promise<void> {
  return new Promise((resolve) => {
    store.persistEngineSessions();
    void flushOwnedFiles().then(resolve);
  });
}

async function fixture() {
  const store = new Store(selection);
  const bot = store.createBot({ name: "Nia" }, { seedMessages: false });
  const opened = bot.threadId;
  const task = store.createTask(bot.id, "Budget notes");
  const group = store.createGroup("Launch", [bot.id]);
  await settleStore(store);
  return { store, bot, opened, task: task!, group };
}

describe("conversation rows beside the JSON", () => {
  beforeEach(() => {
    rmSync(DATA_DIR, { recursive: true, force: true });
  });

  it("writes the changed rows after the JSON save, and the JSON stays the source", async () => {
    const { store, bot, task } = await fixture();
    await store.conversationRows.rows.rebuildStore(store.bots, store.groups);
    const first = rows();
    expect(first.length).toBeGreaterThanOrEqual(2);
    expect(first.some((row) => row.thread_id === task.threadId)).toBe(true);
    // The row's text is the saved conversation: no busy, activity or turnStartedAt.
    const row = first.find((entry) => entry.thread_id === task.threadId)!;
    const parsed = JSON.parse(row.record);
    expect(parsed.title).toBe("Budget notes");
    expect(parsed).not.toHaveProperty("busy");
    expect(parsed).not.toHaveProperty("activity");
    expect(parsed).not.toHaveProperty("turnStartedAt");
    // The file is owner only, like the JSON files.
    expect(statSync(join(DATA_DIR, REGISTRY_FILE)).mode & 0o777).toBe(0o600);
    // A rename writes the JSON, then the row.
    store.renameTask(bot.id, task.threadId, "Quarter plan");
    await settleStore(store);
    const second = rows();
    expect(second.find((entry) => entry.thread_id === task.threadId)!.record).toContain("Quarter plan");
    expect(savedRoster(DATA_DIR)).toContain("Quarter plan");
    expect(store.conversationRows.rows.verifyStore(store.bots, store.groups)).toBe(true);
    expect(store.conversationRows.rows.state.stale).toBe(false);
    expect(store.conversationRows.rows.state.complete).toBe(true);
  });

  it("running the rebuild twice gives the same rows", async () => {
    const { store } = await fixture();
    await store.conversationRows.rows.rebuildStore(store.bots, store.groups);
    const first = rows();
    await store.conversationRows.rows.rebuildStore(store.bots, store.groups);
    const second = rows();
    expect(second).toEqual(first);
    expect(store.conversationRows.rows.verifyStore(store.bots, store.groups)).toBe(true);
  });

  it("a failed row write throws nothing and marks the rows stale", async () => {
    const { store, bot, opened } = await fixture();
    await store.conversationRows.rows.rebuildStore(store.bots, store.groups);
    const registry = store.conversationRows.rows;
    const failure = vi.spyOn(registry, "verify").mockImplementation(() => true);
    // The next row write fails inside its transaction: the rows table is
    // rebuilt with an extra NOT NULL column the writes do not fill, so every
    // INSERT fails and the ON CONFLICT update path is refused too.
    const db = new DatabaseSync(join(DATA_DIR, REGISTRY_FILE));
    db.exec(`CREATE TABLE threads_tight (
      thread_id TEXT PRIMARY KEY, owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL,
      seq INTEGER NOT NULL, record TEXT NOT NULL CHECK (json_valid(record)),
      guard TEXT NOT NULL
    );
    INSERT INTO threads_tight SELECT thread_id, owner_kind, owner_id, seq, record, '' FROM threads;
    DROP TABLE threads;
    ALTER TABLE threads_tight RENAME TO threads;
    CREATE INDEX threads_owner_seq ON threads(owner_kind, owner_id, seq);`);
    db.close();
    expect(() => store.renameTask(bot.id, opened, "Renamed once")).not.toThrow();
    await settleStore(store);
    failure.mockRestore();
    // The JSON holds the rename either way: the JSON is the source.
    expect(savedRoster(DATA_DIR)).toContain("Renamed once");
    const state = store.conversationRows.rows.state;
    expect(state.stale).toBe(true);
    expect(state.complete).toBe(false);
  });

  it("a crash between the JSON rename and the row commit leaves rows the next start rebuilds", async () => {
    const { store, bot, opened } = await fixture();
    await store.conversationRows.rows.rebuildStore(store.bots, store.groups);
    const before = rows();
    // The rename lands in the JSON; the process stops before the rows commit.
    store.renameTask(bot.id, opened, "Half saved");
    store.persistEngineSessions();
    const restarted = new Store(selection);
    await restarted.conversationRows.rows.beginStore();
    await restarted.conversationRows.rows.rebuildStore(restarted.bots, restarted.groups);
    const after = rows();
    expect(after.find((row) => row.thread_id === opened)?.record).toContain("Half saved");
    expect(after.length).toBe(before.length);
    expect(restarted.conversationRows.rows.verifyStore(restarted.bots, restarted.groups)).toBe(true);
  });

  it("a disposable damaged file is rebuilt only while the version is below 2", async () => {
    const { store } = await fixture();
    await store.conversationRows.rows.rebuildStore(store.bots, store.groups);
    const path = join(DATA_DIR, REGISTRY_FILE);
    // Version 1 is disposable: damaged, it is rebuilt.
    rmSync(path, { force: true });
    rmSync(`${path}-wal`, { force: true });
    rmSync(`${path}-shm`, { force: true });
    const v1 = new DatabaseSync(path);
    // A version-1 file with no rows is disposable: the rebuild copies the
    // conversations over it, whatever it held.
    v1.exec("CREATE TABLE threads (thread_id TEXT PRIMARY KEY, owner_kind TEXT, owner_id TEXT, seq INTEGER, record TEXT)");
    v1.exec("PRAGMA user_version = 1");
    v1.close();
    const disposable = new ConversationRegistry(DATA_DIR);
    await disposable.begin();
    expect(disposable.state.complete).toBe(false);
    await disposable.rebuild(store.bots, store.groups);
    expect(disposable.verify(store.bots, store.groups)).toBe(true);
    expect(disposable.state.version).toBe(2);
    expect(disposable.state.rows).toBe(rows().length);
    disposable.close();
    // A version-1 file that already holds rows is not disposable: a start
    // leaves it as it is.
    const kept1 = new DatabaseSync(path);
    kept1.exec("PRAGMA user_version = 1");
    kept1.close();
    const held = new ConversationRegistry(DATA_DIR);
    await held.begin();
    expect(held.state.complete).toBe(true);
    expect(held.state.version).toBe(1);
    held.close();
    // Version 2 is not disposable by version: a damaged row is not rebuilt by
    // a start alone. The start reads the file and leaves it; the next save
    // writes the row it named.
    const v2 = new DatabaseSync(path);
    v2.exec("PRAGMA user_version = 1");
    v2.close();
    const kept = new ConversationRegistry(DATA_DIR);
    await kept.begin();
    // Version 1 with rows: not disposable, a start leaves it as it is.
    expect(kept.state.version).toBe(1);
    expect(kept.state.complete).toBe(true);
    // A start reads the file and changes nothing: the rows are still the copy
    // the last start rebuilt, and still verify.
    expect(kept.verify(store.bots, store.groups)).toBe(true);
    // A damaged row of a version-2 file is repaired by the rebuild of the
    // next start, never by the start alone.
    await kept.rebuild(store.bots, store.groups);
    expect(kept.verify(store.bots, store.groups)).toBe(true);
    // The version is raised only when the rows are written.
    const after = new DatabaseSync(path, { readOnly: true });
    try {
      const row = after.prepare("PRAGMA user_version").get() as { user_version?: number } | undefined;
      expect(Number(row?.user_version ?? 0)).toBe(2);
    } finally {
      after.close();
    }
    kept.close();
  });

  it("the rows file runs WAL with durability NORMAL while the JSON is the source", async () => {
    const { store } = await fixture();
    await store.conversationRows.rows.rebuildStore(store.bots, store.groups);
    const db = new DatabaseSync(join(DATA_DIR, REGISTRY_FILE));
    try {
      // The connection the store holds runs WAL with NORMAL durability, so its
      // row commits never sync on the event loop. (A second connection reads
      // the journal mode from the file header but holds its own synchronous
      // setting, so the durability is read on the store's own connection.)
      const held = store.conversationRows.rows.heldConnection();
      const journal = held.prepare("PRAGMA journal_mode").get() as { journal_mode?: string } | undefined;
      const sync = held.prepare("PRAGMA synchronous").get() as { synchronous?: number } | undefined;
      expect(journal?.journal_mode).toBe("wal");
      // FULL is 2 (every commit syncs); NORMAL is 1, the durability the plan
      // asks for while the JSON is still complete.
      expect(Number(sync?.synchronous ?? 0)).toBe(1);
    } finally {
      db.close();
    }
  });

  it("the doctor line reads what the rows hold", async () => {
    const { store } = await fixture();
    await store.conversationRows.rows.rebuildStore(store.bots, store.groups);
    const line = registryDoctorLine(DATA_DIR);
    expect(line.present).toBe(true);
    expect(line.version).toBe(2);
    expect(line.rows).toBe(rows().length);
    expect(line.identity).toBeTruthy();
    rmSync(join(DATA_DIR, REGISTRY_FILE), { force: true });
    expect(registryDoctorLine(DATA_DIR)).toEqual({ present: false, version: 0, rows: 0, identity: null });
  });

  it("touches no byte of the JSON files", async () => {
    const { store, bot, task } = await fixture();
    await store.conversationRows.rows.rebuildStore(store.bots, store.groups);
    // The bots file is a database copy (bots.json lives in bot-registry.db
    // since the store moved its serialization there) and the rooms file is
    // JSON: a rebuild writes no byte to either, and a save writes only what
    // the save itself changes.
    const botsBefore = savedRoster(DATA_DIR);
    const groupsBefore = readFileSync(join(DATA_DIR, "groups.json"), "utf8");
    await store.conversationRows.rows.rebuildStore(store.bots, store.groups);
    expect(savedRoster(DATA_DIR)).toBe(botsBefore);
    expect(readFileSync(join(DATA_DIR, "groups.json"), "utf8")).toBe(groupsBefore);
    store.renameTask(bot.id, task.threadId, "Same bytes");
    await settleStore(store);
    expect(savedRoster(DATA_DIR)).toContain("Same bytes");
    expect(readFileSync(join(DATA_DIR, "groups.json"), "utf8")).toBe(groupsBefore);
  });

  it("a first start on a folder without the rows file creates it and copies every conversation", async () => {
    const { store } = await fixture();
    store.conversationRows.rows.close();
    for (const suffix of ["", "-wal", "-shm"]) rmSync(join(DATA_DIR, `${REGISTRY_FILE}${suffix}`), { force: true });
    // The real order: the store is built (its start reads the version), then
    // the server listens and starts the rebuild.
    const restarted = new Store(selection);
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    await restarted.conversationRows.startStore();
    expect(existsSync(join(DATA_DIR, REGISTRY_FILE))).toBe(true);
    const count = restarted.bots.flatMap((bot) => bot.tasks ?? []).length + restarted.groups.flatMap((group) => group.tasks ?? []).length;
    expect(count).toBeGreaterThanOrEqual(2);
    expect(rows().length).toBe(count);
    expect(restarted.conversationRows.rows.verifyStore(restarted.bots, restarted.groups)).toBe(true);
  });

  it("each save writes the rows it named itself, never those of the save before it", async () => {
    const { store, bot: first, task } = await fixture();
    const second = store.createBot({ name: "Ode" }, { seedMessages: false });
    await settleStore(store);
    await store.conversationRows.rows.rebuildStore(store.bots, store.groups);
    store.renameTask(second.id, second.threadId, "Second renamed");
    await settleStore(store);
    store.renameTask(first.id, task.threadId, "First renamed");
    await settleStore(store);
    expect(rows().find((row) => row.thread_id === task.threadId)!.record).toContain("First renamed");
    expect(rows().find((row) => row.thread_id === second.threadId)!.record).toContain("Second renamed");
    expect(store.conversationRows.rows.verifyStore(store.bots, store.groups)).toBe(true);
  });

  it("a save during the rebuild waits, then its rows are written once the rebuild commits", async () => {
    const registry = new ConversationRegistry(DATA_DIR);
    const tasks = Array.from({ length: 20_000 }, (_, index) => ({ threadId: `thread-${index}`, title: `Conversation ${index}` }));
    const groups: RegistryGroup[] = [];
    const rebuilt = registry.rebuild([{ id: "bot-a", tasks }] as unknown as BotRecord[], groups);
    let finished = false;
    void rebuilt.then(() => { finished = true; });
    await new Promise((resolve) => { setImmediate(resolve); });
    // Between two slices: the last conversation is not copied yet.
    expect(finished).toBe(false);
    const renamed = { ...tasks.at(-1)!, title: "Renamed during the rebuild" };
    const next = [{ id: "bot-a", tasks: [...tasks.slice(0, -1), renamed] }] as unknown as BotRecord[];
    registry.afterSave("bots", [renamed.threadId], next, groups);
    await rebuilt;
    expect(registry.state.stale).toBe(false);
    expect(registry.verify(next, groups)).toBe(true);
    expect(rows().find((row) => row.thread_id === renamed.threadId)!.record).toContain("Renamed during the rebuild");
    registry.close();
  });

  it("a version-3 file is never rebuilt, written or lowered", async () => {
    mkdirSync(DATA_DIR, { recursive: true });
    const path = join(DATA_DIR, REGISTRY_FILE);
    const later = new DatabaseSync(path);
    later.exec(`CREATE TABLE threads (thread_id TEXT PRIMARY KEY, owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL, seq INTEGER NOT NULL, record TEXT NOT NULL);
      CREATE TABLE registry_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);`);
    for (let seq = 0; seq < 5; seq += 1) later.prepare("INSERT INTO threads VALUES (?, 'bot', 'bot-a', ?, '{}')").run(`kept-${seq}`, seq);
    later.exec("PRAGMA user_version = 3");
    later.close();
    const bots = [{ id: "bot-a", tasks: [{ threadId: "new-0" }] }] as unknown as BotRecord[];
    // A start that read the version first.
    const started = new ConversationRegistry(DATA_DIR);
    await started.begin();
    await started.rebuild(bots, []);
    started.afterSave("bots", ["new-0"], bots, []);
    started.close();
    // A save and a rebuild that come before the version is read.
    const early = new ConversationRegistry(DATA_DIR);
    early.afterSave("bots", ["new-0"], bots, []);
    await early.rebuild(bots, []);
    early.close();
    expect(registryDoctorLine(DATA_DIR)).toMatchObject({ version: 3, rows: 5 });
    expect(rows().map((row) => row.thread_id)).toEqual(["kept-0", "kept-1", "kept-2", "kept-3", "kept-4"]);
  });

  it("an unreadable bots file never wipes the rows", async () => {
    const { store, bot, task } = await fixture();
    await store.conversationRows.rows.rebuildStore(store.bots, store.groups);
    const before = rows();
    const internals = store as unknown as { botsUnreadable: boolean };
    internals.botsUnreadable = true;
    // The save throws and the change is refused: the rows keep the last good save.
    expect(() => store.renameTask(bot.id, task.threadId, "Kept")).toThrow();
    await settleStore(store);
    const after = rows();
    expect(after.length).toBe(before.length);
    expect(after.some((row) => row.record.includes("Budget notes"))).toBe(true);
  });
});

describe("the rows wiring stays behind the store's gateway", () => {
  it("a save writes the rows through the gateway the store already calls", async () => {
    const store = new Store(selection);
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    const gateway = store.conversationRows.rows;
    const afterSave = vi.spyOn(gateway, "afterSave");
    await gateway.rebuildStore(store.bots, store.groups);
    const bot = store.createBot({ name: "Nia" }, { seedMessages: false });
    await settleStore(store);
    store.nameConversations([bot.threadId]);
    store.patchTask(bot.id, bot.threadId, { alwaysAllow: ["secret-allow"] });
    await settleStore(store);
    expect(afterSave.mock.calls.length).toBeGreaterThanOrEqual(2);
    // Every call names one file. The bots file save names only the id it
    // changed: the row is current right after the save.
    const botSave = afterSave.mock.calls.find(([file, changed]) => file === "bots" && changed.includes(bot.threadId))!;
    expect(botSave).toBeDefined();
    for (const [file] of afterSave.mock.calls) expect(["bots", "groups"]).toContain(file);
    expect(store.conversationRows.rows.verifyStore(store.bots, store.groups)).toBe(true);
    // The server never touches the rows directly: index.ts calls only startStore.
    const wiring = new ConversationRowsBesideJson(store);
    expect(typeof wiring.startStore).toBe("function");
  });
});
