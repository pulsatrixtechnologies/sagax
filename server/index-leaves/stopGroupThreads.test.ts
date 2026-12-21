// Room Stop must reach the engine that actually runs the turn even when the
// room's speaker map missed the running member: the live engine map is the
// authority, and a stop that found no engine says so instead of failing
// silently (the busyBotId fallback only ever covered the main thread).
import { describe, expect, it, vi } from "vitest";

import { createStopGroupThreads } from "./stopGroupThreads.ts";

type Engine = { adapter: { interruptTurn: (threadId: string) => Promise<void> } };

function hostStub(options: {
  busyBotId?: string | null;
  speakers?: Map<string, { botId: string; name: string; color: string }>;
  live?: Map<string, Engine>;
} = {}) {
  const live = options.live ?? new Map<string, Engine>();
  const host: Record<string, unknown> = {
    groupSpeakers: options.speakers ?? new Map(),
    store: { bot: () => ({ id: "b1" }) },
    runningTurnEngines: live,
    runningTurnInstance: (_bot: unknown, threadId: string) => live.get(threadId),
    cancelGroupTurnOperations: () => undefined,
    videoGenerations: { cancelThread: () => undefined },
    revokeInternalCapabilitiesForThread: () => undefined,
    closeOpenApprovals: () => undefined,
    reportBackgroundError: () => undefined,
  };
  const group = { id: "g1", threadId: "t-main", busyBotId: options.busyBotId ?? null } as never;
  const stop = createStopGroupThreads(() => host as never) as (
    g: never,
    threadIds: string[],
  ) => Promise<number>;
  return { group, stop };
}

describe("stopGroupThreads", () => {
  it("interrupts the live engine of a task thread the speaker map never named", async () => {
    const interruptTurn = vi.fn(async () => undefined);
    const { group, stop } = hostStub({ live: new Map([["t-task", { adapter: { interruptTurn } }]]) });
    await stop(group, ["t-task"]);
    expect(interruptTurn).toHaveBeenCalledWith("t-task");
  });

  it("still stops the member busyBotId names on the main thread", async () => {
    const interruptTurn = vi.fn(async () => undefined);
    const { group, stop } = hostStub({
      busyBotId: "b1",
      live: new Map([["t-main", { adapter: { interruptTurn } }]]),
    });
    await stop(group, ["t-main"]);
    expect(interruptTurn).toHaveBeenCalledWith("t-main");
  });

  it("interrupts the speaker map's member when the engine is live on the thread", async () => {
    const interruptTurn = vi.fn(async () => undefined);
    const { group, stop } = hostStub({
      speakers: new Map([["t-task", { botId: "b1", name: "Ada", color: "red" }]]),
      live: new Map([["t-task", { adapter: { interruptTurn } }]]),
    });
    await stop(group, ["t-task"]);
    expect(interruptTurn).toHaveBeenCalledWith("t-task");
  });

  it("reports how many threads it stopped, so a caller never fails silently", async () => {
    const engine: Engine = { adapter: { interruptTurn: vi.fn(async () => undefined) } };
    const { group, stop } = hostStub({ live: new Map([["t-task", engine]]) });
    expect(await stop(group, ["t-task", "t-idle"])).toBe(1);
  });
});