import { expect, it, vi } from "vitest";
import { endComputerWait } from "./computer-park.ts";

it.each([
  [true, "parked.computer", 1],
  [false, "parked.computer", 0],
  [true, "working", 0],
] as const)("ends only an outstanding computer wait (parked %s, activity %s)", (parked, activity, calls) => {
  const seats = new Map(parked ? [["turn", "seat"]] : []);
  const setTaskActivity = vi.fn();
  const store = { taskByThread: () => ({ activity }), setTaskActivity } as unknown as Parameters<typeof endComputerWait>[0];
  endComputerWait(store, seats, { id: "turn", botId: "helper", threadId: "desk" });
  expect(seats.size).toBe(0);
  expect(setTaskActivity).toHaveBeenCalledTimes(calls);
  if (calls) expect(setTaskActivity).toHaveBeenCalledWith("helper", "desk", "idle");
});
