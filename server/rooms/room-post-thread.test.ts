import { describe, expect, it, vi } from "vitest";

import { roomPostThread } from "./room-post-thread.ts";

const room = { id: "room-1", threadId: "thread-current" };
const storeWith = (archivedAt?: number, fresh: { threadId: string } | null = { threadId: "thread-new" }) => ({
  activeGroupTask: vi.fn(() => ({ threadId: room.threadId, ...(archivedAt ? { archivedAt } : {}) })),
  createGroupTask: vi.fn(() => fresh),
});

describe("roomPostThread", () => {
  it("opens a fresh thread when the room's current thread is archived", () => {
    const store = storeWith(1);
    expect(roomPostThread(store, room, false)).toBe("thread-new");
    expect(store.createGroupTask).toHaveBeenCalledWith(room.id, undefined, true);
  });

  it("starts a separate post without replacing the active conversation", () => {
    const store = storeWith();
    expect(roomPostThread(store, room, false)).toBe("thread-new");
    expect(store.createGroupTask).toHaveBeenCalledWith(room.id, undefined, false);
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
});
