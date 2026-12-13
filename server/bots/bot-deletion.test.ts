// #5949: deleting a bot with thousands of conversations held a server's event
// loop for minutes (172 s measured): health checks timed out and a
// health-gated deploy rolled back. The bot's conversations, with what the
// stores keep for each (messages, receipts, follow-ups, read positions,
// routine runs), now go a slice at a time; a stop in the middle is finished
// at the next start.
import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setImmediate as nextTurn } from "node:timers/promises";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ModelSelection } from "../contracts.ts";
import { browserSessionId } from "../browser/browser-engine.ts";
import { DATA_DIR } from "../config.ts";
import { dataEngine } from "../data/deps.ts";
import { dataScopeAudience, dataScopeFolder, dataScopeKey } from "../data/scope.ts";
import { DataSheetRegistry, SHEET_FILE } from "../data/sheet.ts";
import { createForgetTemporaryBrowser } from "../index-leaves/forgetTemporaryBrowser.ts";
import { createSweepTemporaryAgents } from "../index-leaves/sweepTemporaryAgents.ts";
import * as mdb from "../messages/message-db.ts";
import { routinesAfterThreadsDeleted } from "../routines/routine-threads-deleted.ts";
import { RoutineManager } from "../routines/routines.ts";
import { Store, type BotRecord, type StoreChange, type TaskRecord } from "../store.ts";
import { workspaceDir } from "../workspace/workspace.ts";
import { eraseInSlices, notePendingBotDeletion, pendingBotDeletions, SLICE_BUDGET_MS } from "./bot-deletion.ts";

const selection = (): ModelSelection => ({ instanceId: "claude", model: "claude-sonnet-5" });
const MAX_CONVERSATIONS_PER_TURN = 256;
const TURNS = 3;
const HISTORY_RECEIPTS = 150_000;
const FIXED_SLICE_COST_MS = 60;
const CONVERSATION_COST_MS = 0.125;

/** A helper bot and another bot with `threads` conversations each, as the
 * stores hold them: 2 lines per turn, a digest, its files and a hook receipt
 * per turn (keyed "<thread>:<turn>"), a read position, and for one in ten a
 * send_prompt receipt and a queued follow-up; a routine run for one in two
 * (the routine store keeps 2,000), each reporting into one of the first fifty
 * conversations of its bot. Around them, the receipts of 150,000 turns of
 * earlier conversations: a server with a long history. */
