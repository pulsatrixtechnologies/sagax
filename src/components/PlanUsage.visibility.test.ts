// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { usePlanUsage } from "./PlanUsage";

const seen = vi.hoisted(() => ({ calls: [] as string[] }));

vi.mock("@/state/store", async (original) => ({
  ...await original<typeof import("@/state/store")>(),
  api: vi.fn((path: string) => {
    seen.calls.push(String(path));
    return Promise.resolve({ providers: [] });
  }),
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

it("reads the limits once, at once, when the page is shown again (#9735)", async () => {
  vi.useFakeTimers();
  seen.calls.length = 0;
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const host = document.createElement("div");
  const root = createRoot(host);
  function Limits() { usePlanUsage(); return null; }
  try {
    await act(async () => root.render(createElement(Limits)));
    expect(seen.calls).toHaveLength(1);
    seen.calls.length = 0;

    visibility.mockReturnValue("hidden");
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    // Past a whole polling cycle away: nothing is read while the page is hidden.
    await act(async () => vi.advanceTimersByTime(130_000));
    expect(seen.calls).toHaveLength(0);

    visibility.mockReturnValue("visible");
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(seen.calls).toHaveLength(1);
  } finally {
    await act(async () => root.unmount());
    visibility.mockRestore();
    vi.useRealTimers();
  }
});