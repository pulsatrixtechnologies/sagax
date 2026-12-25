// #10558: a conversation branch must be durable before anyone is told about it.
import { DatabaseSync } from "node:sqlite";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";

import { DATA_DIR } from "./config.ts";
import { closeMessageDb, readThread } from "./messages/message-db.ts";
import { Store } from "./store.ts";

const selection = () => ({ instanceId: "fake", model: "fake" });

const db = () => new DatabaseSync(join(DATA_DIR, "messages.db"));

describe("conversation branch write durability", () => {
  beforeEach(() => { rmSync(DATA_DIR, { recursive: true, force: true }); });

  it("keeps the old branch when the forked message write is refused", () => {
    const store = new Store(selection);
    const bot = store.createBot({ name: "Durability" }, { seedMessages: false });
    const original = store.appendMessage(bot.threadId, { role: "user", kind: "text", text: "First request" });
    const answer = store.appendMessage(bot.threadId, { role: "bot", kind: "text", text: "First answer" });
    const before = structuredClone(store.messagesFor(bot.threadId));
    const activity = structuredClone(store.taskByThread(bot.id, bot.threadId));
    const events: string[] = [];
    const stop = store.onChange((event) => events.push(event.type));
    const handle = db();
    handle.exec("CREATE TRIGGER reject_branch BEFORE INSERT ON messages WHEN NEW.text = 'Refused edit' BEGIN SELECT RAISE(ABORT, 'write refused'); END");
    try {
      expect(() => store.branchMessage(bot.threadId, original.id, "Refused edit", "edit-receipt")).toThrow("write refused");
      expect(readThread(bot.threadId, "").messages).toEqual(before);
      expect(store.messagesFor(bot.threadId)).toEqual(before);
      expect(store.activeLeaf(bot.threadId)).toBe(answer.id);
      expect(store.taskByThread(bot.id, bot.threadId)).toEqual(activity);
      expect(events).toEqual([]);
    } finally {
      handle.exec("DROP TRIGGER reject_branch");
      handle.close();
      stop();
    }
    const next = store.appendMessage(bot.threadId, { role: "user", kind: "text", text: "Follow-up" });
    expect(next.parentId).toBe(answer.id);
    closeMessageDb();
    const restarted = new Store(selection);
    expect(restarted.messagesFor(bot.threadId)).toEqual([...before, next]);
  });

  it("keeps the selected branch when its leaf update fails", () => {
    const store = new Store(selection);
    const bot = store.createBot({ name: "Leaf durability" }, { seedMessages: false });
    const original = store.appendMessage(bot.threadId, { role: "user", kind: "text", text: "First request" });
    store.appendMessage(bot.threadId, { role: "bot", kind: "text", text: "First answer" });
    const fork = store.branchMessage(bot.threadId, original.id, "Edited request");
    if (!fork) throw new Error("Branch was not created");
    const before = structuredClone(store.activePath(bot.threadId));
    const events: string[] = [];
    const stop = store.onChange((event) => events.push(event.type));
    const handle = db();
    handle.exec("CREATE TRIGGER reject_leaf BEFORE UPDATE ON thread_state BEGIN SELECT RAISE(ABORT, 'leaf refused'); END");
    try {
      expect(() => store.setActiveLeaf(bot.threadId, original.id)).toThrow("leaf refused");
      expect(store.activeLeaf(bot.threadId)).toBe(fork.id);
      expect(store.activePath(bot.threadId)).toEqual(before);
      expect(events).toEqual([]);
    } finally {
      handle.exec("DROP TRIGGER reject_leaf");
      handle.close();
      stop();
    }
  });
});