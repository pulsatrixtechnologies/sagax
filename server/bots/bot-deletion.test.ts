// #5949: deleting a bot with thousands of conversations held a server's event
// loop for minutes (172 s measured): health checks timed out and a
// health-gated deploy rolled back. The bot's conversations, with what the
// stores keep for each (messages, receipts, follow-ups, read positions,
// routine runs), now go a slice at a time; a stop in the middle is finished
// at the next start.
import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ModelSelection } from "../contracts.ts";
import { DATA_DIR } from "../config.ts";
import { dataEngine } from "../data/deps.ts";
import { dataScopeAudience, dataScopeFolder, dataScopeKey } from "../data/scope.ts";
import { DataSheetRegistry, SHEET_FILE } from "../data/sheet.ts";
import { createSweepTemporaryAgents } from "../index-leaves/sweepTemporaryAgents.ts";
import * as mdb from "../messages/message-db.ts";
import { routinesAfterThreadsDeleted } from "../routines/routine-threads-deleted.ts";
import { RoutineManager } from "../routines/routines.ts";
import { Store, type BotRecord, type StoreChange, type TaskRecord } from "../store.ts";
import { workspaceDir } from "../workspace/workspace.ts";
import { eraseInSlices, notePendingBotDeletion, pendingBotDeletions, SLICE_BUDGET_MS } from "./bot-deletion.ts";

const selection = (): ModelSelection => ({ instanceId: "claude", model: "claude-sonnet-5" });
/** The longest the event loop may be held while one bot is deleted, on this data. */
const LONGEST_BLOCK_MS = 200;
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
  const internals = store as unknown as { bots: BotRecord[]; saveBots(): void };
  for (const { bot, prefix } of owners) {
    const base = bot.tasks![0]!;
    const tasks: TaskRecord[] = [base];
    for (let i = 0; i < threads; i++) tasks.push({ ...base, threadId: `${prefix}-${i}`, title: `Send ${i}`, createdAt: 1, updatedAt: 1 });
    internals.bots.find((candidate) => candidate.id === bot.id)!.tasks = tasks;
  }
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

/** The longest the event loop was held while `work` ran (the loop-lag
 * monitor's own measure, server/process/event-loop-lag.ts). */
async function longestBlockMs(work: () => Promise<unknown>): Promise<number> {
  const histogram = monitorEventLoopDelay({ resolution: 10 });
  histogram.enable();
  histogram.reset();
  // a stop right after reset() is not recorded: the timer ticks once first
  await delay(25);
  await work();
  await delay(30);
  histogram.disable();
  return histogram.max / 1e6;
}

describe("deleting a bot with thousands of conversations (#5949)", () => {
  beforeEach(() => {
    mdb.closeMessageDb();
    rmSync(DATA_DIR, { recursive: true, force: true });
    mkdirSync(DATA_DIR, { recursive: true });
  });

  it("never holds the event loop, and erases everything of the bot and nothing else", async () => {
    const threads = 2_000;
    const { store, helper, other, routines, synced, changes } = bigBots(threads);
    const before = rowsOf("o");
    const started = performance.now();
    const longest = await longestBlockMs(() => store.deleteBotInSlices(helper.id));
    console.log(`[#5949] deleted a bot with ${threads + 1} conversations in ${Math.round(performance.now() - started)} ms, longest block ${Math.round(longest)} ms`);
    expect(longest).toBeLessThan(LONGEST_BLOCK_MS);

    expect(store.bot(helper.id)).toBeNull();
    expect(new Store(selection).bot(helper.id)).toBeNull();
    expect(rowsOf("h")).toEqual({ messages: 0, receipts: 0, sendReceipts: 0, followups: 0, reads: 0, leaves: 0 });
    expect(rowsOf("o")).toEqual(before);
    expect(before.messages).toBe(threads * TURNS * 2);
    expect(new Store(selection).bot(other.id)?.tasks).toHaveLength(threads + 1);
    // each conversation said once, then each batch once; the bot last
    const deleted = changes.filter((change) => change.type === "thread.deleted").map((change) => (change as { threadId: string }).threadId);
    expect(new Set(deleted)).toEqual(new Set([helper.threadId, ...Array.from({ length: threads }, (_, i) => `h-${i}`)]));
    expect(deleted).toHaveLength(threads + 1);
    expect(changes.at(-1)).toEqual({ type: "bot.deleted", botId: helper.id });
    const batches = changes.filter((change) => change.type === "threads.deleted").length;
    expect(batches).toBeGreaterThan(1);
    expect(batches).toBeLessThan(threads / 4);
    // every run of the bot reported into a deleted conversation: each synced once
    expect(synced.sort()).toEqual(Array.from({ length: threads / 2 }, (_, i) => `run-h-${i}`).sort());
    expect(routines.routineRequestReceipt("request-h")).toBeNull();
    expect(routines.routineRequestReceipt("request-o")).not.toBeNull();
    expect(pendingBotDeletions()).toEqual([]);
  }, 180_000);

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
    restarted.onChange((change) => { if (change.type === "bot.deleted") told.push(change); });
    expect(await restarted.resumeBotDeletions()).toBe(1);
    // what listens for a deleted bot (its plugins, artifacts, approvals...) hears of it now
    expect(told).toEqual([{ type: "bot.deleted", botId: helper.id }]);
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
    const deletion = store.deleteBotInSlices(removed.id, undefined, pause);
    await vi.waitFor(() => expect(pause).toHaveBeenCalledWith(removed.id));
    expect(store.bot(removed.id)).toBeNull();
    expect(pendingBotDeletions().map((entry) => entry.botId)).toEqual([removed.id]);
    // A sweep in the old process must leave the ongoing cleanup to its owner.
    expect(await store.resumeBotDeletions()).toBe(0);
    stop(new Error("fixture restart"));
    await expect(deletion).rejects.toThrow("fixture restart");

    const browsers = new Set([removed.id, kept.id]);
    const forgetBrowser = vi.fn(async (id: string) => { browsers.delete(id); });
    const restarted = new Store(selection);
    const sweep = createSweepTemporaryAgents(() => ({ store: restarted, forgetTemporaryBrowser: forgetBrowser, dataSheets: sheets }));
    const unavailable = vi.spyOn(dataEngine, "unavailable").mockReturnValue("fixture engine unavailable");
    const database = vi.spyOn(dataEngine, "deleteBot").mockRejectedValueOnce(new Error("fixture busy"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      // An unavailable database keeps its mark for the next pass.
      await sweep();
      expect(pendingBotDeletions().map((entry) => entry.botId)).toEqual([removed.id]);
      await sweep();
      await sweep();
      expect(pendingBotDeletions()).toEqual([]);
      expect(database.mock.calls).toEqual([[removed.id], [removed.id]]);
      expect(forgetBrowser.mock.calls).toEqual([[removed.id], [removed.id]]);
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
    }
  });

  it("announces the roster removal once when its database needs another pass", async () => {
    const store = new Store(selection);
    const bot = store.createBot({ name: "Removed" });
    const announced: string[] = [];
    store.onChange((change) => { if (change.type === "bot.deleted") announced.push(change.botId); });
    const finish = vi.fn(async () => true).mockResolvedValueOnce(false);
    expect(await store.deleteBotInSlices(bot.id, undefined, finish)).toBe(true);
    expect(announced).toEqual([bot.id]);
    expect(pendingBotDeletions().map((entry) => entry.botId)).toEqual([bot.id]);
    expect(await store.resumeBotDeletions(finish)).toBe(1);
    expect(announced).toEqual([bot.id]);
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
