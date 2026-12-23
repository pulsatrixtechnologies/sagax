import { describe, expect, it } from "vitest";
import { roomMessagePin, roomSpeakerIds, roomThreadSpeakerId, roomThreadWorking, roomThreadsWorkingElsewhere } from "./room-threads";
import type { Group } from "@/state/store";

type Room = Pick<Group, "threadId" | "working" | "busyBotId" | "tasks">;

describe("room thread state", () => {
  // The room's open thread is idle while two others run side by side; the
  // room-level flag counts every thread, busyBotId only the open one's.
  const room: Room = {
    threadId: "open",
    working: true,
    busyBotId: null,
    tasks: [
      { threadId: "open", title: "Open", createdAt: 1, working: false, busyBotId: null },
      { threadId: "goal", title: "Goal", createdAt: 2, working: true, busyBotId: null },
      { threadId: "draft", title: "Draft", createdAt: 3, working: true, busyBotId: "pixel" },
    ],
  };

  it("reads and changes only the thread shown in a split pane", () => {
    const pane = { ...room, id: "room", threadId: "draft", pinnedMessageId: "first",
      tasks: room.tasks!.map(task => ({ ...task, pinnedMessageId: task.threadId === "draft" ? "second" : "first" })) };
    const pin = roomMessagePin(pane);
    expect(pin.id).toBe("second");
    expect(pin.set(null)).toEqual({ type: "updateGroupTask", groupId: "room", threadId: "draft", patch: { pinnedMessageId: null } });
    expect(roomMessagePin({ ...pane, dm: true, peopleDm: true }).set("new")).toEqual({
      type: "updateGroupTask", groupId: "room", threadId: "draft", patch: { pinnedMessageId: "new" },
    });
    expect(roomMessagePin({ ...pane, dm: true, tasks: undefined }).set(null)).toEqual({
      type: "patchGroup", groupId: "room", patch: { pinnedMessageId: "" },
    });
  });

  it("reads each thread's own work and speaker, not the room's", () => {
    expect(roomThreadWorking(room, "open")).toBe(false);
    expect(roomThreadWorking(room, "goal")).toBe(true);
    expect(roomThreadWorking(room, "draft")).toBe(true);
    expect(roomThreadSpeakerId(room, "open")).toBeNull();
    expect(roomThreadSpeakerId(room, "draft")).toBe("pixel");
    expect(roomThreadsWorkingElsewhere(room)).toBe(2);
  });

  it("lists every member speaking anywhere in the room once, the open thread's first", () => {
    expect(roomSpeakerIds(room)).toEqual(["pixel"]);
    expect(roomSpeakerIds({
      ...room,
      busyBotId: "scout",
      tasks: [
        { threadId: "open", title: "Open", createdAt: 1, working: true, busyBotId: "scout" },
        { threadId: "draft", title: "Draft", createdAt: 3, working: true, busyBotId: "pixel" },
      ],
    })).toEqual(["scout", "pixel"]);
  });

  it("falls back to the room's own fields for a server that ran one thread at a time", () => {
    const legacy: Room = {
      threadId: "open",
      working: true,
      busyBotId: "scout",
      tasks: [
        { threadId: "open", title: "Open", createdAt: 1 },
        { threadId: "other", title: "Other", createdAt: 2 },
      ],
    };
    expect(roomThreadWorking(legacy, "open")).toBe(true);
    expect(roomThreadWorking(legacy, "other")).toBe(false);
    expect(roomThreadSpeakerId(legacy, "open")).toBe("scout");
    expect(roomThreadSpeakerId(legacy, "other")).toBeNull();
    expect(roomThreadsWorkingElsewhere(legacy)).toBe(0);
    // a bot-to-bot channel has no task list at all
    expect(roomThreadWorking({ threadId: "dm", working: true }, "dm")).toBe(true);
  });
});
