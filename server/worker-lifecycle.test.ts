import { describe, expect, it, vi } from "vitest";

import { createForgetInflight } from "./index-leaves/forgetInflight.ts";
import { createRegisteredDeviceFor } from "./index-leaves/registeredDeviceFor.ts";
import { createWorkerLifecycle } from "./worker-lifecycle.ts";
import { registerWorker, WORKER_OFFLINE_MS, type Worker } from "./workers.ts";

const ada = { userId: "ada@example.test", deviceId: "demo-computer" };
const morgan = { userId: "morgan@example.test", deviceId: "demo-computer" };

function fixture() {
  let workers: Worker[] = [];
  const state = {
    sessionDeviceIds: new Map<string, string>(),
    loopbackDeviceIds: new Map<string, string>(),
    deviceOwnerSession: new Map<string, string>(),
    inflightWorkerTurns: new Map<string, string[]>(),
    inflightWorkerAuthors: new Map<string, string>(),
    get registeredWorkers() { return workers; },
  };
  const forgetInflight = createForgetInflight(() => state);
  const directTurns = new Set<string>();
  const settledDirectTurn = vi.fn<(id: string, detail: string) => void>();
  const failWorkerTurns = vi.fn((ids: readonly string[], _detail?: string) => {
    for (const id of ids) forgetInflight(id);
  });
  const lifecycle = createWorkerLifecycle({
    ...state,
    workers: () => workers,
    replace: (next) => { workers = next; },
    finishDirectTurn(id, detail) {
      if (!directTurns.delete(id)) return;
      settledDirectTurn(id, detail);
      forgetInflight(id);
    },
    failWorkerTurns,
  });
  return {
    ...lifecycle,
    registeredDeviceFor: createRegisteredDeviceFor(() => state),
    register(input: { userId: string; deviceId: string; sessionId?: string }, seenAt = 0) {
      const { deviceId, userId } = input;
      workers = registerWorker(workers, { deviceId, userId, online: true, seenAt });
      lifecycle.rememberDevice(input);
    },
    workers: () => workers,
    directTurns,
    settledDirectTurn,
    failWorkerTurns,
    inflightWorkerAuthors: state.inflightWorkerAuthors,
  };
}

describe("worker lifecycle for two people who share a device id", () => {
  it("resolves each person's current worker after both register", () => {
    const server = fixture();
    const adaSession = { ...ada, sessionId: "ada-session" };
    const morganSession = { ...morgan, sessionId: "morgan-session" };
    server.register(adaSession);
    server.register(morganSession);
    expect(server.registeredDeviceFor(adaSession)).toBe(ada.deviceId);
    expect(server.registeredDeviceFor(morganSession)).toBe(morgan.deviceId);
    expect(server.registeredDeviceFor({ userId: morgan.userId, sessionId: adaSession.sessionId })).toBeNull();

    server.register(ada);
    expect(server.registeredDeviceFor(adaSession)).toBeNull();
    expect(server.registeredDeviceFor(ada)).toBe(ada.deviceId);
    expect(server.registeredDeviceFor(morganSession)).toBe(morgan.deviceId);
  });

  it("fails only turns held by the worker whose socket closed", () => {
    const server = fixture();
    server.onTurnPulled({ ...ada, messageIds: ["ada-turn"], authorIds: ["ada"] });
    server.onTurnPulled({ ...morgan, messageIds: ["morgan-turn"], authorIds: ["morgan"] });

    server.onWorkerSocketClose({ ...ada, messageIds: ["ada-turn", "morgan-turn"] });
    expect(server.failWorkerTurns).toHaveBeenCalledExactlyOnceWith(["ada-turn"]);
    expect([...server.inflightWorkerAuthors]).toEqual([["morgan-turn", "morgan"]]);

    server.onWorkerSocketClose({ ...morgan, messageIds: ["morgan-turn"] });
    expect(server.failWorkerTurns).toHaveBeenLastCalledWith(["morgan-turn"]);
  });

  it("fails both kinds of held turn when their worker expires and leaves the other worker alone", () => {
    const server = fixture();
    const now = WORKER_OFFLINE_MS + 1;
    server.register(ada);
    server.register(morgan, now);
    server.directTurns.add("ada-direct");
    server.directTurns.add("morgan-direct");
    server.onTurnPulled({ ...ada, messageIds: ["ada-direct", "ada-room"], authorIds: ["ada", "ada"] });
    server.onTurnPulled({ ...morgan, messageIds: ["morgan-direct", "morgan-room"], authorIds: ["morgan", "morgan"] });

    server.sweepOffline(now);
    expect(server.workers().map(({ userId, online }) => [userId, online])).toEqual([[ada.userId, false], [morgan.userId, true]]);
    expect(server.settledDirectTurn).toHaveBeenCalledExactlyOnceWith("ada-direct", expect.any(String));
    expect(server.failWorkerTurns).toHaveBeenCalledExactlyOnceWith(["ada-room"], expect.any(String));
    expect([...server.inflightWorkerAuthors.keys()]).toEqual(["morgan-direct", "morgan-room"]);

    server.sweepOffline(now + WORKER_OFFLINE_MS + 1);
    expect(server.settledDirectTurn).toHaveBeenLastCalledWith("morgan-direct", expect.any(String));
    expect(server.failWorkerTurns).toHaveBeenLastCalledWith(["morgan-room"], expect.any(String));
    expect(server.inflightWorkerAuthors.size).toBe(0);
  });
});
