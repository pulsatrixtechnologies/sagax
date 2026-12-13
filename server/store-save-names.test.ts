// A save names the conversation ids whose persisted row changed. The files
// stay byte for byte what they were. A failed save leaves memory as it was.
// An in-place edit that nobody named fails the suite.
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { OwnedFile } from "./atomic.ts";
import { DATA_DIR } from "./config.ts";
import { Store } from "./store.ts";
import { savedRoster } from "./testing/saved-roster.ts";

const selection = () => ({ instanceId: "engine-a", model: "model-a" });

function named(store: Store): readonly string[] {
  const method = (store as { namedConversationIds?: () => readonly string[] }).namedConversationIds;
  return method ? method.call(store) : ["missing"];
}

describe("a save names the conversations it changed", () => {
  beforeEach(() => {
    rmSync(DATA_DIR, { recursive: true, force: true });
  });

  it("matches the saved files of a scripted sequence and names each save", () => {
    vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
    let n = 0;
    vi.spyOn(crypto, "randomUUID").mockImplementation(() => {
      n += 1;
      return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
    });
    const store = new Store(selection);
    const bot = store.createBot({ name: "Nia" }, { seedMessages: false });
    const opened = bot.threadId;
    const afterCreate = [...named(store)];
    const group = store.createGroup("Launch", [bot.id]);
    const room = group.threadId;
    const afterGroup = [...named(store)];
    store.setGroupTaskTurnTimeout(group.id, room, 25);
    const afterTimeout = [...named(store)];
    const task = store.createTask(bot.id, "Budget notes");
    const afterTask = [...named(store)];
    store.patchBot(bot.id, { description: "Keeps the books" });
    const afterDescription = [...named(store)];

    expect(savedRoster(DATA_DIR)).toBe(BOTS_FILE);
    expect(readFileSync(join(DATA_DIR, "groups.json"), "utf8")).toBe(GROUPS_FILE);
    expect(afterCreate).toEqual([opened]);
    expect(afterGroup).toEqual([room]);
    expect(afterTimeout).toEqual([room]);
    expect(afterTask).toEqual([task!.threadId]);
    expect(afterDescription).toEqual([]);
  });

  it("leaves memory and the last names as they were when a save fails", () => {
    const store = new Store(selection);
    const bot = store.createBot({ name: "Nia" }, { seedMessages: false });
    const threadId = bot.threadId;
    const title = bot.tasks![0]!.title;
    const names = [...named(store)];
    const write = vi.spyOn(OwnedFile.prototype, "write").mockImplementationOnce(() => {
      throw new Error("disk full");
    });
    expect(() => store.patchTask(bot.id, threadId, { alwaysAllow: ["secret-allow"] })).toThrow();
    write.mockRestore();
    expect(bot.tasks![0]!.title).toBe(title);
    expect(bot.tasks![0]!.alwaysAllow).toBeUndefined();
    expect(typeof store.namedConversationIds).toBe("function");
    expect(named(store)).toEqual(names);
    expect(savedRoster(DATA_DIR)).not.toContain("secret-allow");
    store.patchBot(bot.id, { description: "Still the same bot" });
    expect(bot.tasks![0]!.alwaysAllow).toBeUndefined();
    expect(savedRoster(DATA_DIR)).not.toContain("secret-allow");
    expect(savedRoster(DATA_DIR)).toContain("Still the same bot");
  });

  it("fails a save that changed a conversation it did not name", () => {
    const store = new Store(selection);
    const bot = store.createBot({ name: "Nia" }, { seedMessages: false });
    bot.tasks![0]!.title = "Renamed by hand";
    expect(() => store.patchBot(bot.id, { description: "A note" })).toThrow(/conversation it did not name/);
    expect(savedRoster(DATA_DIR)).not.toContain("Renamed by hand");
  });
});

const BOTS_FILE = "[{\"id\":\"00000000-0000-4000-8000-000000000001\",\"threadId\":\"00000000-0000-4000-8000-000000000005\",\"name\":\"Nia\",\"title\":\"\",\"description\":\"Keeps the books\",\"soul\":\"\",\"soulHash\":\"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855\",\"notifications\":true,\"color\":\"green\",\"unread\":false,\"modelSelection\":{\"instanceId\":\"engine-a\",\"model\":\"model-a\"},\"approvalMode\":\"full\",\"autoApprove\":false,\"proactiveMode\":\"proactive\",\"resumeCursors\":{},\"createdAt\":1700000000000,\"host\":{\"kind\":\"fleet\"},\"tasks\":[{\"threadId\":\"00000000-0000-4000-8000-000000000005\",\"title\":\"Budget notes\",\"createdAt\":1700000000000,\"updatedAt\":1700000000000,\"resumeCursors\":{},\"unread\":false},{\"threadId\":\"00000000-0000-4000-8000-000000000002\",\"title\":\"New thread\",\"createdAt\":1700000000000,\"updatedAt\":1700000000000,\"resumeCursors\":{},\"unread\":false}]}]";
const GROUPS_FILE = "[{\"id\":\"00000000-0000-4000-8000-000000000004\",\"threadId\":\"00000000-0000-4000-8000-000000000003\",\"name\":\"Launch\",\"memberIds\":[\"00000000-0000-4000-8000-000000000001\"],\"defaultResponder\":{\"kind\":\"member\",\"botId\":\"00000000-0000-4000-8000-000000000001\"},\"bulletin\":\"\",\"unread\":false,\"createdAt\":1700000000000,\"tasks\":[{\"threadId\":\"00000000-0000-4000-8000-000000000003\",\"title\":\"New task\",\"createdAt\":1700000000000,\"updatedAt\":1700000000000,\"turnTimeoutMinutes\":25}],\"setupCompletedAt\":1700000000000,\"setupSkippedAt\":null}]";
