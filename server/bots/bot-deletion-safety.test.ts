// #5949, review of #5958: bot-deletions.json is read back and acted on with no
// one asking, 30 seconds after a start, and its ids name folders that are
// removed whole. A damaged, edited or restored file must never make the
// server delete more than the bot it names: an entry with any id not in the
// store's form (lower case) is dropped and counted in one line, ids are
// compared without regard to case (one folder for both on macOS and Windows),
// a file over its cap is left alone, and every helper that deletes by a bot or
// conversation id refuses one that could name a parent.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

import { browserSessionId } from "../browser/browser-engine.ts";
import { DATA_DIR, EVENTS_DIR, NATIVE_DIR } from "../config.ts";
import type { ModelSelection } from "../contracts.ts";
import { journalFile } from "../memory/memory-journal.ts";
import * as mdb from "../messages/message-db.ts";
import { Store, type BotRecord, type StoreChange } from "../store.ts";
import { UnsafeIdPathError } from "../store-id.ts";
import { buildPerBotLocalVmTarget } from "../computer/per-bot-local-vm.ts";
import { workspaceDir, WORKSPACES_DIR } from "../workspace/workspace.ts";
import { clearPendingBotDeletion, eraseRemovedBot, eraseRemovedBotNow, notePendingBotDeletion, PENDING_FILE_CAP, pendingBotDeletions, resumeBotDeletions } from "./bot-deletion.ts";
import { setOverflowBotDeletion } from "./bot-deletion-overflow.ts";
import { botFolder, BOTS_DIR, removeBotFolder } from "./bot-folder.ts";

vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  return { ...fs, readFileSync: vi.fn(fs.readFileSync) };
});

const selection = (): ModelSelection => ({ instanceId: "claude", model: "claude-sonnet-5" });
const HOSTILE_IDS = ["", ".", "..", "a/b", "../keep", "/abs", "a\\b", "a\0b"];
/** What was said about bot-deletions.json. */
const fileLines = (warn: MockInstance<typeof console.warn>) => warn.mock.calls.map((call) => String(call[0])).filter((line) => line.includes("bot-deletions.json"));

/** A file in each place a bot's deletion removes from, and at the top of the data folder. */
function sentinel(path: string): string {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, "keep\n");
  return path;
}

