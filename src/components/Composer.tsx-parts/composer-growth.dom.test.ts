// @vitest-environment happy-dom
import { act, createElement, useRef } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useComposerGrowth } from "./composer-growth";

function Draft({ duration }: { duration?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  useComposerGrowth(box, row, "draft", duration);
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

// #11827: the Claude layout's 200 ms; every other layout keeps the app's
it.each([[undefined, 320], [200, 200]])("travels for the duration it is given: %s", async (duration, expected) => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  let resize!: () => void;
  const animate = vi.fn((_frames: Keyframe[], _timing: KeyframeAnimationOptions) => ({ cancel: vi.fn() }));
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
    await act(async () => root.render(createElement(Draft, { duration })));
    vi.advanceTimersByTime(40);
    vi.spyOn(host.firstElementChild!, "getBoundingClientRect")
      .mockReturnValueOnce(new DOMRect(0, 500, 500, 44))
      .mockReturnValue(new DOMRect(0, 460, 500, 84));
    resize();
    resize();
    expect(animate.mock.calls[0]?.[1]).toMatchObject({ duration: expected });
  } finally {
    await act(async () => root.unmount());
    if (original) Object.defineProperty(HTMLElement.prototype, "animate", original);
    else Reflect.deleteProperty(HTMLElement.prototype, "animate");
    vi.useRealTimers();
    vi.unstubAllGlobals();
    host.remove();
  }
});

// Resizing the dock inside the notification that reports the row is an error
// to the browser, and waiting a frame instead drops the controls (#11742).
it("travels on in the same frame when a line lands mid-travel, and gives the dock its new size on the next", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  let resize!: () => void;
  let height = 44;
  type Played = { frames: Keyframe[]; playState: string; cancel: () => void };
  const played: Played[] = [];
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { resize = callback; }
    observe() {}
    disconnect() {}
  });
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
  const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "animate");
  Object.defineProperty(HTMLElement.prototype, "animate", { configurable: true, value: (frames: Keyframe[]) => {
    const one: Played = { frames, playState: "running", cancel: () => { one.playState = "idle"; } };
    played.push(one);
    return one;
  } });
  try {
    await act(async () => root.render(createElement(Draft)));
    const box = host.firstElementChild as HTMLElement;
    vi.spyOn(box, "getBoundingClientRect").mockImplementation(() => {
      const travel = played.find(({ frames, playState }) => playState === "running" && frames[0]!.height !== undefined);
      const shown = travel ? parseFloat(String(travel.frames[0]!.height)) + 5 : height;
      return new DOMRect(0, 500 - shown, 500, shown);
    });
    resize();
    vi.advanceTimersByTime(40);
    height = 64;
    resize();
    expect(played.filter(({ playState }) => playState === "running")).toHaveLength(1);
    height = 84;
    resize();
    const now = played.filter(({ playState }) => playState === "running");
    const travel = now.find(({ frames }) => frames[0]!.height !== undefined);
    const hold = now.find(({ frames }) => frames[0]!.height === undefined);
    expect(travel?.frames[1]!.height).toBe("84px");
    expect(hold?.frames[0]).toEqual({ marginTop: "-5px" });
    vi.advanceTimersByTime(17);
    expect(hold?.playState).toBe("idle");
    expect(travel?.playState).toBe("running");
  } finally {
    await act(async () => root.unmount());
    if (original) Object.defineProperty(HTMLElement.prototype, "animate", original);
    else Reflect.deleteProperty(HTMLElement.prototype, "animate");
    vi.useRealTimers();
    vi.unstubAllGlobals();
    host.remove();
  }
});
