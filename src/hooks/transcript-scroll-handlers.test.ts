// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { transcriptScrollHandlers } from "./transcript-scroll-handlers";

it("shares one geometry snapshot across end detection, reading place and follow", () => {
  const pane = document.createElement("div");
  const top = vi.fn(() => 500);
  const height = vi.fn(() => 1200);
  const client = vi.fn(() => 400);
  Object.defineProperties(pane, {
    scrollTop: { get: top }, scrollHeight: { get: height }, clientHeight: { get: client },
  });
  const previousScrollTop = { current: 600 };
  const setBottomFollow = vi.fn();
  const { onScroll } = transcriptScrollHandlers({
    scrollRef: { current: pane }, followRef: { current: false },
    previousScrollHeight: { current: 1200 }, previousScrollTop,
    touchY: { current: 0 }, landingRef: { current: false }, keptEndRef: { current: null },
    setBottomFollow, canScrollUp: () => true, triggerAutoEarlier: vi.fn(),
  });
  onScroll();
  expect(previousScrollTop.current).toBe(500);
  expect(setBottomFollow).not.toHaveBeenCalled();
  expect([top, height, client].map(read => read.mock.calls.length)).toEqual([1, 1, 1]);
});