describe("bot deletion: only what the bot owns, whatever the file says (#5949)", () => {
  let outside: string;
  let warn: MockInstance<typeof console.warn>;
  beforeEach(() => {
    mdb.closeMessageDb();
    rmSync(DATA_DIR, { recursive: true, force: true });
    mkdirSync(DATA_DIR, { recursive: true });
    outside = mkdtempSync(join(tmpdir(), "outside-data-"));
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(outside, { recursive: true, force: true });
  });

  it.each(["unreadable", "oversized"])("preserves a %s pending journal before a new deletion", (kind) => {
    const file = join(DATA_DIR, "bot-deletions.json");
    const original = kind === "oversized" ? "[]".padEnd(PENDING_FILE_CAP + 1) : '[{"botId":"interrupted"';
    writeFileSync(file, original);
    notePendingBotDeletion("next", ["next-thread"]);
    const copies = readdirSync(DATA_DIR).filter((name) => name.endsWith(".unusable"));
    expect(copies).toHaveLength(1);
    expect(readFileSync(join(DATA_DIR, copies[0]!), "utf8")).toBe(original);
    expect(fileLines(warn)).toEqual([expect.stringContaining(copies[0]!)]);
    expect(pendingBotDeletions()).toEqual([{ botId: "next", threadIds: ["next-thread"] }]);
    clearPendingBotDeletion("next");
    expect(existsSync(file)).toBe(false);
    expect(existsSync(join(DATA_DIR, copies[0]!))).toBe(true);
  });

  it("preserves an oversized legacy journal when clearing a completed mark", () => {
    const file = join(DATA_DIR, "bot-deletions.json");
    const original = JSON.stringify([{ botId: "completed", threadIds: ["thread"] }]).padEnd(PENDING_FILE_CAP + 1);
    writeFileSync(file, original);
    clearPendingBotDeletion("completed");
    expect(existsSync(file)).toBe(false);
    const copy = readdirSync(DATA_DIR).find((name) => name.endsWith(".unusable"));
    expect(readFileSync(join(DATA_DIR, copy!), "utf8")).toBe(original);
    expect(pendingBotDeletions()).toEqual([]);
  });

  it("resumes a mark beyond the JSON cap and clears only the intended bot", async () => {
    const ids = Array.from({ length: 100_000 }, (_, i) => "conversation-0123456789abcdef0123456789abcdef-" + i);
    notePendingBotDeletion("waiting", ["keep"]);
    const session = browserSessionId("large", "guest");
    const audience = { principals: ["ada"], visibility: "admins" } as const;
    const savedAudience = { ...audience, principals: [...audience.principals] };
    notePendingBotDeletion("large", ids, session, savedAudience);
    expect(readFileSync(join(DATA_DIR, "bot-deletions.json")).length).toBeLessThanOrEqual(PENDING_FILE_CAP);
    expect(pendingBotDeletions().find((entry) => entry.botId === "large")).toEqual({ botId: "large", threadIds: ids, temporaryBrowser: session, audience });
    notePendingBotDeletion("next", ["next-thread"]);
    clearPendingBotDeletion("large");
    expect(pendingBotDeletions()).toEqual([{ botId: "waiting", threadIds: ["keep"] }, { botId: "next", threadIds: ["next-thread"] }]);
    notePendingBotDeletion("large", ids, undefined, savedAudience);
    const erased: string[] = [];
    const completed = vi.fn();
    expect(await resumeBotDeletions(() => ["waiting", "next"], () => [ids[0]!], (batch) => {
      for (const id of batch) erased.push(id);
    }, completed)).toBe(1);
    expect(erased).toEqual(ids.slice(1));
    expect(completed.mock.calls).toEqual([["large", audience]]);
    expect(pendingBotDeletions()).toEqual([]);
  });

  it("resumes private desktop cleanup only for the bot missing from the roster", async () => {
    const store = new Store(selection);
    const live = store.createBot({ name: "Live" });
    const desktop = (id: string) => buildPerBotLocalVmTarget(id, "test").workspaceDir;
    const gone = sentinel(join(desktop("gone"), ".browser-profiles", "state"));
    const keep = [desktop(live.id), join(DATA_DIR, "vm-home"), join(DATA_DIR, "vm-homes", "pool-0")]
      .map((dir) => sentinel(join(dir, "notes.txt")));
    notePendingBotDeletion(live.id, []);
    notePendingBotDeletion("gone", []);

    expect(await new Store(selection).resumeBotDeletions()).toBe(1);
    expect(existsSync(gone)).toBe(false);
    for (const path of keep) expect(existsSync(path)).toBe(true);
    expect(pendingBotDeletions()).toEqual([]);
  });

  it("runs deletion listeners before finishing a legacy mark for a removed bot", async () => {
    const store = new Store(selection);
    notePendingBotDeletion("gone", ["gone-thread"]);
    const events: StoreChange[] = [];
    store.onChange((change) => events.push(change));
    let eventsAtFinish: StoreChange[] = [];
    const finish = vi.fn(async () => { eventsAtFinish = events.slice(); });

    expect(await store.resumeBotDeletions(finish)).toBe(1);
    expect(finish).toHaveBeenCalledExactlyOnceWith("gone");
    expect(eventsAtFinish[0]).toEqual({ type: "bot.deleted", botId: "gone", resumed: true });
    expect(eventsAtFinish).not.toContainEqual({ type: "bot.erased", botId: "gone" });
    expect(events.at(-1)).toEqual({ type: "bot.erased", botId: "gone" });
    expect(await store.resumeBotDeletions(finish)).toBe(0);
  });

  it("resumes overflow threads and resources when the browser row is invalid", async () => {
    const audience = { principals: ["ada"], visibility: "admins" } as const;
    const savedAudience = { ...audience, principals: [...audience.principals] };
    setOverflowBotDeletion("gone", ["gone-thread"], browserSessionId("gone", "guest"), savedAudience);
    const db = new DatabaseSync(join(DATA_DIR, "bot-deletions.sqlite"));
    try { db.prepare("UPDATE pending_browsers SET session = ? WHERE bot = ?").run("named-profile", "gone"); }
    finally { db.close(); }

    const erase = vi.fn();
    const finish = vi.fn();
    const erased = vi.fn();
    expect(await resumeBotDeletions(() => [], () => [], erase, erased, finish)).toBe(1);
    expect(erase).toHaveBeenCalledExactlyOnceWith(["gone-thread"], expect.any(Map));
    expect(finish).toHaveBeenCalledExactlyOnceWith("gone");
    expect(erased).toHaveBeenCalledExactlyOnceWith("gone", audience);
    expect(pendingBotDeletions()).toEqual([]);
  });

  it("acts on no entry with an id of the wrong shape, nor for a bot, room or conversation that is there", async () => {
    const store = new Store(selection);
    const live = store.createBot({ name: "Live" });
    const gone = store.createBot({ name: "Gone" });
    const room = store.createGroup("Planning", [live.id], false, "Agents");
    store.appendMessage(room.threadId, { role: "user", kind: "text", text: "the room's own line" } as never);
    const keep = [
      sentinel(join(DATA_DIR, "keep.txt")),
      sentinel(join(DATA_DIR, "keep.ndjson")),
      sentinel(join(EVENTS_DIR, "keep.ndjson")),
      sentinel(join(workspaceDir(live.id), "notes.md")),
      sentinel(join(botFolder(live.id), "keep.txt")),
      sentinel(join(DATA_DIR, "skill-state", live.id, "keep.json")),
      sentinel(journalFile(live.id)),
      sentinel(join(WORKSPACES_DIR, "fine-id", "keep.txt")),
      sentinel(join(WORKSPACES_DIR, room.id, "keep.txt")),
      sentinel(join(outside, "keep.txt")),
    ];
    const goneFile = sentinel(join(workspaceDir(gone.id), "notes.md"));
    const liveLines = store.messagesFor(live.threadId).length;
    const roomLines = store.messagesFor(room.threadId).length;
    expect(liveLines).toBeGreaterThan(0);
    expect(roomLines).toBeGreaterThan(0);
    expect(store.messagesFor(gone.threadId).length).toBeGreaterThan(0);
    // the gone bot left bots.json, then the process stopped before its erasure
    const internals = store as unknown as { bots: BotRecord[]; saveBots(bots?: BotRecord[]): void; nameConversations(ids: readonly string[]): void };
    const written = internals.bots.filter((bot) => bot.id !== gone.id);
    internals.nameConversations((gone.tasks ?? []).map((task) => task.threadId));
    internals.saveBots(written);

    const entries: unknown[] = [
      { botId: "", threadIds: [] },
      { botId: "..", threadIds: [live.threadId] },
      { botId: ".", threadIds: [] },
      { botId: outside, threadIds: [] },
      { botId: `x/../../${live.id}`, threadIds: [] },
      { botId: "a/b", threadIds: [] },
      { botId: "x".repeat(5_000), threadIds: [] },
      { botId: 42, threadIds: [] },
      { threadIds: [] },
      null,
      "an entry that is a string",
      { botId: "fine-id", threadIds: ["../keep"] },
      { botId: "fine-id", threadIds: [""] },
      { botId: "fine-id", threadIds: [7] },
      { botId: "fine-id", threadIds: "../keep" },
      { botId: "fine-id", threadIds: [], also: "../keep" },
      // a bot and a room that are there: their mark goes, nothing of them does
      { botId: live.id, threadIds: [live.threadId] },
      { botId: room.id, threadIds: [room.threadId] },
      // the bot that is gone, with a repeated id and conversations a bot and a room hold
      { botId: gone.id, threadIds: [gone.threadId, gone.threadId, live.threadId, room.threadId] },
      // a second entry for the same bot
      { botId: gone.id, threadIds: [live.threadId, room.threadId] },
    ];
    writeFileSync(join(DATA_DIR, "bot-deletions.json"), JSON.stringify(entries));

    const restarted = new Store(selection);
    expect(restarted.bot(gone.id)).toBeNull();
    expect(await restarted.resumeBotDeletions()).toBe(1);

    for (const path of keep) expect(existsSync(path), path).toBe(true);
    expect(restarted.messagesFor(live.threadId)).toHaveLength(liveLines);
    expect(restarted.messagesFor(room.threadId)).toHaveLength(roomLines);
    expect(restarted.bot(live.id)).not.toBeNull();
    expect(restarted.group(room.id)).toBeTruthy();
    // what the gone bot owned went
    expect(restarted.messagesFor(gone.threadId)).toEqual([]);
    expect(existsSync(goneFile)).toBe(false);
    expect(existsSync(WORKSPACES_DIR)).toBe(true);
    expect(existsSync(BOTS_DIR)).toBe(true);
    expect(pendingBotDeletions()).toEqual([]);
    // one line counts the dropped entries, never their ids
    const dropped = fileLines(warn);
    expect(dropped).toEqual([expect.stringContaining("17 of 20 entries dropped")]);
    expect(dropped[0]).not.toContain(outside);
    // dropped from the file: a second pass has nothing to say
    expect(await new Store(selection).resumeBotDeletions()).toBe(0);
    expect(fileLines(warn)).toHaveLength(1);
  });

  it("acts on no entry naming a live bot or its conversation in capitals, nor on a bot whose own ids are in capitals", async () => {
    const store = new Store(selection);
    const live = store.createBot({ name: "Live" });
    const shouting = store.createBot({ name: "Shouting" });
    const gone = store.createBot({ name: "Gone" });
    // bots.json edited by hand: one bot's ids in capitals, and the gone bot left it before a stop
    const internals = store as unknown as { bots: BotRecord[]; saveBots(bots?: BotRecord[]): void; nameConversations(ids: readonly string[]): void };
    const upper = { id: shouting.id.toUpperCase(), threadId: shouting.threadId.toUpperCase() };
    const written = internals.bots.filter((bot) => bot.id !== gone.id).map((bot) => bot.id !== shouting.id ? bot
      : { ...bot, ...upper, tasks: bot.tasks!.map((task) => ({ ...task, threadId: upper.threadId })) });
    internals.nameConversations([
      ...(shouting.tasks ?? []).map((task) => task.threadId),
      upper.threadId,
      ...(gone.tasks ?? []).map((task) => task.threadId),
    ]);
    internals.saveBots(written);
    // where a file system that ignores case has the files of each (seven paths a bot and its conversation keep)
    const ownPaths = (botId: string, threadId: string) => [
      sentinel(join(workspaceDir(botId), "notes.md")),
      sentinel(join(botFolder(botId), "keep.txt")),
      sentinel(join(DATA_DIR, "skill-state", botId, "keep.json")),
      sentinel(journalFile(botId)),
      sentinel(join(EVENTS_DIR, `${threadId}.ndjson`)),
      sentinel(join(NATIVE_DIR, `${threadId}.ndjson`)),
      sentinel(join(DATA_DIR, `messages-${threadId}.json`)),
    ];
    const keep = [...ownPaths(live.id, live.threadId), ...ownPaths(upper.id, upper.threadId)];
    const liveLines = store.messagesFor(live.threadId).length;
    expect(liveLines).toBeGreaterThan(0);
    writeFileSync(join(DATA_DIR, "bot-deletions.json"), JSON.stringify([
      // the review's case: a live bot's id and its conversation's, in capitals
      { botId: live.id.toUpperCase(), threadIds: [live.threadId.toUpperCase()] },
      // a mark in the store's form for the bot whose record is in capitals
      { botId: shouting.id, threadIds: [shouting.threadId] },
      // the gone bot, listing that bot's conversation in the store's form
      { botId: gone.id, threadIds: [gone.threadId, shouting.threadId] },
    ]));

    const restarted = new Store(selection);
    expect(restarted.bot(upper.id)).not.toBeNull();
    const erase = vi.spyOn(restarted as unknown as { deleteThreadRecords(threadIds: readonly string[]): void }, "deleteThreadRecords");
    // only the gone bot is finished, with its own conversation only
    expect(await restarted.resumeBotDeletions()).toBe(1);
    expect(erase.mock.calls.flatMap(([threadIds]) => threadIds)).toEqual([gone.threadId]);
    for (const path of keep) expect(existsSync(path), path).toBe(true);
    expect(restarted.messagesFor(live.threadId)).toHaveLength(liveLines);
    expect(restarted.bot(live.id)).not.toBeNull();
    expect(restarted.messagesFor(gone.threadId)).toEqual([]);
    expect(pendingBotDeletions()).toEqual([]);
    expect(fileLines(warn)).toEqual([expect.stringContaining("1 of 3 entries dropped (1: a bot id that is not a store id)")]);
  });

  it("reads a large journal once, skips reading over its cap, and counts what it drops in one line", async () => {
    const file = join(DATA_DIR, "bot-deletions.json");
    // 40,000 marks, as many bots
    writeFileSync(file, JSON.stringify(Array.from({ length: 40_000 }, (_, i) => ({ botId: `gone-${i}`, threadIds: [`t-${i}`] }))));
    const reads = vi.mocked(readFileSync);
    reads.mockClear();
    expect(pendingBotDeletions()).toHaveLength(40_000);
    expect(reads.mock.calls).toEqual([[file, "utf8"]]);

    // a file over the cap: left as it is, said once, nothing resumed from it
    const big = JSON.stringify([{ botId: "gone-a", threadIds: ["ta-1"] }]).padEnd(PENDING_FILE_CAP + 1, " ");
    writeFileSync(file, big);
    const erase = vi.fn();
    reads.mockClear();
    expect(pendingBotDeletions()).toEqual([]);
    expect(await resumeBotDeletions(() => [], () => [], erase, () => {})).toBe(0);
    expect(reads).not.toHaveBeenCalled();
    expect(erase).not.toHaveBeenCalled();
    expect(readFileSync(file, "utf8")).toBe(big);
    expect(fileLines(warn)).toEqual([expect.stringContaining("over 4 MiB")]);

    // 100,000 entries dropped: one line
    writeFileSync(file, JSON.stringify(Array.from({ length: 100_000 }, (_, i) => i % 2 ? null : { botId: `../b-${i}`, threadIds: [] })));
    expect(pendingBotDeletions()).toEqual([]);
    expect(fileLines(warn)).toHaveLength(2);
    expect(fileLines(warn)[1]).toContain("100000 of 100000 entries dropped (50000: a bot id that is not a store id; 50000: not an entry)");
    expect(existsSync(file)).toBe(false);
  });

  it("refuses, in every helper that deletes by id, an id that could name a parent folder", async () => {
    const store = new Store(selection);
    const live = store.createBot({ name: "Live" });
    const keep = [
      sentinel(join(DATA_DIR, "keep.txt")),
      sentinel(join(DATA_DIR, "keep.ndjson")),
      sentinel(join(workspaceDir(live.id), "notes.md")),
      sentinel(join(botFolder(live.id), "keep.txt")),
      sentinel(join(DATA_DIR, "skill-state", live.id, "keep.json")),
    ];
    const erase = vi.fn();
    for (const id of HOSTILE_IDS) {
      expect(() => removeBotFolder(id)).toThrow(UnsafeIdPathError);
      expect(() => eraseRemovedBotNow(id, [], erase)).toThrow(UnsafeIdPathError);
      await expect(eraseRemovedBot(id, [], erase)).rejects.toThrow(UnsafeIdPathError);
      // a fine bot id with such a conversation id: refused before anything goes
      expect(() => eraseRemovedBotNow("fine-id", [live.threadId, id], erase)).toThrow(UnsafeIdPathError);
      await expect(eraseRemovedBot("fine-id", [live.threadId, id], erase)).rejects.toThrow(UnsafeIdPathError);
      expect(() => mdb.deleteThreads([live.threadId, id])).toThrow(UnsafeIdPathError);
    }
    expect(erase).not.toHaveBeenCalled();
    for (const path of keep) expect(existsSync(path), path).toBe(true);
    expect(store.messagesFor(live.threadId).length).toBeGreaterThan(0);
  });

  it("refuses whole a bot whose record names an id not in the store's form: still listed, nothing removed, the id named", () => {
    const store = new Store(selection);
    const internals = store as unknown as { bots: BotRecord[]; saveBots(): void; nameConversations(ids: readonly string[]): void };
    // bots.json edited by hand: a conversation id that could name a parent, one in capitals; a bot id in capitals
    for (const [field, odd] of [["threadId", "../keep"], ["threadId", "Upper-Case"], ["id", "UPPER-BOT"]] as const) {
      const bot = store.createBot({ name: `Odd ${odd}` });
      const record = internals.bots.find((candidate) => candidate.id === bot.id)!;
      if (field === "id") record.id = odd;
      else {
        record.tasks!.push({ ...bot.tasks![0]!, threadId: odd });
        internals.nameConversations([odd]);
      }
      internals.saveBots();
      const own = sentinel(join(workspaceDir(record.id), "notes.md"));
      const lines = store.messagesFor(bot.threadId).length;
      expect(lines).toBeGreaterThan(0);
      const named = field === "id" ? `Bot ${JSON.stringify(odd)} was not deleted` : `its conversation id ${JSON.stringify(odd)}`;
      expect(() => store.deleteBot(record.id)).toThrow(named);
      expect(() => store.deleteBotInSlices(record.id)).toThrow(named);
      // still listed, now and after a start; no mark; nothing of it removed
      expect(store.bot(record.id)).not.toBeNull();
      expect(new Store(selection).bot(record.id)).not.toBeNull();
      expect(existsSync(join(DATA_DIR, "bot-deletions.json"))).toBe(false);
      expect(existsSync(own)).toBe(true);
      expect(store.messagesFor(bot.threadId)).toHaveLength(lines);
    }
  });

  it("goes on with the next entry when one fails, with one line for the one that failed", async () => {
    notePendingBotDeletion("gone-a", ["ta-1", "ta-2"]);
    notePendingBotDeletion("gone-b", ["tb-1"]);
    const told: string[] = [];
    let clock = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    let fail = true;
    const erase = vi.fn((threadIds: string[]) => {
      if (fail && threadIds.includes("ta-1")) throw new Error("the disk went away");
    });
    const sweep = () => resumeBotDeletions(() => [], () => [], erase, (botId) => told.push(botId));
    const finished = await sweep();
    expect(finished).toBe(1);
    expect(told).toEqual(["gone-b"]);
    const lines = warn.mock.calls.map((call) => String(call[0])).filter((line) => line.includes("interrupted deletion"));
    expect(lines).toEqual([expect.stringContaining("gone-a")]);
    expect(lines[0]).toContain("the disk went away");
    expect(pendingBotDeletions()).toEqual([{ botId: "gone-a", threadIds: ["ta-1", "ta-2"] }]);
    const tries = () => erase.mock.calls.filter(([ids]) => ids.includes("ta-1")).length;
    clock += 5 * 60_000;
    expect(await sweep()).toBe(0);
    expect(tries()).toBe(1);
    clock += 5 * 60_000;
    expect(await sweep()).toBe(0);
    expect(tries()).toBe(2);
    expect(warn.mock.calls.filter(([line]) => String(line).includes("interrupted deletion"))).toHaveLength(1);
    fail = false;
    clock += 10 * 60_000;
    expect(await sweep()).toBe(0);
    clock += 10 * 60_000;
    expect(await sweep()).toBe(1);
    expect(told).toEqual(["gone-b", "gone-a"]);
  });
});
