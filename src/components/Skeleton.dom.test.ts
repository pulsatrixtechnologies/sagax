// @vitest-environment happy-dom
import { createElement, act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MOTION_MS } from "@/lib/motion";
import { SkeletonRows, useSkeletonReady } from "./Skeleton";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Harness() {
  const [active, setActive] = useState(true);
  const shown = useSkeletonReady(active);
  return createElement("div", null,
    createElement("button", { type: "button", onClick: () => setActive(false) }, "stop"),
    createElement("button", { type: "button", onClick: () => setActive(true) }, "start"),
    createElement("div", { "data-probe": "", "data-skeleton-shown": shown ? "true" : "false" }),
  );
}

describe("the skeleton wait", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
  });

  it("shows nothing until the slow delay, then the bars", () => {
    act(() => { root.render(createElement(SkeletonRows, { label: "Loading files…", rows: 2 })); });
    expect(host.querySelector("[data-skeleton-shown]")?.getAttribute("data-skeleton-shown")).toBe("false");
    act(() => { vi.advanceTimersByTime(MOTION_MS.slow - 1); });
    expect(host.querySelector("[data-skeleton-shown]")?.getAttribute("data-skeleton-shown")).toBe("false");
    act(() => { vi.advanceTimersByTime(1); });
    expect(host.querySelector("[data-skeleton-shown]")?.getAttribute("data-skeleton-shown")).toBe("true");
    expect(host.querySelectorAll(".skeleton-bar").length).toBeGreaterThan(0);
    expect(host.querySelectorAll(".animate-pulse")).toHaveLength(0);
  });

  it("starts the wait again when loading becomes active", () => {
    act(() => { root.render(createElement(Harness)); });
    act(() => { vi.advanceTimersByTime(MOTION_MS.slow); });
    expect(host.querySelector("[data-probe]")?.getAttribute("data-skeleton-shown")).toBe("true");
    act(() => { host.querySelector("button")!.click(); });
    expect(host.querySelector("[data-probe]")?.getAttribute("data-skeleton-shown")).toBe("false");
    act(() => { host.querySelectorAll("button")[1]!.click(); });
    expect(host.querySelector("[data-probe]")?.getAttribute("data-skeleton-shown")).toBe("false");
    act(() => { vi.advanceTimersByTime(MOTION_MS.slow - 1); });
    expect(host.querySelector("[data-probe]")?.getAttribute("data-skeleton-shown")).toBe("false");
    act(() => { vi.advanceTimersByTime(1); });
    expect(host.querySelector("[data-probe]")?.getAttribute("data-skeleton-shown")).toBe("true");
  });
});
