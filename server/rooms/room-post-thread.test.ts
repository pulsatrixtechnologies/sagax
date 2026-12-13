import { describe, expect, it, vi } from "vitest";

import { roomPostThread } from "./room-post-thread.ts";

const room = { id: "room-1", threadId: "thread-archived" };
const storeWith = (archivedAt?: number, fresh: { threadId: string } | null = { threadId: "thread-new" }) => ({
  activeGroupTask: vi.fn(() => ({ threadId: room.threadId, ...(archivedAt ? { archivedAt } : {}) })),
  createGroupTask: vi.fn(() => fresh),
  titleGroupTaskFromFirstMessage: vi.fn(),
});

describe("roomPostThread", () => {
  it("opens a titled fresh thread when the room's current thread is archived", () => {
    const store = storeWith(1);
    expect(roomPostThread(store, room, "hello")).toBe("thread-new");
    expect(store.titleGroupTaskFromFirstMessage).toHaveBeenCalledWith(room.id, "hello", "thread-new");
  });

  it("keeps the current thread when it is not archived", () => {
    const store = storeWith();
    expect(roomPostThread(store, room, "hello")).toBe(room.threadId);
    expect(store.createGroupTask).not.toHaveBeenCalled();
  });

  it("keeps the one thread of a room that takes no new thread", () => {
    const store = storeWith(1, null);
    expect(roomPostThread(store, room, "hello")).toBe(room.threadId);
    expect(store.titleGroupTaskFromFirstMessage).not.toHaveBeenCalled();
  });
});
