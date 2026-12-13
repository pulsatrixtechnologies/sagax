import { expect, it, vi } from "vitest";
import { createAdaptiveScheduler } from "./adaptive-poll";

it("replaces the idle preview deadline when work starts and cancels on close", () => {
  vi.useFakeTimers();
  try {
    const run = vi.fn();
    let delay = 24000;
    const timer = createAdaptiveScheduler(() => delay, run);
    timer.schedule();
    delay = 3500;
    timer.schedule();
    vi.advanceTimersByTime(delay - 1);
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(run).toHaveBeenCalledOnce();
    timer.schedule();
    timer.cancel();
    timer.schedule();
    vi.runAllTimers();
    expect(run).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});
