import { expect, it, vi } from "vitest";
import { loadSnapshotBoundary } from "./api";

it.each(["chat", "panel"])("releases a stalled %s snapshot for recovery", async (lane) => {
  vi.useFakeTimers();
  try {
    const retry = vi.fn();
    const stalled = () => new Promise<void>(() => {});
    const ready = async () => {};
    const result = vi.fn();
    void loadSnapshotBoundary(lane === "chat" ? stalled : ready,
      [{ key: "panel", load: lane === "panel" ? stalled : ready }], retry).then(result);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(result).toHaveBeenCalledWith(lane !== "chat");
    expect(retry).toHaveBeenCalledTimes(lane === "panel" ? 1 : 0);
  } finally {
    vi.useRealTimers();
  }
});
