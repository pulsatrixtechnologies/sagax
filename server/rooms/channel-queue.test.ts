import { describe, expect, it, vi } from "vitest";

import {
  _queuedChannelCount,
  cancelChannelMessage,
  drainChannelMessages,
  headChannelGroup,
  holdChannelQueue,
  queuedChannelMessage,
  queueChannelMessage,
  restoreChannelMessages,
  restoreHeldChannelQueue,
  resolveHeldReplyTarget,
  settleHeldChannelQueueHead,
  type ChannelQueueItem,
  channelItemLine,
} from "./channel-queue.ts";
import { saveChatFollowup } from "../messages/message-db.ts";

describe("channel queue batches", () => {
  const item = (id: string, options: Partial<ChannelQueueItem> = {}): ChannelQueueItem => ({
    id, text: id, mode: "chat", queuedAt: 1_000, ...options,
  });

  it.each([
    ["quoted then unquoted", "reply-a", undefined, 1],
    ["unquoted then quoted", undefined, "reply-a", 1],
    ["different replies", "reply-a", "reply-b", 1],
    ["the same reply", "reply-a", "reply-a", 2],
    ["both unquoted", undefined, undefined, 2],
  ] as const)("drains %s messages by their reply target", (name, firstReply, secondReply, count) => {
    const groupId = `group-drain-${name}`;
    const threadId = `thread-drain-${name}`;
    const first = queueChannelMessage(groupId, threadId, "first", { replyToId: firstReply });
    const second = queueChannelMessage(groupId, threadId, "second", { replyToId: secondReply });
    const run = vi.fn();
    try {
      drainChannelMessages((_groupId, candidate) => candidate !== threadId, run);
      expect(run).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        items: [first, second].slice(0, count).map(({ id }) => expect.objectContaining({ id })),
      }));
    } finally {
      cancelChannelMessage(groupId, first.id);
      cancelChannelMessage(groupId, second.id);
    }
  });

  it("a line nothing proves the sender of drains and steers alone, and keeps what it is through a restart", () => {
    const unproven = { unproven: true as const, unprovenBy: "text-a", provenance: "unproven" as const };
    const lines = [item("first", { typed: true, provenance: "person" }), item("second", { ...unproven, queuedAt: 1_001 }), item("third", { queuedAt: 1_002 })];
    expect(headChannelGroup(lines).map(({ id }) => id)).toEqual(["first"]);
    expect(headChannelGroup(lines.slice(1)).map(({ id }) => id)).toEqual(["second"]);
    const outside = [item("first", { provenance: "unproven" }), item("second", { provenance: "person", queuedAt: 1_001 })];
    expect(headChannelGroup(outside).map(({ id }) => id)).toEqual(["first"]);
    const { id } = queueChannelMessage("group-unproven", "thread-unproven", "Tidy up.", { ...unproven, sendId: "send-unproven-0001" });
    try {
      restoreChannelMessages();
      expect(channelItemLine(queuedChannelMessage("group-unproven", "thread-unproven", "send-unproven-0001")!)).toMatchObject({ role: "user", ...unproven });
    } finally {
      cancelChannelMessage("group-unproven", id);
    }
  });

  it.each([
    ["quoted then unquoted", "reply-a", undefined],
    ["unquoted then quoted", undefined, "reply-a"],
    ["different replies", "reply-a", "reply-b"],
    ["the same reply", "reply-a", "reply-a"],
    ["both unquoted", undefined, undefined],
  ] as const)("steers %s messages in the same person's burst", (_name, firstReply, secondReply) => {
    const first = item("first", { replyToId: firstReply });
    const second = item("second", { replyToId: secondReply, queuedAt: 1_001 });
    expect(headChannelGroup([first, second])).toEqual([first, second]);
  });
});

