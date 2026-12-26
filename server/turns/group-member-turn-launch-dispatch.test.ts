// #10724: the two failure paths of the room member dispatch that the e2e
// fault suite cannot see from outside: a throw in the synchronous setup (the
// inline catch, not the chained one on the promise) and a failure row that
// cannot be saved (the report and the release still run, and the server log
// keeps the trace of both failures). Driven over a minimal fake host: only
// the members this failure path touches.
import { describe, expect, it, vi } from "vitest";

import { createBeginRoomMemberOutcome } from "./group-member-turn-launch-dispatch.ts";
import type { GroupMemberTurnCtx } from "./group-member-turn-ctx.ts";
import type { GroupMemberTurnHost } from "./group-member-turn-types.ts";

class FakeDeadline {
  start(): void {}
  stop(): void {}
  setWaitingOnHuman(_waiting: boolean): void {}
}

interface Calls {
  appended: Array<{ tool?: { ok?: boolean } }>;
  clearedHandshake: string[];
  settled: string[];
  onDispatchError: ReturnType<typeof vi.fn>;
}

function launch(faults: { setupThrows?: boolean; failureRowThrows?: boolean }): { outcome: Promise<unknown>; calls: Calls } {
  const calls: Calls = { appended: [], clearedHandshake: [], settled: [], onDispatchError: vi.fn() };
  const threadId = "t-1";
  const bot = { id: "b-1", name: "Rob", color: "red" };
  const group = { id: "g-1" };
  const store = {
    group: () => group,
    groupTaskByThread: () => undefined,
    appendMessage: (_thread: string, message: { tool?: { ok?: boolean } }) => {
      calls.appended.push(message);
      if (faults.failureRowThrows && message.tool?.ok === false) throw new Error("test fault: the failure row append throws");
    },
  };
  const host = {
    IDENTITY: { kind: "sagax" },
    EngineAccessLost: class extends Error {},
    RoomTurnDeadline: FakeDeadline,
    randomUUID: () => "uuid-1",
    supportsWorkspaceFiles: () => true,
    store,
    roomTurnTimeoutMinutes: () => 30,
    effectiveRoomTurnTimeoutMinutes: (minutes: number) => minutes,
    bus: { subscribe: () => () => {} },
    roomStallCompletions: { register: () => () => {} },
    clearHeldReplay: () => { if (faults.setupThrows) throw new Error("test fault: the dispatch setup throws synchronously"); },
    clearCancelledProviderHandshake: (id: string) => { calls.clearedHandshake.push(id); },
    failedTurnTool: (message: string) => ({ name: `error: ${message}`, ok: false }),
    watchdog: { settle: (id: string) => { calls.settled.push(id); } },
  };
  const ctx = {
    threadId, bot, group, groupId: group.id, readyBot: bot, readyGroup: group,
    instance: { driverKind: "claudeAgent" },
    onDispatchError: calls.onDispatchError,
    unregisterSetupStall: () => {},
  };
  const outcome = createBeginRoomMemberOutcome(host as unknown as GroupMemberTurnHost)(ctx as unknown as GroupMemberTurnCtx);
  return { outcome, calls };
}

describe("room member dispatch: the inline failure paths (#10724)", () => {
  it("a throw in the synchronous setup takes the inline failure path, reports it and releases the room", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { outcome, calls } = launch({ setupThrows: true });
      await expect(outcome).resolves.toBe("dispatch_failed");
      expect(calls.onDispatchError).toHaveBeenCalledWith("test fault: the dispatch setup throws synchronously");
      expect(calls.appended).toHaveLength(1);
      expect(calls.appended[0]?.tool).toMatchObject({ ok: false });
      expect(calls.clearedHandshake).toEqual(["t-1"]);
      expect(calls.settled).toEqual(["t-1"]);
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });

  it("a failure row that cannot be saved still reports and releases, and the server log keeps both failures", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { outcome, calls } = launch({ setupThrows: true, failureRowThrows: true });
      await expect(outcome).resolves.toBe("dispatch_failed");
      expect(calls.onDispatchError).toHaveBeenCalledWith("test fault: the dispatch setup throws synchronously");
      expect(calls.settled).toEqual(["t-1"]);
      expect(log).toHaveBeenCalledTimes(1);
      expect(log).toHaveBeenCalledWith(expect.stringContaining("test fault: the dispatch setup throws synchronously"));
      expect(log).toHaveBeenCalledWith(expect.stringContaining("test fault: the failure row append throws"));
    } finally {
      log.mockRestore();
    }
  });
});
