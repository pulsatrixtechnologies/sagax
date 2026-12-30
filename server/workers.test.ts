import { hostSource, serverSource } from "./testing/host-source.ts";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { RouteContext } from "./routes/table.ts";
import { requiredScope } from "./auth/request-auth.ts";
import { turnDestination } from "./turns/turn-route.ts";
import {
  assignBotHost,
  bindWorkerSocket,
  cancelQueued,
  createTurnBell,
  directMachinePlan,
  expireWorkers,
  failPulledOnAuthorCancel,
  channelTurnGate,
  failTurn,
  failTurnOnMembershipRemoval,
  failPulledTurnsOnClose,
  failTurnOnWorkerClose,
  invokeFleetRunner,
  memberIdsChangeDuringHeldTurn,
  parseTurnWrite,
  pullWaitMs,
  selectionOnMachine,
  turnsOpenForMembership,
  pullQueuedForSession,
  queueTurn,
  registerWorker,
  registerWorkerBody,
  takeQueued,
  workersForSession,
  createWorkerRoutes,
  MODEL_LIST_STALE_READS,
  WORKER_NOT_REGISTERED,
  type DeviceQueuedTurn,
  type Worker,
} from "./workers.ts";

describe("workers", () => {
  it("does not start a turn for an offline machine", () => {
    const destination = turnDestination({
      host: { kind: "machine", userId: "morgan@example.test", deviceId: "laptop" },
      workerOnline: false,
    });
    expect(queueTurn({ destination, messageId: "m1", queued: [] })).toEqual({ queued: ["m1"], started: false });
  });

  it("leaves the queue unchanged for a fleet or online worker destination", () => {
    const queued = ["earlier"];
    const fleet = turnDestination({ host: { kind: "fleet" }, workerOnline: false });
    const worker = turnDestination({
      host: { kind: "machine", userId: "morgan@example.test", deviceId: "laptop" },
      workerOnline: true,
    });
    expect(queueTurn({ destination: fleet, messageId: "m2", queued })).toEqual({ queued, started: true });
    expect(queueTurn({ destination: worker, messageId: "m2", queued })).toEqual({ queued, started: true });
    expect(queueTurn({ destination: fleet, messageId: "m2", queued }).queued).toBe(queued);
    expect(queued).toEqual(["earlier"]);
    const calls: string[] = [];
    expect(invokeFleetRunner({ destination: worker, run: () => calls.push("worker") })).toBe(false);
    expect(invokeFleetRunner({ destination: { kind: "queued" }, run: () => calls.push("queued") })).toBe(false);
    expect(invokeFleetRunner({ destination: fleet, run: () => calls.push("fleet") })).toBe(true);
    expect(calls).toEqual(["fleet"]);
  });

  it("replaces the worker with the same deviceId for the same person", () => {
    const first = registerWorker([], { deviceId: "laptop", userId: "morgan@example.test", online: true });
    const replaced = registerWorker(first, { deviceId: "laptop", userId: "morgan@example.test", online: false });
    expect(replaced).toEqual([{ deviceId: "laptop", userId: "morgan@example.test", online: false }]);
    expect(first).toEqual([{ deviceId: "laptop", userId: "morgan@example.test", online: true }]);
    expect(registerWorker(replaced, { deviceId: "studio", userId: "morgan@example.test", online: true })).toEqual([
      { deviceId: "laptop", userId: "morgan@example.test", online: false },
      { deviceId: "studio", userId: "morgan@example.test", online: true },
    ]);
  });

  it("keeps another person's computer that carries the same deviceId", () => {
    const morgan = registerWorker([], { deviceId: "laptop", userId: "morgan@example.test", online: true, name: "Morgan" });
    // Ada read Morgan's device id somewhere and registers under it: her entry
    // lands next to his, it does not take his place (#5994).
    const both = registerWorker(morgan, { deviceId: "laptop", userId: "ada@example.test", online: true, name: "Ada" });
    expect(both).toEqual([
      { deviceId: "laptop", userId: "morgan@example.test", online: true, name: "Morgan" },
      { deviceId: "laptop", userId: "ada@example.test", online: true, name: "Ada" },
    ]);
    expect(workersForSession(both, "ada@example.test")).toEqual([
      { deviceId: "laptop", name: "Ada", online: true, engines: [] },
    ]);
    // Ada's next check-in replaces Ada's entry, and never touches Morgan's.
    expect(registerWorker(both, { deviceId: "laptop", userId: "ada@example.test", online: false, name: "Ada" })).toEqual([
      { deviceId: "laptop", userId: "morgan@example.test", online: true, name: "Morgan" },
      { deviceId: "laptop", userId: "ada@example.test", online: false, name: "Ada" },
    ]);
  });

  it("keeps an offline machine queued and does not send it to the fleet", () => {
    expect(channelTurnGate({
      bots: [{ id: "desk", host: { kind: "machine", userId: "morgan@example.test", deviceId: "laptop" } }],
      workers: [{ deviceId: "laptop", userId: "morgan@example.test", online: false }],
      messageId: "m1",
      queued: [],
      now: 1000,
    })).toEqual({
      // heldAt is when the wait began: the waiting line is timed from it (#6019)
      queued: [{ messageId: "m1", deviceId: "laptop", userId: "morgan@example.test", authorId: "", started: false, heldAt: 1000, botId: "desk" }],
      fleetIds: [],
      status: "machine-offline",
    });
  });

  it("starts a fleet bot when no worker is online", () => {
    const queued = [{ messageId: "kept", deviceId: "studio", userId: "p", authorId: "p", started: false }];
    expect(channelTurnGate({
      bots: [{ id: "aurora", host: { kind: "fleet" } }],
      workers: [],
      messageId: "m9",
      queued,
    })).toEqual({ queued, fleetIds: ["aurora"], status: null });
  });

  it("lets an online worker pull its message once and does not call the fleet runner", () => {
    const queued = [{ messageId: "older", deviceId: "studio", userId: "studio-owner", authorId: "p", started: false }];
    const destination = turnDestination({
      host: { kind: "machine", userId: "morgan@example.test", deviceId: "laptop" },
      workerOnline: true,
    });
    expect(destination).toEqual({ kind: "worker", deviceId: "laptop" });
    const calls: string[] = [];
    expect(invokeFleetRunner({ destination, run: () => calls.push("fleet") })).toBe(false);
    expect(calls).toEqual([]);
    const gate = channelTurnGate({
      bots: [{ id: "desk", host: { kind: "machine", userId: "morgan@example.test", deviceId: "laptop" } }],
      workers: [{ deviceId: "laptop", userId: "morgan@example.test", online: true }],
      messageId: "m1",
      authorId: "p_morgan",
      queued,
    });
    expect(gate.fleetIds).toEqual([]);
    expect(gate.status).toBeNull();
    const pulled = takeQueued("laptop", gate.queued, "morgan@example.test");
    expect(pulled.ids).toEqual(["m1"]);
    expect(takeQueued("laptop", pulled.queued, "morgan@example.test").ids).toEqual([]);
    expect(takeQueued("laptop", gate.queued, "ada@example.test").ids).toEqual([]);
    expect(takeQueued("studio", pulled.queued, "studio-owner").ids).toEqual(["older"]);
  });

  it("queues an offline machine until that device pulls it, and does not call the fleet runner", () => {
    const destination = turnDestination({
      host: { kind: "machine", userId: "morgan@example.test", deviceId: "laptop" },
      workerOnline: false,
    });
    expect(queueTurn({ destination, messageId: "m1", queued: [] })).toEqual({ queued: ["m1"], started: false });
    const calls: string[] = [];
    expect(invokeFleetRunner({ destination, run: () => calls.push("fleet") })).toBe(false);
    expect(calls).toEqual([]);
    const gate = channelTurnGate({
      bots: [{ id: "desk", host: { kind: "machine", userId: "morgan@example.test", deviceId: "laptop" } }],
      workers: [],
      messageId: "m1",
      authorId: "p_morgan",
      queued: [],
      now: 1000,
    });
    expect(gate.fleetIds).toEqual([]);
    expect(gate.status).toBe("machine-offline");
    const pulled = takeQueued("laptop", gate.queued, "morgan@example.test");
    expect(pulled.ids).toEqual(["m1"]);
    expect(pulled.started).toEqual([{ messageId: "m1", deviceId: "laptop", userId: "morgan@example.test", authorId: "p_morgan", started: true, heldAt: 1000, botId: "desk" }]);
    expect(takeQueued("laptop", pulled.queued, "morgan@example.test").ids).toEqual([]);
    expect(takeQueued("studio", gate.queued, "morgan@example.test").ids).toEqual([]);
  });

  it("queues each offline device once and still runs a fleet bot", () => {
    const gate = channelTurnGate({
      bots: [
        { id: "fleet-bot", host: { kind: "fleet" } },
        { id: "desk", host: { kind: "machine", userId: "morgan@example.test", deviceId: "laptop" } },
        { id: "other", host: { kind: "machine", userId: "ada@example.test", deviceId: "studio" } },
      ],
      workers: [{ deviceId: "laptop", userId: "owner@example.test", online: true }],
      messageId: "m1",
      authorId: "p_morgan",
      queued: [],
      now: 1000,
    });
    expect(gate.fleetIds).toEqual(["fleet-bot"]);
    expect(gate.queued).toEqual([
      { messageId: "m1", deviceId: "laptop", userId: "morgan@example.test", authorId: "p_morgan", started: false, heldAt: 1000, botId: "desk" },
      { messageId: "m1", deviceId: "studio", userId: "ada@example.test", authorId: "p_morgan", started: false, heldAt: 1000, botId: "other" },
    ]);
    expect(gate.status).toBe("machine-offline");
  });

  it("lets only the owning session pull, and registering does not take the queue", () => {
    const queued = [{ messageId: "m1", deviceId: "laptop", userId: "morgan@example.test", authorId: "p_morgan", started: false }];
    const registered = registerWorkerBody({ workers: [], userId: "morgan@example.test", body: { deviceId: "laptop" } });
    expect(registered.status).toBe(200);
    expect(queued).toEqual([{ messageId: "m1", deviceId: "laptop", userId: "morgan@example.test", authorId: "p_morgan", started: false }]);
    if (registered.status !== 200) return;
    expect(pullQueuedForSession({
      deviceId: "laptop",
      userId: "ada@example.test",
      workers: registered.workers,
      queued,
    })).toEqual({ status: 409, error: WORKER_NOT_REGISTERED });
    expect(pullQueuedForSession({
      deviceId: "laptop",
      userId: "morgan@example.test",
      workers: registered.workers,
      queued,
    })).toEqual({ status: 200, ids: ["m1"], queued: [] });
  });

  it("gives a later registrant nothing of the ids held for another person's computer", () => {
    const queued = [{ messageId: "m1", deviceId: "laptop", userId: "morgan@example.test", authorId: "p_morgan", started: false }];
    const coTenants = registerWorker([{ deviceId: "laptop", userId: "morgan@example.test", online: true }], {
      deviceId: "laptop",
      userId: "ada@example.test",
      online: true,
    });
    // Ada took the id, not Morgan's computer: she is registered under it and
    // takes none of his queue, and his registration is still there (#5994).
    expect(pullQueuedForSession({
      deviceId: "laptop",
      userId: "ada@example.test",
      workers: coTenants,
      queued,
    })).toEqual({ status: 200, ids: [], queued });
    expect(pullQueuedForSession({
      deviceId: "laptop",
      userId: "nimbus@example.test",
      workers: coTenants,
      queued,
    })).toEqual({ status: 409, error: WORKER_NOT_REGISTERED });
    const pulled = pullQueuedForSession({
      deviceId: "laptop",
      userId: "morgan@example.test",
      workers: coTenants,
      queued,
    });
    expect(pulled).toEqual({ status: 200, ids: ["m1"], queued: [] });
    if (pulled.status !== 200) return;
    expect(pullQueuedForSession({
      deviceId: "laptop",
      userId: "morgan@example.test",
      workers: coTenants,
      queued: pulled.queued,
    })).toEqual({ status: 200, ids: [], queued: [] });
  });

  it("drops a queued message only when its author cancels", () => {
    const queued = [{ messageId: "m1", deviceId: "laptop", userId: "morgan@example.test", authorId: "p_morgan", started: false }];
    expect(cancelQueued("m1", "ada", queued)).toEqual(queued);
    expect(cancelQueued("m1", "", queued)).toEqual(queued);
    expect(cancelQueued("m1", "p_morgan", queued)).toEqual([]);
  });

  it("keeps partial text and marks the turn failed when the worker drops", () => {
    expect(failTurn({ queued: ["m1"], messageId: "m1", partial: "début" })).toEqual({
      queued: [],
      status: "failed",
      partial: "début",
    });
  });

  it("marks the channel message failed when the worker socket closes mid-turn", () => {
    const partial = "début";
    const card = { tool: "Bash" };
    const earlier = { id: "earlier", text: "historique" };
    const open = { id: "m1", text: partial, card };
    const messages = [earlier, open];
    const result = failTurnOnWorkerClose({
      midTurn: true,
      queued: ["m0", "m1"],
      messageId: "m1",
      partial,
      messages,
    });
    expect(result).toEqual({
      queued: ["m0"],
      status: "failed",
      partial,
      messages: [earlier, { id: "m1", text: partial, card, status: "failed" }],
    });
    expect(result.messages[0]).toBe(earlier);
    expect(result.messages[1]?.card).toBe(card);
    expect(card).toEqual({ tool: "Bash" });
    expect(result.partial).toBe(partial);
    const queued = ["m1"];
    const waiting = failTurnOnWorkerClose({
      midTurn: false,
      queued,
      messageId: "m1",
      partial,
      messages,
    });
    expect(waiting).toEqual({ queued, status: null, partial, messages });
    expect(waiting.queued).toBe(queued);
    expect(waiting.messages).toBe(messages);
  });

  it("fails the same way when a human or a bot leaves during a turn, and keeps history", () => {
    const partial = "début";
    const earlier = { id: "earlier", text: "historique" };
    const open = { id: "m1", text: partial };
    const messages = [earlier, open];
    const shared = {
      queued: ["m1"],
      messageId: "m1",
      partial,
      messages,
    };
    const human = failTurnOnMembershipRemoval({
      beforeHumanIds: ["owner", "ada"],
      afterHumanIds: ["owner"],
      beforeMemberIds: ["bot"],
      afterMemberIds: ["bot"],
      inTurn: true,
      ...shared,
    });
    const bot = failTurnOnMembershipRemoval({
      beforeHumanIds: ["owner"],
      afterHumanIds: ["owner"],
      beforeMemberIds: ["bot", "other"],
      afterMemberIds: ["bot"],
      inTurn: true,
      ...shared,
    });
    expect(human.status).toBe("failed");
    expect(bot.status).toBe("failed");
    expect(human.partial).toBe(partial);
    expect(bot.partial).toBe(partial);
    expect(human.messages.map((message) => message.id)).toEqual(["earlier", "m1"]);
    expect(bot.messages.map((message) => message.id)).toEqual(["earlier", "m1"]);
    expect(human.messages[0]).toBe(earlier);
    expect(bot.messages[0]).toBe(earlier);
    expect(human.messages[1]?.status).toBe("failed");
    expect(human.messages[1]?.text).toBe(partial);
    const idle = failTurnOnMembershipRemoval({
      beforeHumanIds: ["owner", "ada"],
      afterHumanIds: ["owner"],
      beforeMemberIds: ["bot"],
      afterMemberIds: ["bot"],
      inTurn: false,
      ...shared,
    });
    expect(idle).toEqual({ queued: ["m1"], status: null, partial, messages });
    expect(idle.messages).toBe(messages);
    const added = failTurnOnMembershipRemoval({
      beforeHumanIds: ["owner"],
      afterHumanIds: ["owner", "ada"],
      beforeMemberIds: ["bot"],
      afterMemberIds: ["bot", "other"],
      inTurn: true,
      ...shared,
    });
    expect(added.status).toBeNull();
    expect(added.messages).toBe(messages);
  });

  it("calls failTurn when memberIds change during a held turn and keeps the partial", () => {
    const partial = "début";
    const card = { tool: "Bash" };
    const earlier = { id: "earlier", text: "historique" };
    const held = { id: "m1", text: partial, card };
    const messages = [earlier, held];
    const destination = turnDestination({
      host: { kind: "machine", userId: "morgan@example.test", deviceId: "laptop" },
      workerOnline: true,
    });
    const calls: string[] = [];
    expect(invokeFleetRunner({ destination, run: () => calls.push("fleet") })).toBe(false);
    expect(calls).toEqual([]);
    const result = memberIdsChangeDuringHeldTurn({
      beforeMemberIds: ["desk", "other"],
      afterMemberIds: ["desk"],
      heldId: "m1",
      queued: ["m1"],
      partial,
      messages,
    });
    const failed = failTurn({ queued: ["m1"], messageId: "m1", partial });
    expect(result.refused).toBe(false);
    expect(result.memberIds).toEqual(["desk"]);
    expect(result.queued).toEqual(failed.queued);
    expect(result.status).toBe(failed.status);
    expect(result.partial).toBe(failed.partial);
    expect(result.partial).toBe(partial);
    expect(result.messages[0]).toBe(earlier);
    expect(result.messages[1]?.text).toBe(partial);
    expect(result.messages[1]?.status).toBe("failed");
    expect(result.messages[1]?.card).toBe(card);
    expect(card).toEqual({ tool: "Bash" });
    const blocked = memberIdsChangeDuringHeldTurn({
      beforeMemberIds: ["desk"],
      afterMemberIds: ["desk", "other"],
      heldId: "m1",
      queued: ["m1"],
      partial,
      messages,
    });
    expect(blocked.refused).toBe(true);
    expect(blocked.memberIds).toEqual(["desk"]);
    expect(blocked.status).toBeNull();
    expect(blocked.partial).toBe(partial);
    expect(blocked.messages).toBe(messages);
  });

  it("fails a pulled turn on a task thread when a person or a bot leaves", () => {
    const partial = "début";
    const card = { tool: "Bash" };
    const earlier = { id: "earlier", text: "historique" };
    const held = { id: "m-task", text: partial, card };
    const messages = [earlier, held];
    const ids = turnsOpenForMembership({
      threadIds: ["room", "task-1"],
      queued: [],
      inflight: [{ messageId: "m-task", threadId: "task-1" }],
    });
    expect(ids).toEqual(["m-task"]);
    const destination = turnDestination({
      host: { kind: "machine", userId: "morgan@example.test", deviceId: "laptop" },
      workerOnline: true,
    });
    const calls: string[] = [];
    expect(invokeFleetRunner({ destination, run: () => calls.push("fleet") })).toBe(false);
    expect(calls).toEqual([]);
    const shared = {
      inTurn: true,
      queued: [] as string[],
      messageId: ids[0]!,
      partial,
      messages,
    };
    const human = failTurnOnMembershipRemoval({
      beforeHumanIds: ["owner", "ada"],
      afterHumanIds: ["owner"],
      beforeMemberIds: ["desk"],
      afterMemberIds: ["desk"],
      ...shared,
    });
    const bot = failTurnOnMembershipRemoval({
      beforeHumanIds: ["owner"],
      afterHumanIds: ["owner"],
      beforeMemberIds: ["desk", "other"],
      afterMemberIds: ["desk"],
      ...shared,
    });
    for (const result of [human, bot]) {
      expect(result.status).toBe("failed");
      expect(result.partial).toBe(partial);
      expect(result.messages[0]).toBe(earlier);
      expect(result.messages[1]?.text).toBe(partial);
      expect(result.messages[1]?.status).toBe("failed");
      expect(result.messages[1]?.card).toBe(card);
    }
    expect(card).toEqual({ tool: "Bash" });
  });

  it("fails the pulled ids when that pull socket closes, not every inflight id", () => {
    const partial = "début";
    const card = { tool: "Bash" };
    const earlier = { id: "earlier", text: "historique" };
    const held = { id: "m1", text: partial, card };
    const other = { id: "m2", text: "autre" };
    const messages = [earlier, held, other];
    const partials = { m1: partial, m2: "autre" };
    const registered = failPulledTurnsOnClose({
      source: "register",
      pulledIds: [],
      partials,
      messages,
    });
    expect(registered.failedIds).toEqual([]);
    expect(registered.messages).toBe(messages);
    expect(registered.partials.m1).toBe(partial);
    let close = () => {};
    let finish = () => {};
    const calls: string[] = [];
    bindWorkerSocket({
      socket: { once(_event, listener) { close = listener; } },
      response: { once(_event, listener) { finish = listener; } },
      onClose() { calls.push("pull"); },
    });
    finish();
    close();
    expect(calls).toEqual([]);
    const finished = failPulledTurnsOnClose({
      source: "pull",
      responseFinished: true,
      pulledIds: ["m1"],
      partials,
      messages,
    });
    expect(finished.failedIds).toEqual([]);
    expect(finished.messages).toBe(messages);
    let dropClose = () => {};
    bindWorkerSocket({
      socket: { once(_event, listener) { dropClose = listener; } },
      response: { once() {} },
      onClose() { calls.push("drop"); },
    });
    dropClose();
    expect(calls).toEqual(["drop"]);
    const pulled = failPulledTurnsOnClose({
      source: "drop",
      pulledIds: ["m1"],
      partials,
      messages,
    });
    expect(pulled.failedIds).toEqual(["m1"]);
    expect(pulled.partials.m1).toBe(partial);
    expect(pulled.messages[0]).toBe(earlier);
    expect(pulled.messages.find((message) => message.id === "m1")?.text).toBe(partial);
    expect(pulled.messages.find((message) => message.id === "m1")?.status).toBe("failed");
    expect(pulled.messages.find((message) => message.id === "m1")?.card).toBe(card);
    expect(pulled.messages.find((message) => message.id === "m2")?.status).toBeUndefined();
    expect(card).toEqual({ tool: "Bash" });
    const cancelled = failPulledOnAuthorCancel({
      messageId: "m1",
      authorId: "p_morgan",
      heldAuthorId: "p_morgan",
      partial,
      messages,
    });
    expect(cancelled.failed).toBe(true);
    expect(cancelled.messages.find((message) => message.id === "m1")?.status).toBe("failed");
    expect(failPulledOnAuthorCancel({
      messageId: "m1",
      authorId: "ada",
      heldAuthorId: "p_morgan",
      partial,
      messages,
    }).failed).toBe(false);
    const machine = turnDestination({
      host: { kind: "machine", userId: "morgan@example.test", deviceId: "laptop" },
      workerOnline: true,
    });
    const fleetCalls: string[] = [];
    expect(invokeFleetRunner({ destination: machine, run: () => fleetCalls.push("fleet") })).toBe(false);
    expect(fleetCalls).toEqual([]);
  });

  it("registers the session user for the posted deviceId, never for another person", () => {
    // The body's own userId is ignored: a registration is the session's
    // person, and it replaces only that person's entry for the id. Another
    // member's computer with the same id stays registered (#5994).
    expect(registerWorkerBody({
      workers: [{ deviceId: "laptop", userId: "old@example.test", online: false }],
      userId: "morgan@example.test",
      body: { deviceId: "laptop", userId: "owner@example.test" } as { deviceId?: unknown },
    })).toEqual({
      status: 200,
      worker: { deviceId: "laptop", userId: "morgan@example.test", online: true },
      workers: [
        { deviceId: "laptop", userId: "old@example.test", online: false },
        { deviceId: "laptop", userId: "morgan@example.test", online: true },
      ],
    });
  });

  it("refuses a worker registration without a deviceId", () => {
    expect(registerWorkerBody({ workers: [], userId: "morgan@example.test", body: {} })).toEqual({
      status: 400,
      error: "deviceId is required",
    });
    expect(registerWorkerBody({ workers: [], userId: "morgan@example.test", body: { deviceId: "  " } }).status).toBe(400);
    expect(registerWorkerBody({ workers: [], userId: "morgan@example.test", body: null }).status).toBe(400);
  });

  it("lets a session register, pull, and cancel a worker queue at client scope", () => {
    expect(requiredScope("POST", "/api/workers")).toBe("client");
    expect(requiredScope("GET", "/api/workers")).toBe("client");
    expect(requiredScope("POST", "/api/workers/laptop/pull")).toBe("client");
    expect(requiredScope("POST", "/api/workers/laptop/drop")).toBe("client");
    expect(requiredScope("POST", "/api/workers/queue/m1/cancel")).toBe("client");
    expect(requiredScope("GET", "/api/workers/laptop/turns/m1")).toBe("client");
    expect(requiredScope("POST", "/api/workers/laptop/turns/m1")).toBe("client");
  });

  it("publishes the computer name and engines, and lists only that person's computers", () => {
    const registered = registerWorkerBody({
      workers: [{ deviceId: "studio", userId: "ada@example.test", online: true, name: "Ada", engines: [{ instanceId: "pi", label: "pi", models: [{ id: "local", label: "Local" }] }] }],
      userId: "morgan@example.test",
      body: {
        deviceId: "laptop",
        name: "Morgan's Mac",
        engines: [{ instanceId: "pi", label: "pi", driverKind: "piAgent", models: [{ id: "qwen", label: "Qwen" }] }],
      },
      now: 10,
    });
    expect(registered.status).toBe(200);
    if (registered.status !== 200) return;
    expect(registered.worker).toMatchObject({ deviceId: "laptop", userId: "morgan@example.test", name: "Morgan's Mac", online: true, seenAt: 10 });
    expect(workersForSession(registered.workers, "morgan@example.test")).toEqual([{
      deviceId: "laptop",
      name: "Morgan's Mac",
      online: true,
      engines: [{ instanceId: "pi", label: "pi", driverKind: "piAgent", models: [{ id: "qwen", label: "Qwen" }] }],
    }]);
    expect(workersForSession(registered.workers, "ada@example.test").map((worker) => worker.deviceId)).toEqual(["studio"]);
    expect(workersForSession(registered.workers, "morgan@example.test")).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ deviceId: "studio" })]),
    );
  });

  it("points a bot only at a computer the caller registered, and only at a model that computer published", () => {
    const workers = [{
      deviceId: "laptop",
      userId: "morgan@example.test",
      online: true,
      engines: [{ instanceId: "pi", label: "pi", models: [{ id: "qwen", label: "Qwen" }] }],
    }];
    expect(assignBotHost({
      callerUserId: "ada@example.test",
      workers,
      host: { kind: "machine", deviceId: "laptop", model: { instanceId: "pi", model: "qwen" } },
    })).toEqual({ ok: false, status: 403, error: "That computer is not registered on your account." });
    expect(assignBotHost({
      callerUserId: "morgan@example.test",
      workers,
      host: { kind: "machine", deviceId: "laptop", model: { instanceId: "pi", model: "other" } },
    }).ok).toBe(false);
    expect(assignBotHost({
      callerUserId: "morgan@example.test",
      workers,
      host: { kind: "machine", deviceId: "laptop", model: { instanceId: "pi", model: "qwen" } },
    })).toEqual({
      ok: true,
      host: { kind: "machine", userId: "morgan@example.test", deviceId: "laptop" },
      model: { instanceId: "pi", model: "qwen" },
    });
    expect(assignBotHost({ callerUserId: "morgan@example.test", workers, host: "fleet" })).toEqual({
      ok: true,
      host: { kind: "fleet" },
    });
    const machine = { kind: "machine" as const, userId: "morgan@example.test", deviceId: "laptop" };
    expect(selectionOnMachine({ host: machine, workers, raw: { instanceId: "pi", model: "qwen" } })).toEqual({
      ok: true,
      selection: { instanceId: "pi", model: "qwen" },
    });
    expect(selectionOnMachine({ host: { kind: "fleet" }, workers, raw: { instanceId: "pi", model: "qwen" } })).toBeNull();
  });

  it("holds a direct turn for the computer and does not start it on the fleet", () => {
    const host = { kind: "machine" as const, userId: "morgan@example.test", deviceId: "laptop" };
    expect(directMachinePlan({ host, workers: [] })).toEqual({
      kind: "hold",
      deviceId: "laptop",
      userId: "morgan@example.test",
      online: false,
    });
    const online = directMachinePlan({
      host,
      workers: [{ deviceId: "laptop", userId: "morgan@example.test", online: true }],
    });
    expect(online.kind === "hold" && online.online).toBe(true);
    expect(directMachinePlan({ host: { kind: "fleet" }, workers: [] })).toEqual({ kind: "fleet" });
  });

  it("waits for a queued turn, then stops waiting", async () => {
    expect(pullWaitMs({ wait: true })).toBe(20_000);
    expect(pullWaitMs({})).toBe(0);
    const bell = createTurnBell();
    const pending = bell.wait("laptop", "morgan@example.test", 1_000);
    bell.notify("laptop", "morgan@example.test");
    await expect(pending).resolves.toBe(true);
    await expect(bell.wait("laptop", "ada@example.test", 5)).resolves.toBe(false);
  });

  it("marks a quiet computer offline and accepts a turn report", () => {
    const fresh = [{ deviceId: "laptop", userId: "morgan@example.test", online: true, seenAt: 1_000 }];
    expect(expireWorkers(fresh, 1_000 + 45_000)).toBe(fresh);
    expect(expireWorkers(fresh, 1_000 + 45_001)[0]?.online).toBe(false);
    expect(parseTurnWrite({ kind: "reply", text: "bonjour" })).toEqual({ kind: "reply", text: "bonjour" });
    expect(parseTurnWrite({ kind: "progress", text: " " })).toEqual({ kind: "progress", text: " " });
    expect(parseTurnWrite({ kind: "progress", text: "\n" })).toEqual({ kind: "progress", text: "\n" });
    expect("error" in parseTurnWrite({ kind: "reply", text: " " })).toBe(true);
    expect(parseTurnWrite({ kind: "approval", requestId: "req-1", tool: "Bash", summary: "list" })).toMatchObject({
      kind: "approval",
      requestId: "req-1",
      tool: "Bash",
    });
    expect("error" in parseTurnWrite({ kind: "nope" })).toBe(true);
  });

  // #5968: a computer showed online, yet "Runs on" answered "That computer is
  // not registered on your account." every time.
  describe("a registered computer can be chosen, and registers again by itself", () => {
    const demoEngines = [{ instanceId: "pi", label: "pi", models: [{ id: "demo", label: "Demo" }] }];
    const machine = { kind: "machine", deviceId: "demo-computer", model: { instanceId: "pi", model: "demo" } };

    /** One organization server: the two lists are `let`s replaced on every write, as in server/index.ts. */
    function organizationServer() {
      let workers: Worker[] = [];
      let queued: DeviceQueuedTurn[] = [];
      const routes = createWorkerRoutes({
        workers: () => workers,
        replace: (next) => { workers = next; },
        queued: () => queued,
        replaceQueued: (next) => { queued = next; },
        userId: () => "morgan@example.test",
        authorId: () => "p_morgan",
      });
      const call = async (path: string, body: unknown = {}, method = "POST") => {
        const json = vi.fn();
        const url = new URL(`http://fixture${path}`);
        await routes({
          req: { once: vi.fn(), off: vi.fn(), socket: { once: vi.fn() } }, res: { once: vi.fn() }, url, path: url.pathname, method,
          auth: { kind: "loopback", scopes: ["client"], trust: "owner" }, json, readBody: vi.fn(async () => body),
        } as unknown as RouteContext);
        return { status: json.mock.calls[0]?.[1] as number, body: json.mock.calls[0]?.[2] as Record<string, unknown> };
      };
      return {
        call,
        restart() { workers = []; queued = []; },
        // what another route module is handed when the server starts
        live: { get registeredWorkers() { return workers; } },
        copiedAtBoot: { registeredWorkers: workers },
      };
    }

    it("is chosen through a list read live; a copy taken when the server started never holds it", async () => {
      const server = organizationServer();
      expect((await server.call("/api/workers", { deviceId: "demo-computer", name: "Demo", engines: demoEngines })).status).toBe(200);
      expect((await server.call("/api/workers", undefined, "GET")).body).toEqual({
        workers: [{ deviceId: "demo-computer", name: "Demo", online: true, engines: demoEngines }],
      });
      expect(assignBotHost({ callerUserId: "morgan@example.test", workers: server.copiedAtBoot.registeredWorkers, host: machine }))
        .toEqual({ ok: false, status: 403, error: "That computer is not registered on your account." });
      expect(assignBotHost({ callerUserId: "morgan@example.test", workers: server.live.registeredWorkers, host: machine }))
        .toMatchObject({ ok: true, host: { kind: "machine", userId: "morgan@example.test", deviceId: "demo-computer" } });
    });

    it("server/index.ts hands the two lists live to every module that reads them", () => {
      const index = serverSource();
      // `registeredWorkers,` in an object built once is the list as it was at boot: empty, forever
      expect(index.match(/^\s+(?:registeredWorkers|queuedWorkerTurns),\s*$/gm) ?? []).toEqual([]);
      expect(index.match(/get registeredWorkers\(\) \{ return registeredWorkers; \},/g)?.length).toBe(4);
      for (const file of ["application-routes.ts", "group-turn-wiring.ts"]) {
        expect(hostSource(file)).toContain("get registeredWorkers() { return liveDeps.registeredWorkers; }");
      }
      expect(hostSource("group-turn-wiring.ts")).toContain("get queuedWorkerTurns() { return liveDeps.queuedWorkerTurns; }");
      for (const leaf of ["./turns/start-turn-prepare-validate.ts", "./turns/group-member-turn-prepare.ts"]) {
        const source = readFileSync(new URL(leaf, import.meta.url), "utf8");
        // a factory that unpacks its host once would freeze the list the same way
        expect(source.match(/^\s+(?:registeredWorkers|queuedWorkerTurns),\s*$/gm) ?? [], leaf).toEqual([]);
        expect(source, leaf).toContain("workers: host.registeredWorkers");
      }
    });

    it("answers a pull from a computer it forgot at a restart with a retry and a reason, never a refused session", async () => {
      const server = organizationServer();
      await server.call("/api/workers", { deviceId: "demo-computer", engines: demoEngines });
      expect((await server.call("/api/workers/demo-computer/pull")).status).toBe(200);
      server.restart();
      expect(await server.call("/api/workers/demo-computer/pull")).toEqual({ status: 409, body: { error: WORKER_NOT_REGISTERED, retry: true } });
      expect((await server.call("/api/workers", { deviceId: "demo-computer", engines: demoEngines })).status).toBe(200);
      expect(await server.call("/api/workers/demo-computer/pull")).toEqual({ status: 200, body: { ids: [], turns: [] } });
      expect(assignBotHost({ callerUserId: "morgan@example.test", workers: server.live.registeredWorkers, host: machine }).ok).toBe(true);
    });

    it("answers a pull for someone else's computer exactly as it answers one for an unknown computer", async () => {
      const server = organizationServer();
      await server.call("/api/workers", { deviceId: "demo-computer", engines: demoEngines });
      const pullAs = (deviceId: string) => pullQueuedForSession({ deviceId, userId: "ada@example.test", workers: server.live.registeredWorkers, queued: [] });
      // a different answer would tell a signed-in member that the id belongs to another person
      expect(pullAs("demo-computer")).toEqual({ status: 409, error: WORKER_NOT_REGISTERED });
      expect(pullAs("demo-computer")).toEqual(pullAs("no-such-computer"));
    });

    it("keeps the published models when a registration names none, and replaces them when it names a list", () => {
      const first = registerWorkerBody({ workers: [], userId: "morgan@example.test", body: { deviceId: "demo-computer", engines: demoEngines } });
      if (first.status !== 200) throw new Error("registration refused");
      const unknown = registerWorkerBody({ workers: first.workers, userId: "morgan@example.test", body: { deviceId: "demo-computer" } });
      expect(unknown.status === 200 && unknown.worker.engines).toEqual(demoEngines);
      const none = registerWorkerBody({ workers: first.workers, userId: "morgan@example.test", body: { deviceId: "demo-computer", engines: [] } });
      expect(none.status === 200 && none.worker.engines).toBeUndefined();
      // another person registering the same id inherits nothing
      const other = registerWorkerBody({ workers: first.workers, userId: "ada@example.test", body: { deviceId: "demo-computer" } });
      expect(other.status === 200 && other.worker.engines).toBeUndefined();
    });

    /** A registration this server accepted, or the reason it refused one. */
    function accepted(input: Parameters<typeof registerWorkerBody>[0]) {
      const result = registerWorkerBody(input);
      if (result.status !== 200) throw new Error(`registration refused: ${result.error}`);
      return result;
    }

    it("drops the kept model list once the computer stopped confirming it", () => {
      let checkIn = accepted({ workers: [], userId: "morgan@example.test", body: { deviceId: "demo-computer", engines: demoEngines } });
      // A check-in that names no list keeps the last one: a local model server
      // restarting for a moment is not a computer with no models.
      for (let unread = 1; unread < MODEL_LIST_STALE_READS; unread++) {
        checkIn = accepted({ workers: checkIn.workers, userId: "morgan@example.test", body: { deviceId: "demo-computer" } });
        expect(checkIn.worker.engines, `check-in ${unread} still shows the kept models`).toEqual(demoEngines);
      }
      // Past that many check-ins in a row the kept list is too old to show:
      // the computer no longer advertises a model it may not serve (#5994).
      const stale = accepted({ workers: checkIn.workers, userId: "morgan@example.test", body: { deviceId: "demo-computer" } });
      expect(stale.worker.engines).toBeUndefined();
      expect(workersForSession(stale.workers, "morgan@example.test")[0]!.engines).toEqual([]);
      // It never comes back by itself, and a list the computer names does it at once.
      expect(accepted({ workers: stale.workers, userId: "morgan@example.test", body: { deviceId: "demo-computer" } }).worker.engines).toBeUndefined();
      const readable = accepted({ workers: stale.workers, userId: "morgan@example.test", body: { deviceId: "demo-computer", engines: demoEngines } });
      expect(readable.worker.engines).toEqual(demoEngines);
      expect(accepted({ workers: readable.workers, userId: "morgan@example.test", body: { deviceId: "demo-computer" } }).worker.engines).toEqual(demoEngines);
    });

    it("ages only the person whose check-ins name no models", () => {
      const morgan = accepted({ workers: [], userId: "morgan@example.test", body: { deviceId: "demo-computer", engines: demoEngines } });
      // Ada registers her own computer under Morgan's device id and cannot read
      // her models: only her entry ages, his kept list stays (#5994).
      let workers = morgan.workers;
      for (let unread = 1; unread <= MODEL_LIST_STALE_READS; unread++) {
        workers = accepted({ workers, userId: "ada@example.test", body: { deviceId: "demo-computer" } }).workers;
      }
      expect(workersForSession(workers, "morgan@example.test")[0]!.engines).toEqual(demoEngines);
      expect(workersForSession(workers, "ada@example.test")[0]!.engines).toEqual([]);
    });
  });
});
