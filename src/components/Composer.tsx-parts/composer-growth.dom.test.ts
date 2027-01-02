// @vitest-environment happy-dom
import { act, createElement, useRef } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useComposerGrowth } from "./composer-growth";

function Draft() {
  const box = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  useComposerGrowth(box, row, "draft");
  return createElement("div", { ref: box }, createElement("div", { ref: row }));
}

it("leaves the transcript to the dock pad when a shorter draft has already clamped the scroll position", async () => {
  const host = document.createElement("div");
  host.innerHTML = '<div data-transcript-viewport><div role="log"></div></div><div data-composer-dock></div>';
  document.body.append(host);
  const view = host.firstElementChild!;
  const dock = host.lastElementChild!;
  const root = createRoot(dock);
  let resize!: () => void;
  const animate = vi.fn(() => ({ cancel: vi.fn() }));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { resize = callback; }
    observe() {}
    disconnect() {}
  });
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
  const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "animate");
  Object.defineProperty(HTMLElement.prototype, "animate", { configurable: true, value: animate });
  try {
    await act(async () => root.render(createElement(Draft)));
    vi.advanceTimersByTime(40);
    const box = dock.firstElementChild!;
    const log = view.firstElementChild!;
    const translate = vi.fn(() => ({ cancel: vi.fn() }));
    Object.defineProperty(log, "animate", { value: translate });
    Object.defineProperties(view, { scrollHeight: { value: 1100 }, clientHeight: { value: 600 }, scrollTop: { value: 500 } });
    vi.spyOn(box, "getBoundingClientRect")
      .mockReturnValueOnce(new DOMRect(0, 400, 500, 144))
      .mockReturnValueOnce(new DOMRect(0, 500, 500, 44));
    resize();
    resize();
    expect(animate).toHaveBeenCalled();
    expect(translate).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    if (original) Object.defineProperty(HTMLElement.prototype, "animate", original);
    else Reflect.deleteProperty(HTMLElement.prototype, "animate");
    vi.useRealTimers();
    vi.unstubAllGlobals();
    host.remove();
  }
});
