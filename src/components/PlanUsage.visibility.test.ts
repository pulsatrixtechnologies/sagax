// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { usePlanUsage } from "./PlanUsage";

vi.mock("@/state/store", async (original) => ({
  ...await original<typeof import("@/state/store")>(),
  api: vi.fn(() => new Promise(() => {})),
}));

it("pauses the usage clock while hidden and catches up on return", async () => {
  vi.useFakeTimers();
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  const host = document.createElement("div");
  const root = createRoot(host);
  function Clock() { return String(usePlanUsage().now); }
  try {
    await act(async () => root.render(createElement(Clock)));
    const start = host.textContent;
    await act(async () => vi.advanceTimersByTime(31000));
    expect(host.textContent).toBe(start);
    visibility.mockReturnValue("visible");
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(host.textContent).toBe(String(Date.now()));
  } finally {
    await act(async () => root.unmount());
    visibility.mockRestore();
    vi.useRealTimers();
  }
});
