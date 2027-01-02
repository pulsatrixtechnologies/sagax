// @vitest-environment happy-dom
// In the grok layout the bot panel stays mounted while it leaves, so the
// conversation follows its edge; every other layout, reduced motion and a
// panel that hands its place to another one close at once.
import { act, createElement, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { PANEL_SLIDE_MS, useDockedPanelSlide } from "@/lib/docked-panel-slide";
import { interfaceLayoutChoice } from "@/lib/interface-layout";
import { BotPanelHost } from "./BotPanelHost";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Panel({ id }: { id: string }) {
  const ref = useRef<HTMLElement>(null);
  const leaving = useDockedPanelSlide(ref, true);
  return createElement("aside", { ref, "data-bot": id, "data-leaving": leaving ? "" : undefined });
}

const before = interfaceLayoutChoice.get();
const proto = HTMLElement.prototype as { animate?: unknown };
const own = Object.getOwnPropertyDescriptor(proto, "animate");
const animate = vi.fn((_frames: Keyframe[], _timing: KeyframeAnimationOptions) => ({ cancel: vi.fn() }));
let root: Root;
let host: HTMLDivElement;
const draw = (botId: string | null, taken = false) => act(async () => {
  root.render(createElement(BotPanelHost, { botId, taken, children: (id) => createElement(Panel, { key: id, id }) }));
});
const panel = () => host.querySelector("aside");
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  animate.mockClear();
  proto.animate = animate;
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(308);
  interfaceLayoutChoice.set("grok");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  delete document.documentElement.dataset.reducedMotion;
  interfaceLayoutChoice.set(before);
  if (own) Object.defineProperty(proto, "animate", own);
  else delete proto.animate;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("takes its room from nothing, gives it back, then goes", async () => {
  await draw("iris");
  expect(animate.mock.calls[0]![0][0]).toMatchObject({ marginLeft: "-308px" });
  await draw(null);
  expect(panel()?.hasAttribute("data-leaving")).toBe(true);
  expect(panel()?.getAttribute("data-bot")).toBe("iris");
  expect(animate.mock.calls[1]![0][1]).toMatchObject({ marginRight: "-308px" });
  await pass(PANEL_SLIDE_MS);
  expect(panel()).toBeNull();
});

it("turns around when it is opened again on its way out", async () => {
  await draw("iris");
  const first = panel();
  await draw(null);
  await pass(100);
  await draw("iris");
  expect(panel()).toBe(first);
  expect(panel()?.hasAttribute("data-leaving")).toBe(false);
  expect(animate).toHaveBeenCalledTimes(3);
  await pass(PANEL_SLIDE_MS);
  expect(panel()).toBe(first);
});

it("closes at once under reduced motion", async () => {
  document.documentElement.dataset.reducedMotion = "true";
  await draw("iris");
  await draw(null);
  expect(panel()).toBeNull();
  expect(animate).not.toHaveBeenCalled();
});

it("hands its place to another panel at once, and takes it back the same way", async () => {
  await draw("iris");
  await draw(null, true);
  expect(panel()).toBeNull();
  animate.mockClear();
  await draw("iris", false);
  expect(animate).not.toHaveBeenCalled();
});

it("leaves the other layouts as they were", async () => {
  interfaceLayoutChoice.set("sagax");
  await draw("iris");
  await draw(null);
  expect(panel()).toBeNull();
  expect(animate).not.toHaveBeenCalled();
});
