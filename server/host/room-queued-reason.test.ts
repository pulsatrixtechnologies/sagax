import { describe, expect, it } from "vitest";

import { roomQueuedReason, type RoomQueuedReasonDeps } from "./room-queued-reason.ts";

const ROOM_X = { id: "gx", name: "Room X", threadId: "x" };
const ROOM_Y = { id: "gy", name: "Room Y", threadId: "y" };
const rooms = new Map([[ROOM_X.id, ROOM_X], [ROOM_Y.id, ROOM_Y]]);
const threads = new Map([["x", ROOM_X], ["x1", ROOM_X], ["x2", ROOM_X], ["y", ROOM_Y], ["y1", ROOM_Y]]);
const speaker = (botId: string, name: string) => ({ botId, name });

function fixture(speakers: Record<string, { botId: string; name: string }>, visible = true): RoomQueuedReasonDeps & { asked: unknown[] } {
  const map = new Map(Object.entries(speakers));
  const asked: unknown[] = [];
  return {
    group: (id) => rooms.get(id), roomOfThread: (id) => threads.get(id), speaker: (id) => map.get(id), speakers: () => map,
    roomVisible: (room, threadId, speaker) => { asked.push([room.id, threadId, speaker.botId]); return visible; },
    asked,
  };
}

const node = (over: Partial<{ groupId: string; botId: string; threadId: string }> = {}) =>
  ({ groupId: ROOM_X.id, botId: "bot-bob", threadId: "x2", ...over });

describe("a queued room hand-off's reason", () => {
  it("names the speaker in the hand-off's own thread", () => {
    expect(roomQueuedReason(node(), fixture({ x2: speaker("bot-alice", "Alice") })))
      .toBe("waiting for Alice to finish its turn in this room");
  });

  it("names the room where the hand-off's own teammate is speaking, not a sibling thread's speaker", () => {
    const deps = fixture({ x1: speaker("bot-alice", "Alice"), y1: speaker("bot-bob", "Bob") });
    expect(roomQueuedReason(node(), deps)).toBe('waiting for Bob to finish its turn in the room "Room Y"');
    // Asked of that room, where that teammate speaks: the guard sees what it would name.
    expect(deps.asked).toEqual([["gy", "y1", "bot-bob"]]);
  });

  it("keeps another room's name from people behind the request who do not all see it", () => {
    const deps = fixture({ y1: speaker("bot-bob", "Bob") }, false);
    expect(roomQueuedReason(node(), deps)).toBe("waiting for Bob to finish its turn in another room");
    expect(roomQueuedReason(node(), deps)).not.toContain("Room Y");
  });

  it("names the teammate's own turn in this room when it is another thread of the same room", () => {
    const deps = fixture({ x1: speaker("bot-bob", "Bob") }, false);
    expect(roomQueuedReason(node(), deps)).toBe("waiting for Bob to finish its turn in this room");
    // The hand-off's own room needs no guard of its own: the hand-off went there.
    expect(deps.asked).toEqual([]);
  });

  it("says another conversation, not this room, when the teammate speaks in a thread no room owns", () => {
    const deps = fixture({ elsewhere: speaker("bot-bob", "Bob") });
    expect(roomQueuedReason(node(), deps)).toBe("waiting for Bob to finish its turn in another conversation");
    expect(deps.asked).toEqual([]);
  });

  it("keeps the caller's generic line when only another member speaks, or nobody does", () => {
    expect(roomQueuedReason(node(), fixture({ x1: speaker("bot-alice", "Alice") }))).toBeUndefined();
    expect(roomQueuedReason(node(), fixture({}))).toBeUndefined();
  });

  it("leaves a non-room hand-off, and a room that is gone, to the caller", () => {
    expect(roomQueuedReason(node({ groupId: undefined }), fixture({ x2: speaker("bot-alice", "Alice") }))).toBeUndefined();
    expect(roomQueuedReason(node({ groupId: "gone" }), fixture({ x2: speaker("bot-alice", "Alice") }))).toBeUndefined();
  });
});