function bigBots(threads: number, sendHistory = 0) {
  const store = new Store(selection);
  const helper = store.createBot({ name: "Helper" }, { seedMessages: false });
  const other = store.createBot({ name: "Other" }, { seedMessages: false });
  const owners = [{ bot: helper, prefix: "h" }, { bot: other, prefix: "o" }];
  const internals = store as unknown as { bots: BotRecord[]; saveBots(): void; nameConversations(ids: readonly string[]): void };
  const named: string[] = [];
  for (const { bot, prefix } of owners) {
    const base = bot.tasks![0]!;
    const tasks: TaskRecord[] = [base];
    for (let i = 0; i < threads; i++) tasks.push({ ...base, threadId: `${prefix}-${i}`, title: `Send ${i}`, createdAt: 1, updatedAt: 1 });
    internals.bots.find((candidate) => candidate.id === bot.id)!.tasks = tasks;
    named.push(...tasks.map((task) => task.threadId));
  }
  internals.nameConversations(named);
  internals.saveBots();
  for (const { bot, prefix } of owners) {
    for (let i = 0; i < threads; i++) {
      const threadId = `${prefix}-${i}`;
      mdb.importThread(threadId, Array.from({ length: TURNS * 2 }, (_, n) => ({
        id: `${threadId}-m${n}`, role: n % 2 ? "bot" : "user", kind: "text", at: 1_700_000_000_000 + i * 10 + n,
        text: `line ${n} of ${threadId}: ${"words of the conversation ".repeat(8)}`,
      })) as never, `${threadId}-m${TURNS * 2 - 1}`);
      for (let turn = 0; turn < TURNS; turn++) {
        for (const kind of ["digest.append", "digest.files", "hook.ingest"]) mdb.putCommandReceipt(kind, `${threadId}:turn-${turn}`, "{\"ok\":true}", 1);
      }
      mdb.writeThreadRead(threadId, "person:ana", `${threadId}-m1`, 1);
      if (i % 10 === 0) {
        mdb.putCommandReceipt("agent.send_prompt", `person:ana|${threadId}`, JSON.stringify({ thread_id: threadId, state: "done" }), 1);
        mdb.saveChatFollowup({ id: `f-${threadId}`, kind: "bot", ownerId: bot.id, threadId, payload: { text: "and then?" } });
      }
    }
  }
  // a long history: the receipts of the conversations of earlier months
  mdb.closeMessageDb();
  const raw = new DatabaseSync(join(DATA_DIR, "messages.db"));
  raw.exec("BEGIN");
  const receipt = raw.prepare("INSERT INTO command_receipts(kind, key, at, result) VALUES (?, ?, 1, '{\"ok\":true}')");
  for (let i = 0; i < HISTORY_RECEIPTS; i++) receipt.run(["digest.append", "digest.files", "hook.ingest", "compaction.append"][i % 4]!, `past-${Math.floor(i / 12)}:turn-${i % 12}`);
  // the send_prompt receipts of earlier conversations, read whole to find a deleted conversation's own
  const send = raw.prepare("INSERT INTO command_receipts(kind, key, at, result) VALUES ('agent.send_prompt', ?, 1, ?)");
  for (let i = 0; i < sendHistory; i++) send.run(`person:ana|past-${i}`, JSON.stringify({ thread_id: `past-${i}`, state: "done" }));
  raw.exec("COMMIT");
  raw.close();
  const file = join(DATA_DIR, "routines.json");
  writeFileSync(file, JSON.stringify({
    routines: [],
    runs: owners.flatMap(({ bot, prefix }) => Array.from({ length: threads / 2 }, (_, i) => ({
      id: `run-${prefix}-${i}`, routineId: `routine-${prefix}`, routineName: "Check", target: "bot", botId: bot.id, runOn: "maus",
      scheduledFor: 1_700_000_000_000 + i, status: "completed", manual: false, threadId: `${prefix}-${2 * i}`,
      resultsThreadId: `${prefix}-${(2 * i) % 50}`, sourceThreadId: `${prefix}-${(2 * i) % 50}`, attachments: [],
    }))),
    routineRequestReceipts: owners.map(({ bot, prefix }) => ({
      requestId: `request-${prefix}`, messageId: "m", botId: bot.id, threadId: `${prefix}-7`, action: "pause",
      fingerprintVersion: 1, fingerprint: "d".repeat(64), resultId: `routine-${prefix}`, appliedAt: 1,
    })),
  }));
  const routines = new RoutineManager({ file, botState: () => "ready", createTask: () => null, startTurn: async () => { throw new Error("no turn here"); } } as never);
  // what server/index.ts does with each batch of deleted conversations
  const synced: string[] = [];
  const changes: StoreChange[] = [];
  store.onChange((change) => {
    changes.push(change);
    if (change.type === "threads.deleted") routinesAfterThreadsDeleted(routines, change.threadIds, (run) => synced.push(run.id));
  });
  return { store, helper, other, routines, synced, changes };
}

