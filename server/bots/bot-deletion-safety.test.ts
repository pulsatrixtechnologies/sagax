// #5949, review of #5958: bot-deletions.json is read back and acted on with no
// one asking, 30 seconds after a start, and its ids name folders that are
// removed whole. A damaged, edited or restored file must never make the
// server delete more than the bot it names: an entry with any id not of the
// store's own shape is dropped and logged once, and every helper that
// deletes by a bot or conversation id refuses one that could name a parent.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

import { DATA_DIR, EVENTS_DIR } from "../config.ts";
import type { ModelSelection } from "../contracts.ts";
import { journalFile } from "../memory/memory-journal.ts";
import * as mdb from "../messages/message-db.ts";
import { Store, type BotRecord } from "../store.ts";
import { UnsafeIdPathError } from "../store-id.ts";
import { workspaceDir, WORKSPACES_DIR } from "../workspace/workspace.ts";
import { eraseRemovedBot, eraseRemovedBotNow, notePendingBotDeletion, pendingBotDeletions, resumeBotDeletions } from "./bot-deletion.ts";
import { botFolder, BOTS_DIR, removeBotFolder } from "./bot-folder.ts";

const selection = (): ModelSelection => ({ instanceId: "claude", model: "claude-sonnet-5" });
const HOSTILE_IDS = ["", ".", "..", "a/b", "../keep", "/abs", "a\\b", "a\0b"];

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
    warn.mockRestore();
    rmSync(outside, { recursive: true, force: true });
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
    const internals = store as unknown as { bots: BotRecord[]; saveBots(bots?: BotRecord[]): void };
    internals.saveBots(internals.bots.filter((bot) => bot.id !== gone.id));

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
    // one line per dropped entry, never its ids
    const dropped = warn.mock.calls.map((call) => String(call[0])).filter((line) => line.includes("bot-deletions.json: entry"));
    expect(dropped).toHaveLength(17);
    expect(dropped.join("\n")).not.toContain(outside);
    // dropped from the file, logged once: a second pass has nothing to say
    expect(await new Store(selection).resumeBotDeletions()).toBe(0);
    expect(warn.mock.calls.filter((call) => String(call[0]).includes("bot-deletions.json"))).toHaveLength(17);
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
    // a bot whose record names such a conversation (bots.json edited by hand)
    const internals = store as unknown as { bots: BotRecord[]; saveBots(): void };
    const odd = store.createBot({ name: "Odd" });
    internals.bots.find((bot) => bot.id === odd.id)!.tasks!.push({ ...odd.tasks![0]!, threadId: "../keep" });
    internals.saveBots();
    expect(() => store.deleteBot(odd.id)).toThrow(UnsafeIdPathError);
    for (const path of keep) expect(existsSync(path), path).toBe(true);
    expect(store.messagesFor(live.threadId).length).toBeGreaterThan(0);
    expect(store.messagesFor(odd.threadId).length).toBeGreaterThan(0);
  });

  it("goes on with the next entry when one fails, with one line for the one that failed", async () => {
    notePendingBotDeletion("gone-a", ["ta-1", "ta-2"]);
    notePendingBotDeletion("gone-b", ["tb-1"]);
    const told: string[] = [];
    const finished = await resumeBotDeletions(() => false, () => new Set(), (threadIds) => {
      if (threadIds.includes("ta-1")) throw new Error("the disk went away");
    }, (botId) => told.push(botId));
    expect(finished).toBe(1);
    expect(told).toEqual(["gone-b"]);
    const lines = warn.mock.calls.map((call) => String(call[0])).filter((line) => line.includes("interrupted deletion"));
    expect(lines).toEqual([expect.stringContaining("gone-a")]);
    expect(lines[0]).toContain("the disk went away");
    // kept for the next pass
    expect(pendingBotDeletions()).toEqual([{ botId: "gone-a", threadIds: ["ta-1", "ta-2"] }]);
  });
});
