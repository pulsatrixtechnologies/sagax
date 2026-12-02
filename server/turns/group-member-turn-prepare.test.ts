// #5968: a room turn for a bot that runs on a person's computer is held, not run. This executes the held
// path through the real factory: the file is not type-checked, so only running it shows a broken name.
// #6019 adds the ordinary round, the one that carries none of the hand-off ids: it must still reach the
// computer, and never pass as "held" while nothing was queued.
import { describe, expect, it, vi } from "vitest";

import { destinationForBot, enqueueOfflineTurn, type DeviceQueuedTurn, type Worker } from "../workers.ts";
import { createPrepareGroupMemberTurn } from "./group-member-turn-prepare.ts";
import type { GroupMemberTurnHost } from "./group-member-turn-types.ts";

const bot = { id: "bot-ada", name: "Ada", host: { kind: "machine", userId: "morgan@example.test", deviceId: "demo-computer" } };
const room = { id: "room-1", threadId: "room-main", dm: true };
const earlier: DeviceQueuedTurn = { messageId: "m-earlier", deviceId: "demo-computer", userId: "morgan@example.test", authorId: "p_morgan", started: false, botId: "bot-other" };

function heldRoomTurn(
  workers: Worker[],
  messages: { id: string; role: string; sender?: { id: string } }[] = [
    { id: "m-held", role: "user", sender: { id: "p_ada" } },
    { id: "m-round", role: "user", sender: { id: "p_ada" } },
  ],
) {
  // the server's two lists are `let`s replaced on every write
  let queued: DeviceQueuedTurn[] = [earlier];
  const appendMessage = vi.fn();
  let replaceQueuedWorkerTurns = vi.fn();
  const host = {
    destinationForBot,
    enqueueOfflineTurn,
    localPrincipalId: () => "p_local",
    replaceQueuedWorkerTurns: (next: DeviceQueuedTurn[]) => { queued = next; replaceQueuedWorkerTurns(next); },
    get registeredWorkers() { return workers; },
    get queuedWorkerTurns() { return queued; },
    workspaceMaintenance: { active: false },
    store: {
      bot: (id: string) => (id === bot.id ? bot : undefined),
      group: (id: string) => (id === room.id ? room : undefined),
      // the room's own line, which an ordinary round answers (#6019)
      messagesFor: () => messages,
      taskByThread: () => undefined,
      appendMessage,
    },
  } as unknown as GroupMemberTurnHost;
  const orchestration = { result: { outcome: "pending", replyText: "x", stopReason: "y" } };
  const spoken = new Set<string>();
  const run = (extra: Record<string, unknown> = {}) => createPrepareGroupMemberTurn(host)({
    groupId: room.id, threadId: room.threadId, botId: bot.id, spoken, heldTurnId: "m-held", orchestration, isCancelled: () => false, ...extra,
  });
  // an ordinary room round: no hand-off id, only the operation of the round
  const runRound = (extra: Record<string, unknown> = {}) => createPrepareGroupMemberTurn(host)({
    groupId: room.id, threadId: room.threadId, botId: bot.id, spoken, isCancelled: () => false, ...extra,
  });
  return { run, runRound, orchestration, spoken, appendMessage, replaceQueued: () => replaceQueuedWorkerTurns, queued: () => queued };
}

const heldTurn = { messageId: "m-held", deviceId: "demo-computer", userId: "morgan@example.test", authorId: "p_ada", started: false, botId: "bot-ada" };
const roundTurn = { messageId: "m-round", deviceId: "demo-computer", userId: "morgan@example.test", authorId: "p_ada", started: false, botId: "bot-ada" };
// heldAt is when the wait started: the waiting line is timed from it (#6019)
const withHeldAt = { heldAt: expect.any(Number) };

describe("a room turn for a bot that runs on a person's computer", () => {
  it("is held for a computer that is registered but off, after the turns already waiting", async () => {
    const turn = heldRoomTurn([{ deviceId: "demo-computer", userId: "morgan@example.test", online: false }]);
    await expect(turn.run()).resolves.toEqual({ kind: "return", value: true });
    expect(turn.orchestration.result).toEqual({ outcome: "held", replyText: "", stopReason: null });
    expect(turn.queued()).toEqual([earlier, { ...heldTurn, ...withHeldAt }]);
    expect(turn.spoken.has(bot.id)).toBe(true);
    // the same turn held again is not queued twice
    await turn.run();
    expect(turn.queued()).toEqual([earlier, { ...heldTurn, ...withHeldAt }]);
  });

  it("is held for a computer that is on, without the note that says it is off", async () => {
    const turn = heldRoomTurn([{ deviceId: "demo-computer", userId: "morgan@example.test", online: true }]);
    await expect(turn.run()).resolves.toEqual({ kind: "return", value: true });
    expect(turn.orchestration.result.outcome).toBe("held");
    expect(turn.queued()).toEqual([earlier, { ...heldTurn, ...withHeldAt }]);
    expect(turn.appendMessage).not.toHaveBeenCalled();
  });

  // #6019: this is the round the owner hit. An ordinary room round carries no
  // hand-off id, so the hold had nothing to queue: the round came back "held",
  // the computer was never offered the turn, and the room said nothing at all.
  it("an ordinary room round is held too, on the round's own line", async () => {
    const turn = heldRoomTurn([{ deviceId: "demo-computer", userId: "morgan@example.test", name: "Gil's Mac", online: true }]);
    await expect(turn.runRound({ operation: { humanRequestMessageId: "m-round" } })).resolves.toEqual({ kind: "return", value: true });
    expect(turn.queued()).toEqual([earlier, { ...roundTurn, ...withHeldAt }]);
    expect(turn.replaceQueued()).toHaveBeenCalled();
  });

  it("a round that cannot name its line says so, instead of passing as held", async () => {
    const turn = heldRoomTurn([{ deviceId: "demo-computer", userId: "morgan@example.test", online: true }], [{ id: "a-note", role: "bot" }]);
    await expect(turn.runRound({ operation: undefined })).resolves.toEqual({ kind: "return", value: true });
    expect(turn.queued()).toEqual([earlier]);
    expect(turn.appendMessage).toHaveBeenCalledWith(room.threadId, expect.objectContaining({
      role: "bot", kind: "activity", tool: expect.objectContaining({ ok: false })
    }));
  });
});