/** Rows per table for the conversations whose id starts with `prefix`. */
function rowsOf(prefix: string): Record<string, number> {
  mdb.closeMessageDb();
  const db = new DatabaseSync(join(DATA_DIR, "messages.db"));
  try {
    const count = (sql: string) => Number((db.prepare(sql).get(`${prefix}-%`) as { n: number }).n);
    return {
      messages: count("SELECT count(*) AS n FROM messages WHERE thread_id LIKE ?"),
      receipts: count("SELECT count(*) AS n FROM command_receipts WHERE key LIKE ?"),
      sendReceipts: count("SELECT count(*) AS n FROM command_receipts WHERE kind = 'agent.send_prompt' AND json_extract(result, '$.thread_id') LIKE ?"),
      followups: count("SELECT count(*) AS n FROM chat_followups WHERE thread_id LIKE ?"),
      reads: count("SELECT count(*) AS n FROM thread_reads WHERE thread_id LIKE ?"),
      leaves: count("SELECT count(*) AS n FROM thread_state WHERE thread_id LIKE ?"),
    };
  } finally {
    db.close();
  }
}

describe("deleting a bot with thousands of conversations (#5949)", () => {
  beforeEach(() => {
    mdb.closeMessageDb();
    rmSync(DATA_DIR, { recursive: true, force: true });
    mkdirSync(DATA_DIR, { recursive: true });
  });

  it("yields between bounded batches, and erases everything of the bot and nothing else", async () => {
    const threads = 2_000;
    const { store, helper, other, routines, synced, changes } = bigBots(threads);
    const before = rowsOf("o");
    const conversationsPerTurn: number[] = [];
    let inTurn = 0;
    let erased = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => erased * CONVERSATION_COST_MS);
    const unsubscribe = store.onChange((change) => {
      if (change.type !== "thread.deleted") return;
      erased++;
      // Scheduled during the first deletion of a turn, ahead of the batch's yield.
      if (++inTurn === 1) {
        setImmediate(() => {
          conversationsPerTurn.push(inTurn);
          inTurn = 0;
        });
      }
    });
    try {
      await store.deleteBotInSlices(helper.id);
      await nextTurn();
    } finally {
      unsubscribe();
      clock.mockRestore();
    }

    expect(store.bot(helper.id)).toBeNull();
    expect(new Store(selection).bot(helper.id)).toBeNull();
    expect(rowsOf("h")).toEqual({ messages: 0, receipts: 0, sendReceipts: 0, followups: 0, reads: 0, leaves: 0 });
    expect(rowsOf("o")).toEqual(before);
    expect(before.messages).toBe(threads * TURNS * 2);
    expect(new Store(selection).bot(other.id)?.tasks).toHaveLength(threads + 1);
    // The bot leaves first, each conversation is reported once, then erasure completes.
    const deleted = changes.filter((change) => change.type === "thread.deleted").map((change) => (change as { threadId: string }).threadId);
    expect(new Set(deleted)).toEqual(new Set([helper.threadId, ...Array.from({ length: threads }, (_, i) => `h-${i}`)]));
    expect(deleted).toHaveLength(threads + 1);
    expect(changes[0]).toEqual({ type: "bot.deleted", botId: helper.id });
    expect(changes.at(-1)).toEqual({ type: "bot.erased", botId: helper.id });
    const batchSizes = changes.flatMap((change) => change.type === "threads.deleted" ? [change.threadIds.length] : []);
    expect(batchSizes.length).toBeGreaterThan(1);
    expect(batchSizes.length).toBeLessThan(threads / 4);
    expect(Math.max(...conversationsPerTurn)).toBeLessThanOrEqual(MAX_CONVERSATIONS_PER_TURN);
    expect(conversationsPerTurn).toEqual(batchSizes);
    // every run of the bot reported into a deleted conversation: each synced once
    expect(synced.sort()).toEqual(Array.from({ length: threads / 2 }, (_, i) => `run-h-${i}`).sort());
    expect(routines.routineRequestReceipt("request-h")).toBeNull();
    expect(routines.routineRequestReceipt("request-o")).not.toBeNull();
    expect(pendingBotDeletions()).toEqual([]);
  }, 180_000);

  it("commits message ranges separately and resumes a partially erased conversation", async () => {
    const store = new Store(selection);
    const bot = store.createBot({ name: "Removed" }, { seedMessages: false });
    const other = store.createBot({ name: "Kept" }, { seedMessages: false });
    const size = 12_000;
    mdb.importThread(bot.threadId, Array.from({ length: size }, (_, index) => ({
      id: `message-${index}`, role: "user", kind: "text", at: index, text: "text in the large conversation",
    })), "message-11999");
    mdb.importThread(other.threadId, [{ id: "kept", role: "user", kind: "text", at: 1, text: "keep this" }], "kept");
    mdb.writeThreadRead(bot.threadId, "person:ada", "message-11999", 1);
    const counts: number[] = [];
    const range = mdb.deleteThreadMessageRange;
    const erase = vi.spyOn(mdb, "deleteThreadMessageRange").mockImplementation((threadId, limit) => {
      // Each scheduled callback must run before the next range is deleted.
      if (counts.length === 3) throw new Error("fixture stop");
      range(threadId, limit);
      setImmediate(() => counts.push(mdb.countThreadMessagesUpTo(threadId, size)));
    });
    try {
      await expect(store.deleteBotInSlices(bot.id)).rejects.toThrow("fixture stop");
      expect(erase).toHaveBeenCalledTimes(4);
    } finally {
      erase.mockRestore();
    }
    expect(counts).toEqual([9952, 7904, 5856]);
    expect(mdb.readThreadReads(bot.threadId)).toHaveProperty("person:ada");
    expect(await new Store(selection).resumeBotDeletions()).toBe(1);
    expect(mdb.countThreadMessagesUpTo(bot.threadId, size)).toBe(0);
    expect(mdb.readThreadReads(bot.threadId)).toEqual({});
    expect(mdb.countThreadMessagesUpTo(other.threadId, size)).toBe(1);
  });

  it("removes a rollback bot synchronously and yields between ranges of its transcript", async () => {
    const store = new Store(selection);
    const bot = store.createBot({ name: "Rollback" }, { seedMessages: false });
    const size = 5_000;
    mdb.importThread(bot.threadId, Array.from({ length: size }, (_, n) => ({
      id: `row-${n}`, kind: "text", role: "user", text: "line", at: n + 1,
    })) as never, null);
    const events: StoreChange[] = [];
    const done = new Promise<void>((resolve) => store.onChange((change) => {
      events.push(change);
      if (change.type === "bot.erased") resolve();
    }));
    const counts: number[] = [];
    const range = mdb.deleteThreadMessageRange;
    const sliced = vi.spyOn(mdb, "deleteThreadMessageRange").mockImplementation((id, limit) => {
      counts.push(mdb.countThreadMessagesUpTo(id, size));
      range(id, limit);
    });
    try {
      expect(store.deleteBot(bot.id)).toBe(true);
      expect(store.bot(bot.id)).toBeNull();
      expect(events).toEqual([{ type: "bot.deleted", botId: bot.id }]);
      expect(mdb.countThreadMessagesUpTo(bot.threadId, size)).toBe(size);
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(mdb.countThreadMessagesUpTo(bot.threadId, size)).toBe(2_952);
      await done;
      expect(counts).toEqual([5_000, 2_952]);
      expect(mdb.countThreadMessagesUpTo(bot.threadId, size)).toBe(0);
    } finally {
      sliced.mockRestore();
    }
  });

  it("runs deletion listeners on resume and forwards the recorded erasure audience", async () => {
    const audience = { principals: ["ada"], visibility: "everyone" } as const;
    notePendingBotDeletion("gone", ["history"], undefined, { ...audience, principals: [...audience.principals] });
    const restarted = new Store(selection);
    const events: StoreChange[] = [];
    restarted.onChange((change) => events.push(change));
    expect(await restarted.resumeBotDeletions()).toBe(1);
    expect(events.filter(({ type }) => type.startsWith("bot."))).toEqual([
      { type: "bot.deleted", botId: "gone", resumed: true },
      { type: "bot.erased", botId: "gone", audience },
    ]);
  });

  it("sweeps old unmarked orphans in ranges and keeps recent or referenced transcripts", async () => {
    const store = new Store(selection);
    const bot = store.createBot({ name: "Keeper" }, { seedMessages: false });
    const room = store.createGroup("Room", [bot.id]);
    const another = store.createTask(bot.id, "Other", false)!;
    const now = Date.UTC(2026, 11, 3);
    const retention = 30 * 24 * 60 * 60_000;
    const old = now - retention;
    const seed = (id: string, at: number, size = 1) => {
      mdb.importThread(id, Array.from({ length: size }, (_, n) => ({
        id: `row-${n}`, kind: "text", role: "user", text: "line", at,
      })) as never, null);
    };
    const roomTask = store.createGroupTask(room.id, "Other room topic", false)!;
    const held = [bot.threadId, another.threadId, room.threadId, roomTask.threadId, "marked"];
    for (const id of held) seed(id, old - 1);
    notePendingBotDeletion("pending-bot", ["marked"]);
    seed("orphan", old, 5_000);
    seed("recent", old + 1);
    const legacy = join(DATA_DIR, "messages-legacy.json");
    writeFileSync(legacy, "[]");
    utimesSync(legacy, (old - 1000) / 1000, (old - 1000) / 1000);
    const report = vi.spyOn(console, "log").mockImplementation(() => {});
    const range = vi.spyOn(mdb, "deleteThreadMessageRange");
    try {
      await store.sweepOrphanTranscripts(now - 1);
      expect(mdb.countThreadMessagesUpTo("orphan", 5_000)).toBe(5_000);
      expect(range).not.toHaveBeenCalled();
      expect(existsSync(legacy)).toBe(false);
      await store.sweepOrphanTranscripts(now);
      expect(range.mock.calls).toEqual([["orphan", 2048], ["orphan", 2048]]);
      expect(mdb.countThreadMessagesUpTo("orphan", 1)).toBe(0);
      for (const id of [...held, "recent"]) expect(mdb.countThreadMessagesUpTo(id, 1), id).toBe(1);
      await store.sweepOrphanTranscripts(now);
      expect(report.mock.calls.flat().filter((line) => String(line).includes("erased orphan transcript"))).toEqual([
        "[bots] erased orphan transcript legacy after 30 days",
        "[bots] erased orphan transcript orphan after 30 days",
      ]);
    } finally {
      range.mockRestore();
      report.mockRestore();
    }
  });

  it("leaves the remaining ranges alone if a deletion mark appears during the sweep", async () => {
    const store = new Store(selection);
    const id = "orphan";
    mdb.importThread(id, Array.from({ length: 5_000 }, (_, n) => ({
      id: `row-${n}`, kind: "text", role: "user", text: "line", at: 1,
    })) as never, null);
    const range = mdb.deleteThreadMessageRange;
    const sliced = vi.spyOn(mdb, "deleteThreadMessageRange").mockImplementation((threadId, limit) => {
      range(threadId, limit);
      notePendingBotDeletion("pending-bot", [threadId]);
    });
    try {
      await store.sweepOrphanTranscripts(Date.UTC(2026, 11, 3));
      expect(sliced).toHaveBeenCalledTimes(1);
      expect(mdb.countThreadMessagesUpTo(id, 5_000)).toBe(2_952);
    } finally {
      sliced.mockRestore();
    }
  });

  it("does not fall to one conversation a slice when every slice has a fixed cost (50,000 send receipts)", async () => {
    // the shape of the review of #5958: 401 conversations, 50,000 send_prompt receipts on the server
    const threads = 400;
    const { store, helper, changes } = bigBots(threads, 50_000);
    let elapsed = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => elapsed);
    // Each real batch pays a fixed cost above the budget plus a cost per conversation.
    const unsubscribe = store.onChange((change) => {
      if (change.type === "threads.deleted") elapsed += FIXED_SLICE_COST_MS + change.threadIds.length * CONVERSATION_COST_MS;
    });
    try {
      await store.deleteBotInSlices(helper.id);
    } finally {
      unsubscribe();
      clock.mockRestore();
    }
    const batches = changes.filter((change) => change.type === "threads.deleted").length;
    expect(batches).toBeGreaterThan(1);
    expect(batches).toBeLessThan(40);
    expect(rowsOf("h")).toEqual({ messages: 0, receipts: 0, sendReceipts: 0, followups: 0, reads: 0, leaves: 0 });
    // the other conversations' send receipts stay
    mdb.closeMessageDb();
    const db = new DatabaseSync(join(DATA_DIR, "messages.db"));
    try {
      expect(Number((db.prepare("SELECT count(*) AS n FROM command_receipts WHERE kind = 'agent.send_prompt' AND key LIKE 'person:ana|past-%'").get() as { n: number }).n)).toBe(50_000);
    } finally {
      db.close();
    }
  }, 120_000);

  it("sizes a slice on the cost of one conversation, whatever every slice costs on top", async () => {
    const ids = Array.from({ length: 401 }, (_, i) => `t-${i}`);
    const slices: number[] = [];
    let elapsed = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => elapsed);
    try {
      await eraseInSlices(ids, (slice) => {
        slices.push(slice.length);
        elapsed += FIXED_SLICE_COST_MS + slice.length * CONVERSATION_COST_MS;
      });
    } finally {
      clock.mockRestore();
    }
    expect(slices.reduce((sum, size) => sum + size, 0)).toBe(ids.length);
    expect(slices.length).toBeLessThan(20);
    // the part a slice's size decides stays within the budget
    expect(Math.max(...slices) * CONVERSATION_COST_MS).toBeLessThanOrEqual(SLICE_BUDGET_MS);
  });

  it("finishes at the next start a deletion that stopped in the middle", async () => {
    const threads = 300;
    const { store, helper } = bigBots(threads);
    mkdirSync(workspaceDir(helper.id), { recursive: true });
    writeFileSync(join(workspaceDir(helper.id), "notes.md"), "what it knew\n");
    const internals = store as unknown as { deleteThreadRecords(threadIds: readonly string[]): void };
    const erase = internals.deleteThreadRecords.bind(store);
    let slices = 0;
    // the process stops after two slices
    vi.spyOn(internals, "deleteThreadRecords").mockImplementation((threadIds) => {
      if (++slices > 2) throw new Error("stopped");
      erase(threadIds);
    });
    await expect(store.deleteBotInSlices(helper.id)).rejects.toThrow("stopped");
    const half = rowsOf("h");
    expect(half.messages).toBeGreaterThan(0);
    expect(half.messages).toBeLessThan(threads * TURNS * 2);
    expect(existsSync(workspaceDir(helper.id))).toBe(true);
    expect(pendingBotDeletions().map((entry) => entry.botId)).toEqual([helper.id]);

    const restarted = new Store(selection);
    expect(restarted.bot(helper.id)).toBeNull();
    const told: StoreChange[] = [];
    restarted.onChange((change) => { if (change.type === "bot.deleted" || change.type === "bot.erased") told.push(change); });
    expect(await restarted.resumeBotDeletions()).toBe(1);
    expect(told).toEqual([
      { type: "bot.deleted", botId: helper.id, resumed: true },
      { type: "bot.erased", botId: helper.id },
    ]);
    expect(rowsOf("h")).toEqual({ messages: 0, receipts: 0, sendReceipts: 0, followups: 0, reads: 0, leaves: 0 });
    expect(rowsOf("o").messages).toBe(threads * TURNS * 2);
    expect(existsSync(workspaceDir(helper.id))).toBe(false);
    expect(pendingBotDeletions()).toEqual([]);
    // nothing left to finish: a second start does nothing
    expect(await new Store(selection).resumeBotDeletions()).toBe(0);
  }, 120_000);

  it("retries the removed bot's Data and temporary browser after a stop beyond the store", async () => {
    let stop!: (reason: Error) => void;
    const pendingBrowser = new Promise<void>((_, reject) => { stop = reject; });
    const pause = vi.fn(() => pendingBrowser);
    const store = new Store(selection);
    const removed = store.createBot({ name: "Removed" });
    const kept = store.createBot({ name: "Kept" });
    const session = browserSessionId(removed.id, "guest");
    const sheets = new DataSheetRegistry({ broadcast: () => {}, dropResult: async () => {} });
    const scope = (botId: string) => dataScopeKey({ botId, organization: true, ownerPrincipalId: "owner", principalId: "reader" })!;
    const removedKey = scope(removed.id), keptKey = scope(kept.id);
    const removedSheet = sheets.for(removedKey), keptSheet = sheets.for(keptKey);
    const files = (key: string) => {
      const folder = dataScopeFolder(key);
      mkdirSync(folder, { recursive: true });
      return [SHEET_FILE, "data.duckdb"].map((name) => {
        const path = join(folder, name);
        writeFileSync(path, "fixture");
        return path;
      });
    };
    const removedFiles = files(removedKey), keptFiles = files(keptKey);
    const deletion = store.deleteBotInSlices(removed.id, undefined, pause, session);
    await vi.waitFor(() => expect(pause).toHaveBeenCalledWith(removed.id, session));
    expect(store.bot(removed.id)).toBeNull();
    expect(pendingBotDeletions()).toEqual([{ botId: removed.id, threadIds: [removed.threadId], temporaryBrowser: session }]);
    // A sweep in the old process must leave the ongoing cleanup to its owner.
    expect(await store.resumeBotDeletions()).toBe(0);
    stop(new Error("fixture restart"));
    await expect(deletion).rejects.toThrow("fixture restart");

    const browsers = new Set([removed.id, kept.id]);
    const forgetBrowser = vi.fn(async (id: string, savedSession?: string) => {
      if (savedSession === session) browsers.delete(id);
    });
    const restarted = new Store(selection);
    const sweep = createSweepTemporaryAgents(() => ({ store: restarted, forgetTemporaryBrowser: forgetBrowser, dataSheets: sheets }));
    const unavailable = vi.spyOn(dataEngine, "unavailable").mockReturnValue("fixture engine unavailable");
    const database = vi.spyOn(dataEngine, "deleteBot").mockRejectedValueOnce(new Error("fixture busy"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const now = vi.spyOn(Date, "now");
    try {
      // An unavailable database keeps its mark for the next pass.
      await sweep();
      expect(pendingBotDeletions().map((entry) => entry.botId)).toEqual([removed.id]);
      await sweep();
      expect(database).toHaveBeenCalledTimes(1);
      now.mockReturnValue(Date.now() + 10 * 60_000);
      await sweep();
      expect(pendingBotDeletions()).toEqual([]);
      expect(database.mock.calls).toEqual([[removed.id], [removed.id]]);
      expect(forgetBrowser.mock.calls).toEqual([[removed.id, session], [removed.id, session]]);
      expect([...browsers]).toEqual([kept.id]);
      expect(removedFiles.some(existsSync)).toBe(false);
      expect(keptFiles.every(existsSync)).toBe(true);
      expect(dataScopeAudience(removedKey)).toBeUndefined();
      expect(dataScopeAudience(keptKey)).toBe("reader");
      expect(sheets.for(removedKey)).not.toBe(removedSheet);
      expect(sheets.for(keptKey)).toBe(keptSheet);
    } finally {
      database.mockRestore();
      unavailable.mockRestore();
      warn.mockRestore();
      now.mockRestore();
    }
  });

  it("closes the journaled temporary browser after its in-memory owner is gone", async () => {
    const session = browserSessionId("removed", "guest");
    const keptSession = browserSessionId("kept", "guest");
    const temporaryBrowserSessions = new Map([["kept", keptSession]]);
    const clearBrowserSessionState = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const close = vi.fn(async () => {});
    const forget = createForgetTemporaryBrowser(() => ({
      temporaryBrowserSessions,
      usedBrowserSessions: new Map(),
      browserEngineStatus: () => ({ kind: "ready", binaryPath: "fixture-browser" }),
      browserEngineEncryptionKey: () => undefined,
      augmentedPath: () => "",
      clearBrowserSessionState,
      browserRuntime: { close },
    }));
    expect(await forget("removed", keptSession)).toBe(false);
    expect(clearBrowserSessionState).not.toHaveBeenCalled();
    expect(await forget("removed", session)).toBe(false);
    expect(close).not.toHaveBeenCalled();
    expect(await forget("removed", session)).toBe(true);
    expect(clearBrowserSessionState.mock.calls.map(([, target]) => target)).toEqual([session, session]);
    expect(close).toHaveBeenCalledExactlyOnceWith(session);
    expect(temporaryBrowserSessions.get("kept")).toBe(keptSession);
  });

  it("announces the roster and room changes before erasure and reports completion after a retry", async () => {
    const store = new Store(selection);
    const bot = store.createBot({ name: "Removed" });
    const other = store.createBot({ name: "Kept" });
    const room = store.createGroup("Planning", [bot.id, other.id]);
    const announced: StoreChange[] = [];
    store.onChange((change) => announced.push(change));
    const finish = vi.fn(async () => true).mockResolvedValueOnce(false);
    const deletion = store.deleteBotInSlices(bot.id, undefined, finish);
    expect(announced).toEqual([{ type: "bot.deleted", botId: bot.id }, { type: "group", groupId: room.id }]);
    expect(mdb.countThreadMessagesUpTo(bot.threadId, 1)).toBe(1);
    expect(store.group(room.id)?.memberIds).toEqual([other.id]);
    expect(await deletion).toBe(true);
    expect(announced.some((change) => change.type === "bot.erased")).toBe(false);
    expect(pendingBotDeletions().map((entry) => entry.botId)).toEqual([bot.id]);
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 10 * 60_000);
    try {
      expect(await store.resumeBotDeletions(finish)).toBe(1);
    } finally {
      now.mockRestore();
    }
    expect(announced.filter((change) => change.type === "bot.deleted")).toEqual([
      { type: "bot.deleted", botId: bot.id },
      { type: "bot.deleted", botId: bot.id, resumed: true },
    ]);
    expect(announced.at(-1)).toEqual({ type: "bot.erased", botId: bot.id });
    expect(pendingBotDeletions()).toEqual([]);
  });

  it("keeps a bot whose removal never reached bots.json, and every conversation of it", async () => {
    const store = new Store(selection);
    const bot = store.createBot({ name: "Kept" });
    const save = vi.spyOn(store as unknown as { saveBots(bots: BotRecord[]): void }, "saveBots").mockImplementationOnce(() => { throw new Error("disk full"); });
    expect(() => store.deleteBotInSlices(bot.id)).toThrow("disk full");
    save.mockRestore();
    expect(store.bot(bot.id)).toBe(bot);
    expect(pendingBotDeletions()).toEqual([]);
    // a stop between the mark and the save: the next start drops the mark
    notePendingBotDeletion(bot.id, [bot.threadId]);
    const restarted = new Store(selection);
    expect(await restarted.resumeBotDeletions()).toBe(0);
    expect(restarted.bot(bot.id)).not.toBeNull();
    expect(restarted.messagesFor(bot.threadId).length).toBeGreaterThan(0);
    expect(pendingBotDeletions()).toEqual([]);
  });
});
