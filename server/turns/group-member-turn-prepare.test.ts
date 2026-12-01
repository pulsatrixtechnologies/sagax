// #5968: a room turn for a bot that runs on a person's computer is held, not run. This executes the held
// path through the real factory: the file is not type-checked, so only running it shows a broken name.
import { describe, expect, it, vi } from "vitest";

import { destinationForBot, enqueueOfflineTurn, type DeviceQueuedTurn, type Worker } from "../workers.ts";
import { createPrepareGroupMemberTurn } from "./group-member-turn-prepare.ts";
import type { GroupMemberTurnHost } from "./group-member-turn-types.ts";

const OFFLINE_NOTE = "This bot runs on a computer that is off.";
const bot = { id: "bot-ada", name: "Ada", host: { kind: "machine", userId: "morgan@example.test", deviceId: "demo-computer" } };
const room = { id: "room-1", threadId: "room-main", dm: true };
const earlier: DeviceQueuedTurn = { messageId: "m-earlier", deviceId: "demo-computer", userId: "morgan@example.test", authorId: "p_morgan", started: false, botId: "bot-other" };

function heldRoomTurn(workers: Worker[]) {
  // the server's two lists are `let`s replaced on every write
  let queued: DeviceQueuedTurn[] = [earlier];
  const appendMessage = vi.fn();
  const host = {
    MACHINE_OFFLINE_NOTE: OFFLINE_NOTE,
    destinationForBot,
    enqueueOfflineTurn,
    localPrincipalId: () => "p_local",
    replaceQueuedWorkerTurns: (next: DeviceQueuedTurn[]) => { queued = next; },
    get registeredWorkers() { return workers; },
    get queuedWorkerTurns() { return queued; },
    workspaceMaintenance: { active: false },
    store: {
      bot: (id: string) => (id === bot.id ? bot : undefined),
      group: (id: string) => (id === room.id ? room : undefined),
      messagesFor: () => [{ id: "m-held", sender: { id: "p_ada" } }],
      appendMessage,
    },
  } as unknown as GroupMemberTurnHost;
  const orchestration = { result: { outcome: "pending", replyText: "x", stopReason: "y" } };
  const spoken = new Set<string>();
  const run = () => createPrepareGroupMemberTurn(host)({
    groupId: room.id, threadId: room.threadId, botId: bot.id, spoken, heldTurnId: "m-held", orchestration, isCancelled: () => false,
  });
  return { run, orchestration, spoken, appendMessage, queued: () => queued };
}

const heldTurn = { messageId: "m-held", deviceId: "demo-computer", userId: "morgan@example.test", authorId: "p_ada", started: false, botId: "bot-ada" };

describe("a room turn for a bot that runs on a person's computer", () => {
  it("is held for a computer that is registered but off, after the turns already waiting", async () => {
    const turn = heldRoomTurn([{ deviceId: "demo-computer", userId: "morgan@example.test", online: false }]);
    await expect(turn.run()).resolves.toEqual({ kind: "return", value: true });
    expect(turn.orchestration.result).toEqual({ outcome: "held", replyText: "", stopReason: null });
    expect(turn.queued()).toEqual([earlier, heldTurn]);
    expect(turn.spoken.has(bot.id)).toBe(true);
    expect(turn.appendMessage).toHaveBeenCalledWith(room.threadId, { role: "bot", kind: "activity", tool: { name: OFFLINE_NOTE, ok: false } });
    // the same turn held again is not queued twice
    await turn.run();
    expect(turn.queued()).toEqual([earlier, heldTurn]);
  });

  it("is held for a computer that is on, without the note that says it is off", async () => {
    const turn = heldRoomTurn([{ deviceId: "demo-computer", userId: "morgan@example.test", online: true }]);
    await expect(turn.run()).resolves.toEqual({ kind: "return", value: true });
    expect(turn.orchestration.result.outcome).toBe("held");
    expect(turn.queued()).toEqual([earlier, heldTurn]);
    expect(turn.appendMessage).not.toHaveBeenCalled();
  });
});