describe("channel queue", () => {
  it("keeps readable citation prompts byte-for-byte through room queue and steer hold", () => {
    const prompt = '<!--omb-citation-v1:fixture-->\n> Quoted message:\n> multiline 🐭\n>   code\n\nComment:\nCheck it';
    const queued = queueChannelMessage("group-citation", "thread-citation", prompt);
    const held = holdChannelQueue("group-citation", "thread-citation", queued.id)!;
    expect(held.items[0].text).toBe(prompt);
    restoreHeldChannelQueue(held);
    const run = vi.fn();
    drainChannelMessages(() => false, run);
    expect(run).toHaveBeenCalledWith(expect.objectContaining({
      items: [expect.objectContaining({ text: prompt })],
    }));
  });

  it("keeps messages off the running channel and drains one follow-up at a time", () => {
    let working = true;
    const run = vi.fn(() => {
      working = true;
    });
    const first = queueChannelMessage("group-a", "thread-a", "first follow-up", {
      sendId: "send_first_123456",
    });
    queueChannelMessage("group-a", "thread-a", "second follow-up", {
      sendId: "send_second_123456",
      mode: "goal",
    });

    drainChannelMessages(() => working, run);
    expect(run).not.toHaveBeenCalled();
    expect(_queuedChannelCount("thread-a")).toBe(2);
    expect(queuedChannelMessage("group-a", "thread-a", "send_first_123456")?.id).toBe(first.id);

    working = false;
    drainChannelMessages(() => working, run);
    expect(run).toHaveBeenCalledOnce();
    expect(run).toHaveBeenLastCalledWith(expect.objectContaining({
      groupId: "group-a",
      threadId: "thread-a",
      // M2: the drain hands the run the leading coalesced group; a chat
      // item never merges with the goal item behind it
      items: [expect.objectContaining({ text: "first follow-up", mode: "chat" })],
    }));
    expect(_queuedChannelCount("thread-a")).toBe(1);

    working = false;
    drainChannelMessages(() => working, run);
    expect(run).toHaveBeenCalledTimes(2);
    expect(run).toHaveBeenLastCalledWith(expect.objectContaining({
      items: [expect.objectContaining({ text: "second follow-up", mode: "goal" })],
    }));
    expect(_queuedChannelCount("thread-a")).toBe(0);
  });

  it("hands the drain who sent a queued message, through a restart too", () => {
    queueChannelMessage("group-sender", "thread-sender", "from the paired person", { sender: { name: "Priya" }, typed: false, pressedOn: { threadId: "t-1", messageId: "m-1" } });
    queueChannelMessage("group-sender", "thread-sender", "from the owner");
    restoreChannelMessages(); // a restart reads the name back from the durable row

    const run = vi.fn();
    drainChannelMessages(() => false, run);
    expect(run).toHaveBeenCalledWith(expect.objectContaining({
      threadId: "thread-sender",
      items: [expect.objectContaining({ text: "from the paired person", sender: { name: "Priya" }, typed: false, pressedOn: { threadId: "t-1", messageId: "m-1" } })],
    }));
    expect(channelItemLine(run.mock.calls[0]![0].items[0]), "the line it becomes").toMatchObject({
      role: "user", kind: "text", text: "from the paired person", sender: { name: "Priya" }, typed: false, pressedOn: { threadId: "t-1", messageId: "m-1" },
    });
    drainChannelMessages(() => false, run);
    const owner = run.mock.calls.map(([input]) => input.items[0]).find((item) => item.text === "from the owner");
    expect(owner).toBeDefined();
    expect(owner.sender).toBeUndefined();
  });

  it("keeps who sent the head of a held queue, so a room steer can still name them", () => {
    const head = queueChannelMessage("group-sender-held", "thread-sender-held", "steer me", { sender: { name: "Priya" } });
    const held = holdChannelQueue("group-sender-held", "thread-sender-held", head.id);
    expect(held?.items[0].sender).toEqual({ name: "Priya" });
    settleHeldChannelQueueHead(held!);
  });

  it("still loads and drains a durable row written before senders were kept", () => {
    saveChatFollowup({
      id: "legacy-channel-followup-without-sender", kind: "channel", ownerId: "group-legacy", threadId: "thread-legacy",
      payload: { text: "queued by an older build", mode: "chat" },
    });
    expect(() => restoreChannelMessages()).not.toThrow();
    const run = vi.fn();
    drainChannelMessages(() => false, run);
    const legacy = run.mock.calls.map(([input]) => input).find((input) => input.threadId === "thread-legacy")?.items[0];
    expect(legacy).toMatchObject({ id: "legacy-channel-followup-without-sender", text: "queued by an older build", mode: "chat" });
    expect(legacy.sender).toBeUndefined();
  });

  it("cancels only the requested channel message", () => {
    const keep = queueChannelMessage("group-b", "thread-b", "keep");
    const drop = queueChannelMessage("group-b", "thread-b", "drop");

    expect(cancelChannelMessage("group-b", drop.id)).toBe(true);
    expect(cancelChannelMessage("group-b", drop.id)).toBe(false);
    expect(_queuedChannelCount("thread-b")).toBe(1);

    const run = vi.fn();
    drainChannelMessages(() => false, run);
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ items: [expect.objectContaining({ id: keep.id, text: "keep" })] }));
  });

  it("lifts the whole queue atomically for a live steer, so a settle cannot drain it too", () => {
    const head = queueChannelMessage("group-c", "thread-c", "steer me");
    queueChannelMessage("group-c", "thread-c", "behind the head");

    // A hold for words that are not this queue's, or another room's queue,
    // changes nothing.
    expect(holdChannelQueue("group-c", "thread-c", "unknown")).toBeNull();
    expect(holdChannelQueue("group-other", "thread-c", head.id)).toBeNull();
    expect(_queuedChannelCount("thread-c")).toBe(2);

    const held = holdChannelQueue("group-c", "thread-c", head.id);
    expect(held?.items.map((item) => item.id)).toEqual([head.id, expect.any(String)]);
    // The entry left the map: a drain firing while the adapter is still
    // thinking can never double-dispatch the held words.
    expect(_queuedChannelCount("thread-c")).toBe(0);
    const run = vi.fn();
    drainChannelMessages(() => false, run);
    expect(run).not.toHaveBeenCalled();

    restoreHeldChannelQueue(held!);
    expect(_queuedChannelCount("thread-c")).toBe(2);
    // Leave the shared map clean for the tests that follow.
    for (const item of held!.items) cancelChannelMessage("group-c", item.id);
    expect(_queuedChannelCount("thread-c")).toBe(0);
  });

  it("refuses to lift the queue when the request names a later item, not the head", () => {
    const head = queueChannelMessage("group-f", "thread-f", "the head must stay");
    const later = queueChannelMessage("group-f", "thread-f", "named by the request");

    // The steer path settles the head group; a hold granted for a later id
    // would steer and delete the head's words instead. Nothing may move.
    expect(holdChannelQueue("group-f", "thread-f", later.id)).toBeNull();
    expect(_queuedChannelCount("thread-f")).toBe(2);
    const run = vi.fn();
    drainChannelMessages(() => false, run);
    // M2: same-sender contiguous items drain as ONE coalesced group
    expect(run).toHaveBeenCalledWith(expect.objectContaining({
      items: [
        expect.objectContaining({ id: head.id, text: "the head must stay" }),
        expect.objectContaining({ id: later.id, text: "named by the request" }),
      ],
    }));
    expect(run).toHaveBeenCalledTimes(1);
    expect(_queuedChannelCount("thread-f")).toBe(0);
  });

  it("restores a refused steer behind words that queued while the hold was open", () => {
    const first = queueChannelMessage("group-d", "thread-d", "refused head");
    const held = holdChannelQueue("group-d", "thread-d", first.id)!;
    // The room kept accepting sends while the steer was in flight.
    const late = queueChannelMessage("group-d", "thread-d", "arrived during the hold", {
      sendId: "send_late_123456",
    });

    restoreHeldChannelQueue(held);
    const run = vi.fn();
    drainChannelMessages(() => false, run);
    expect(run).toHaveBeenCalledTimes(1);
    // M2: the words that queued during the hold are the same sender inside
    // the window, so the restored head drains as one coalesced item with them
    expect(run).toHaveBeenCalledWith(expect.objectContaining({
      items: [
        expect.objectContaining({ id: first.id }),
        expect.objectContaining({ id: late.id, sendId: "send_late_123456" }),
      ],
    }));
    expect(_queuedChannelCount("thread-d")).toBe(0);
  });

  it("restores the held queue when the head's reply target can no longer be resolved", () => {
    const head = queueChannelMessage("group-h", "thread-h", "reply to a vanished message", {
      replyToId: "msg_gone",
    });
    const held = holdChannelQueue("group-h", "thread-h", head.id)!;
    expect(_queuedChannelCount("thread-h")).toBe(0);

    // The steer route resolves the reply target while the queue is lifted;
    // a target that drifted out of the transcript must put the words back.
    expect(() =>
      resolveHeldReplyTarget(held, () => {
        throw new Error("the message being replied to is no longer available");
      }),
    ).toThrow("no longer available");
    expect(_queuedChannelCount("thread-h")).toBe(1);
    const run = vi.fn();
    drainChannelMessages(() => false, run);
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ items: [expect.objectContaining({ id: head.id, replyToId: "msg_gone" })] }));
    cancelChannelMessage("group-h", head.id);
  });

  it("settles only the steered head and re-queues the tail for the room drain", () => {
    const head = queueChannelMessage("group-e", "thread-e", "folded into the running turn");
    // a different sender: M2 steers the head GROUP, so the tail must not be
    // part of it to still test the requeue
    const tail = queueChannelMessage("group-e", "thread-e", "still waits its own turn", { sender: { name: "Priya" } });
    const held = holdChannelQueue("group-e", "thread-e", head.id)!;

    settleHeldChannelQueueHead(held);
    // The steered words are gone for good: a restart or drain must not
    // replay them as a fresh follow-up.
    const run = vi.fn();
    drainChannelMessages(() => false, run);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ items: [expect.objectContaining({ id: tail.id, text: "still waits its own turn" })] }));
    expect(_queuedChannelCount("thread-e")).toBe(0);
  });

  it("drains an idle thread queue while another thread in the same group is working", () => {
    const item1 = queueChannelMessage("group-multi", "thread-busy", "waits for busy thread to settle");
    const item2 = queueChannelMessage("group-multi", "thread-idle", "runs immediately in idle thread");

    const run = vi.fn();
    drainChannelMessages((_groupId, threadId) => threadId === "thread-busy", run);

    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ threadId: "thread-idle", items: [expect.objectContaining({ id: item2.id })] }));
    expect(_queuedChannelCount("thread-busy")).toBe(1);
    expect(_queuedChannelCount("thread-idle")).toBe(0);

    cancelChannelMessage("group-multi", item1.id);
  });
});
