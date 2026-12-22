import { describe, expect, it, vi } from "vitest";

import { roomPostThread, roomThreadRenameRefusal } from "./room-post-thread.ts";

const room = { id: "room-1", threadId: "thread-current" };
const storeWith = (archivedAt?: number, fresh: { threadId: string } | null = { threadId: "thread-new" }) => ({
  activeGroupTask: vi.fn(() => ({ threadId: room.threadId, ...(archivedAt ? { archivedAt } : {}) })),
  createGroupTask: vi.fn(() => fresh),
});

describe("roomPostThread", () => {
  it("opens a fresh thread when the room's current thread is archived", () => {
    const store = storeWith(1);
    expect(roomPostThread(store, room, false)).toBe("thread-new");
    expect(store.createGroupTask).toHaveBeenCalledWith(room.id, undefined, true, undefined, undefined);
  });

  it("starts a separate post without replacing the active conversation", () => {
    const store = storeWith();
    expect(roomPostThread(store, room, false)).toBe("thread-new");
    expect(store.createGroupTask).toHaveBeenCalledWith(room.id, undefined, false, undefined, undefined);
  });

  it("keeps the one thread of a room that takes no new thread", () => {
    const store = storeWith(1, null);
    expect(roomPostThread(store, room, false)).toBeUndefined();
  });

  it("keeps a confined post in its existing thread", () => {
    const store = storeWith();
    expect(roomPostThread(store, room, true)).toBeUndefined();
    expect(store.createGroupTask).not.toHaveBeenCalled();
  });

  it("records the bot whose post opened the thread", () => {
    const store = storeWith();
    expect(roomPostThread(store, room, false, "bot-opener")).toBe("thread-new");
    expect(store.createGroupTask).toHaveBeenCalledWith(room.id, undefined, false, undefined, "bot-opener");
  });
});

// Refs #9790: the bot that opened a room thread may rename it; the first
// name stands against every other bot.
describe("roomThreadRenameRefusal", () => {
  const opener = { openedByBotId: "bot-opener" };

  it("lets the bot that opened the thread rename it while it is a member", () => {
    expect(roomThreadRenameRefusal(opener, "bot-opener", ["bot-opener", "bot-other"])).toBeNull();
  });

  it("refuses another member bot, and the opener once it left the room", () => {
    expect(roomThreadRenameRefusal(opener, "bot-other", ["bot-opener", "bot-other"])).toMatchObject({ status: 403 });
    expect(roomThreadRenameRefusal(opener, "bot-opener", ["bot-other"])).toMatchObject({ status: 404 });
  });

  it("refuses a thread with no record of who opened it", () => {
    expect(roomThreadRenameRefusal(undefined, "bot-opener", ["bot-opener"])).toMatchObject({ status: 404 });
    expect(roomThreadRenameRefusal({}, "bot-opener", ["bot-opener"])).toMatchObject({ status: 403 });
  });

  it("keeps the creator's name when another bot tries after it", () => {
    // the creator renames first: nothing refuses it
    expect(roomThreadRenameRefusal(opener, "bot-opener", ["bot-opener", "bot-other"])).toBeNull();
    // then another bot: refused, so the creator's name is what stands
    expect(roomThreadRenameRefusal(opener, "bot-other", ["bot-opener", "bot-other"])).toMatchObject({ status: 403 });
  });
});
