// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { subscribeFrames } from "open-bot-avatar/dom";
import { ShapeMascot, type ShapeMascotProps } from "./ShapeMascot";
import { loadAllBakedStills } from "./shape-stills";

vi.mock("open-bot-avatar/dom", async (original) => ({
  ...await original<typeof import("open-bot-avatar/dom")>(),
  subscribeFrames: vi.fn(() => () => {}),
}));

it("leaves idle sidebar shapes off the frame clock, returning to it for work (#9982)", async () => {
  await loadAllBakedStills();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("IntersectionObserver", undefined);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const draw = (props: Partial<ShapeMascotProps>) => act(() => {
    root.render(createElement(ShapeMascot, { shape: "circle", color: "blue", size: 44, alive: true, animated: false, ...props }));
  });
  try {
    await draw({});
    expect(host.querySelector("[data-shape-alive]")).toBeTruthy();
    expect(subscribeFrames).not.toHaveBeenCalled();
    expect(host.querySelector("[data-shape-rest] svg use")).toBeTruthy();
    await act(() => { window.dispatchEvent(new Event("pointermove")); });
    expect(host.querySelector("[data-shape-live]")).toBeTruthy();
    await act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(host.querySelector("[data-shape-rest]")).toBeTruthy();
    vi.mocked(subscribeFrames).mockClear();
    await draw({ agentState: "working" });
    expect(subscribeFrames).toHaveBeenCalledOnce();
    expect(host.querySelector("[data-shape-rest]")).toBeNull();
    await draw({ engineLook: { motion: "reduced" } });
    expect(host.querySelector("[data-shape-rest]")).toBeNull();
    expect(subscribeFrames).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
