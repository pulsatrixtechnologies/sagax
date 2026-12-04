import { expireWorkers, type Worker, type WorkerRouteDeps } from "./workers.ts";

export function workerKey({ userId, deviceId }: Pick<Worker, "userId" | "deviceId">): string {
  return JSON.stringify([userId, deviceId]);
}

type WorkerLifecycleDeps = Pick<WorkerRouteDeps, "workers" | "replace"> & {
  sessionDeviceIds: Map<string, string>;
  loopbackDeviceIds: Map<string, string>;
  deviceOwnerSession: Map<string, string>;
  inflightWorkerTurns: Map<string, string[]>;
  inflightWorkerAuthors: Map<string, string>;
  finishDirectTurn(messageId: string, detail: string): void;
  failWorkerTurns(messageIds: readonly string[], detail?: string): void;
};

type WorkerLifecycle = Required<Pick<WorkerRouteDeps, "rememberDevice" | "onTurnPulled" | "onWorkerSocketClose">> & {
  sweepOffline(now: number): void;
};

export function createWorkerLifecycle(deps: WorkerLifecycleDeps): WorkerLifecycle {
  return {
    rememberDevice(input) {
      const { sessionId, userId, deviceId } = input;
      if (sessionId) deps.sessionDeviceIds.set(sessionId, deviceId);
      else if (userId) deps.loopbackDeviceIds.set(userId, deviceId);
      deps.deviceOwnerSession.set(workerKey(input), sessionId ?? "");
    },
    onTurnPulled(input) {
      const { messageIds, authorIds } = input;
      if (!messageIds.length) return;
      const key = workerKey(input);
      const prev = deps.inflightWorkerTurns.get(key) ?? [];
      const added = messageIds.filter((id) => !prev.includes(id));
      deps.inflightWorkerTurns.set(key, [...prev, ...added]);
      for (const id of added) {
        const author = authorIds[messageIds.indexOf(id)];
        if (author) deps.inflightWorkerAuthors.set(id, author);
      }
    },
    onWorkerSocketClose(input) {
      const held = new Set(deps.inflightWorkerTurns.get(workerKey(input)) ?? []);
      deps.failWorkerTurns(input.messageIds.filter((id) => held.has(id)));
    },
    sweepOffline(now: number) {
      const workers = deps.workers();
      const next = expireWorkers(workers, now);
      if (next === workers) return;
      deps.replace(next);
      const detail = "The turn failed because the computer went offline.";
      for (const [index, worker] of next.entries()) {
        if (worker.online || !workers[index]?.online) continue;
        const key = workerKey(worker);
        const held = [...(deps.inflightWorkerTurns.get(key) ?? [])];
        for (const messageId of held) deps.finishDirectTurn(messageId, detail);
        const left = deps.inflightWorkerTurns.get(key) ?? [];
        if (left.length) deps.failWorkerTurns(left, detail);
      }
    },
  };
}
