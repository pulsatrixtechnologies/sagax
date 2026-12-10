import { describe, expect, it, vi } from "vitest";
import type { RuntimeEvent } from "../../shared/runtime-events.ts";
import { createAgentCard, type AgentCardStore } from "./chat-widgets.ts";
import { forgetWritingAtTurnEdge } from "./writing-phases.ts";

const BOT = { id: "bot-scout", name: "Scout", color: "blue" as const };

function fakeStore(rooms: string[] = []) {
  const appended: unknown[] = [];
  const store: AgentCardStore = {
    groupByThread: (threadId) => (rooms.includes(threadId) ? { id: "room-1" } : undefined),
    messagesFor: () => [],
    appendMessage: (_thread, message) => { appended.push(message); return { ...message, id: "m1", at: 1 } as never; },
    patchMessage: () => null,
  };
  return { store, appended };
}

const widget = (...states: string[]) => ({
  type: "Card", presentation: "writing",
  phases: states.map((state, index) => ({ label: `Part ${index + 1}`, state })),
});

describe("show_widget presentation writing (D-20261209-004)", () => {
  it("sends the declared phases live, stores no message and keeps the turn going", () => {
    const { store, appended } = fakeStore();
    const events: RuntimeEvent[] = [];
    const publishRuntime = (event: RuntimeEvent) => { events.push(event); };
    vi.useFakeTimers();
    try {
      vi.setSystemTime(10_000);
      const first = createAgentCard({ store, bot: BOT, threadId: "t-write-1", input: { tool: "show_widget", widget: widget("active", "waiting") }, publishRuntime });
      expect(first).toEqual({ ok: true, messageId: "", live: true });
      vi.setSystemTime(16_000);
      createAgentCard({ store, bot: BOT, threadId: "t-write-1", input: { tool: "show_widget", widget: widget("done", "active") }, publishRuntime });
    } finally {
      vi.useRealTimers();
    }
    expect(appended).toEqual([]);
    expect(events.map((event) => event.type)).toEqual(["writing.phases", "writing.phases"]);
    expect(events[1]).toMatchObject({ threadId: "t-write-1", phases: [{ state: "done", durationMs: 6_000 }, { state: "active" }] });
    expect((events[1] as { phases: Array<{ durationMs?: number }> }).phases[1]!.durationMs).toBeUndefined();
  });

  it("refuses malformed phases, a room, and a host that cannot send them", () => {
    const { store } = fakeStore(["room-thread"]);
    const publishRuntime = vi.fn();
    expect(createAgentCard({ store, bot: BOT, threadId: "t-write-2", input: { tool: "show_widget", widget: widget("active") }, publishRuntime })).toMatchObject({ ok: false, status: 400 });
    expect(createAgentCard({ store, bot: BOT, threadId: "room-thread", input: { tool: "show_widget", widget: widget("active", "waiting") }, publishRuntime })).toMatchObject({ ok: false, status: 409 });
    expect(createAgentCard({ store, bot: BOT, threadId: "t-write-2", input: { tool: "show_widget", widget: widget("active", "waiting") } })).toMatchObject({ ok: false, status: 409 });
    expect(publishRuntime).not.toHaveBeenCalled();
  });

  it.each([
    ["stopped", { type: "turn.completed", ok: false, stopReason: "interrupted" }],
    ["failed", { type: "turn.completed", ok: false, stopReason: "error" }],
    ["finished with a phase left open", { type: "turn.completed", ok: true }],
    ["followed by a new turn whose end was never seen", { type: "turn.started" }],
  ])("a turn %s leaves no stamp to the next turn that declares the same labels", (_name, edge) => {
    const { store } = fakeStore();
    const events: RuntimeEvent[] = [];
    const publishRuntime = (event: RuntimeEvent) => { events.push(event); };
    const show = (...states: string[]) => createAgentCard({ store, bot: BOT, threadId: "t-write-3", input: { tool: "show_widget", widget: widget(...states) }, publishRuntime });
    const turnEdge = (threadId: string) => forgetWritingAtTurnEdge({ eventId: "e", provider: "test", threadId, createdAt: "", ...edge } as RuntimeEvent);
    vi.useFakeTimers();
    try {
      vi.setSystemTime(10_000);
      show("active", "waiting");
      // another conversation's turn changes nothing here
      turnEdge("t-other");
      vi.setSystemTime(12_000);
      show("done", "active");
      expect(events.at(-1)).toMatchObject({ phases: [{ state: "done", durationMs: 2_000 }, { state: "active" }] });
      // the turn ends there, its second phase still active
      turnEdge("t-write-3");
      // an hour of silence would have been needed before: the next turn comes ten minutes later, same labels
      vi.setSystemTime(612_000);
      show("done", "done");
    } finally {
      vi.useRealTimers();
    }
    const last = (events.at(-1) as { phases: Array<{ state: string; durationMs?: number }> }).phases;
    expect(last.map((phase) => phase.state)).toEqual(["done", "done"]);
    // it never saw these phases start: no duration, not the ten minutes between the two turns
    expect(last.map((phase) => phase.durationMs)).toEqual([undefined, undefined]);
  });
});
