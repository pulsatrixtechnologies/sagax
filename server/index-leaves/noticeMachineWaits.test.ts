// A turn held for a computer that never takes it must not leave the
// conversation silent. One line, naming that computer in the owner's 1:1, and
// never a line per sweep. A busy computer says it is busy, not silent.
import { describe, expect, it } from "vitest";

import { workerKey } from "../worker-lifecycle.ts";
import { MACHINE_TURN_WAIT_MS } from "../workers.ts";
import { createNoticeMachineWaits } from "./noticeMachineWaits.ts";

const HELD_AT = 1_000;
const row = { messageId: "m-1", deviceId: "demo-mac", userId: "morgan@example.test", authorId: "p_morgan", started: false, heldAt: HELD_AT, botId: "bot-desk" };

function waitingServer(overrides: { online?: boolean; extra?: typeof row[]; inflight?: Map<string, string[]> } = {}) {
  const appended: { threadId: string; row: Record<string, any> }[] = [];
  const queued = [{ ...row }, ...(overrides.extra ?? [])];
  const host = {
    get queuedWorkerTurns() { return queued; },
    get registeredWorkers() {
      return (overrides.online === false
        ? [{ deviceId: "demo-mac", userId: "morgan@example.test", online: false, name: "Demo Mac" }]
        : [{ deviceId: "demo-mac", userId: "morgan@example.test", online: true, name: "Demo Mac" }]) as unknown as never;
    },
    get inflightWorkerTurns() {
      return overrides.inflight ?? new Map();
    },
    locateChannelMessage: () => ({ threadId: "thread-1" }),
    store: {
      bot: (id: string) => (id === "bot-desk" ? { id, name: "Desk Bot", color: "blue", threadId: "thread-1", host: { kind: "machine", userId: "morgan@example.test", deviceId: "demo-mac" } } : undefined),
      appendMessage: (threadId: string, message: Record<string, any>) => {
        const id = `act-${appended.length + 1}`;
        appended.push({ threadId, row: { ...message, id } });
        return { id };
      },
    },
  };
  return { notice: createNoticeMachineWaits(() => host as never), appended, queued };
}

describe("a turn waiting on a computer", () => {
  it("says so, once, naming the computer, once the wait is past the short window", () => {
    const wait = waitingServer();
    wait.notice(HELD_AT + MACHINE_TURN_WAIT_MS);
    expect(wait.appended).toHaveLength(1);
    const tool = wait.appended[0]?.row?.tool;
    expect(wait.appended[0]?.threadId).toBe("thread-1");
    expect(wait.appended[0]?.row).toMatchObject({ role: "bot", kind: "activity", from: { botId: "bot-desk" } });
    expect(tool?.machineTurn).toMatchObject({ stage: "notTaken", deviceName: "Demo Mac" });
    expect(String(tool?.name ?? "")).toContain("Demo Mac");
    expect(String(tool?.name ?? "")).toMatch(/organization server/);
    wait.notice(HELD_AT + MACHINE_TURN_WAIT_MS + 60_000);
    expect(wait.appended).toHaveLength(1);
  });

  it("says the computer is busy when another turn is already in flight", () => {
    const wait = waitingServer({ inflight: new Map([[workerKey(row), ["other-turn"]]]) });
    wait.notice(HELD_AT + MACHINE_TURN_WAIT_MS);
    expect(wait.appended).toHaveLength(1);
    expect(wait.appended[0]?.row?.tool?.machineTurn?.stage).toBe("busy");
    expect(String(wait.appended[0]?.row?.tool?.name ?? "")).toMatch(/busy/i);
  });

  it("ignores another person's in-flight turns on the same device id", () => {
    const other = workerKey({ deviceId: row.deviceId, userId: "ada@example.test" });
    const wait = waitingServer({ inflight: new Map([[other, ["other-turn"]]]) });
    wait.notice(HELD_AT + MACHINE_TURN_WAIT_MS);
    expect(wait.appended[0]?.row?.tool?.machineTurn?.stage).toBe("notTaken");
  });

  it("keeps quiet while the computer still has time, and after it took the turn", () => {
    const wait = waitingServer();
    wait.notice(HELD_AT + 1_000);
    expect(wait.appended).toEqual([]);
    const taken = waitingServer({ extra: [{ ...row, messageId: "m-2", started: true }] });
    taken.notice(HELD_AT + MACHINE_TURN_WAIT_MS * 4);
    expect(taken.appended).toHaveLength(1);
    expect(String(taken.appended[0]?.row?.tool?.name ?? "")).not.toContain("m-2");
  });

  it("names the computer the same way whether it is on or off", () => {
    const on = waitingServer();
    on.notice(HELD_AT + MACHINE_TURN_WAIT_MS);
    const off = waitingServer({ online: false });
    off.notice(HELD_AT + MACHINE_TURN_WAIT_MS);
    expect(String(off.appended[0]?.row?.tool?.name ?? "")).toContain("Demo Mac");
    expect(off.appended).toHaveLength(1);
  });
});
