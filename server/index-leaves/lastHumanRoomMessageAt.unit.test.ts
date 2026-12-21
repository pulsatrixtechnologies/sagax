// Unit tests for server/index-leaves/lastHumanRoomMessageAt.ts (#6173).
// The leaf builds `lastHumanRoomMessageAt(group)` over a host supplied by
// `getHost`; everything it touches is `host.store.messagesFor(threadId)`.
// It returns the `at` of the newest message the person typed in the room
// themselves: `role: "user"`, `kind: "text"`, no `via`. Anything newer that
// fails one of those three tests is skipped, and the walk keeps going back.
import { describe, expect, it, vi } from "vitest";
import { createLastHumanRoomMessageAt } from "./lastHumanRoomMessageAt.ts";

const THREAD = "t-room";

function msg(over: Partial<{ role: "bot" | "user"; kind: string; via?: string; at: number }>) {
  return { id: `m${over.at}`, role: "user", kind: "text", ...over };
}

function makeHost(messages: unknown[]) {
  const messagesFor = vi.fn(() => messages);
  const host = { store: { messagesFor } };
  const lastHumanRoomMessageAt = createLastHumanRoomMessageAt(() => host);
  return { lastHumanRoomMessageAt, messagesFor };
}

function call(lastHumanRoomMessageAt: ReturnType<typeof makeHost>["lastHumanRoomMessageAt"], threadId = THREAD) {
  return lastHumanRoomMessageAt({ threadId });
}

describe("lastHumanRoomMessageAt unit", () => {
  it("counts replies to recent posts but ignores unrelated conversations", () => {
    const task = (threadId: string) => ({ threadId, title: threadId, createdAt: Date.now() });
    const messagesFor = (id: string) => id === "post"
      ? [{ ...msg({ role: "bot" }), peerPost: {} }, msg({ at: 20 }), msg({ via: "api", at: 40 })]
      : [msg({ at: id === THREAD ? 10 : 30 })];
    const latest = createLastHumanRoomMessageAt(() => ({ store: { messagesFor } }));
    expect(latest({ threadId: THREAD, tasks: [task("post"), task("other")] })).toBe(20);
  });

  it("returns the at of the newest person-typed text message", () => {
    const messages = [msg({ at: 100 }), msg({ at: 200, via: "call" }), msg({ at: 300 }), msg({ at: 400 })];
    const h = makeHost(messages);
    expect(call(h.lastHumanRoomMessageAt)).toBe(400);
  });

  it("walks from the end: the last qualified message wins, not the first", () => {
    const messages = [msg({ at: 1 }), msg({ at: 2 }), msg({ at: 3 }), msg({ at: 4 })];
    const h = makeHost(messages);
    expect(call(h.lastHumanRoomMessageAt)).toBe(4);
  });

  it("skips a newer message that came in with via set (api, call or sms)", () => {
    const messages = [
      msg({ at: 10 }),
      msg({ at: 20, via: "api" }),
      msg({ at: 30, via: "call" }),
      msg({ at: 40, via: "sms" }),
    ];
    const h = makeHost(messages);
    expect(call(h.lastHumanRoomMessageAt)).toBe(10);
  });

  it("skips a newer message of any other kind", () => {
    const kinds = ["options", "activity", "secret", "compaction", "digest", "nudge", "roster", "widget", "app"];
    const messages = [msg({ at: 50 })];
    for (const [i, kind] of kinds.entries()) messages.push(msg({ at: 60 + i, kind }));
    const h = makeHost(messages);
    expect(call(h.lastHumanRoomMessageAt)).toBe(50);
  });

  it("skips a newer message whose role is not user", () => {
    const messages = [msg({ at: 50 }), msg({ at: 60, role: "bot" }), msg({ at: 70, role: "bot" })];
    const h = makeHost(messages);
    expect(call(h.lastHumanRoomMessageAt)).toBe(50);
  });

  it("returns undefined on an empty room", () => {
    const h = makeHost([]);
    expect(call(h.lastHumanRoomMessageAt)).toBeUndefined();
  });

  it("returns undefined when no message qualifies", () => {
    const messages = [
      msg({ at: 1, role: "bot" }),
      msg({ at: 2, kind: "activity" }),
      msg({ at: 3, via: "sms" }),
    ];
    const h = makeHost(messages);
    expect(call(h.lastHumanRoomMessageAt)).toBeUndefined();
  });

  it("calls store.messagesFor once, with group.threadId", () => {
    const h = makeHost([msg({ at: 7 })]);
    call(h.lastHumanRoomMessageAt, "t-other");
    expect(h.messagesFor).toHaveBeenCalledTimes(1);
    expect(h.messagesFor).toHaveBeenCalledWith("t-other");
  });
});