import { expect, it, vi } from "vitest";
import { createStopParallelTask } from "./stopParallelTask.ts";

function setup() {
  const order: string[] = [];
  const host = {
    pendingParallelTask: () => ({ bot: { id: "bot-1" } }),
    parallelStops: new Set<string>(),
    threadBusy: () => true,
    handoffs: { stoppedByPerson: (threadId: string) => order.push(`withdraw:${threadId}`) },
    interruptDirectThread: async (_botId: string, threadId: string) => { order.push(`interrupt:${threadId}`); },
    settleParallelTask: vi.fn(),
  };
  return { host, order, stop: createStopParallelTask(() => host) };
}

// #11653: a message whose prompt never went out waits for the next turn, except when a person stopped it
it("withdraws a running parallel task's message before it interrupts the engine", async () => {
  const { host, order, stop } = setup();
  expect(await stop("bot-1", "task-1")).toBe("stopped");
  expect(order).toEqual(["withdraw:task-1", "interrupt:task-1"]);
  expect(host.settleParallelTask).not.toHaveBeenCalled();
});

it("leaves another bot's parallel task alone", async () => {
  const { host, order, stop } = setup();
  expect(await stop("bot-2", "task-1")).toBe("not_pending");
  expect(order).toEqual([]);
  expect(host.parallelStops.size).toBe(0);
});
