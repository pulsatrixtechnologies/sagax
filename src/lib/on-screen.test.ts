// @vitest-environment happy-dom
// "Near the screen": within NEAR_SCREEN_MARGIN of the window, told at once from the element's box and later by an
// observer whose margin also reaches into the boxes the element scrolls in.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

class WatchingObserver {
  static all: WatchingObserver[] = [];
  watched = new Set<Element>();
  constructor(public report: (changes: { target: Element; isIntersecting: boolean }[]) => void, public options?: IntersectionObserverInit) { WatchingObserver.all.push(this); }
  observe(target: Element) { this.watched.add(target); }
  unobserve(target: Element) { this.watched.delete(target); }
}

let nearScreenNow: typeof import("./on-screen").nearScreenNow;
let whenNearScreen: typeof import("./on-screen").whenNearScreen;
let NEAR_SCREEN_MARGIN: number;
const SCREEN = 700;
const boxAt = (top: number, height = 40) => {
  const element = document.createElement("div");
  element.getBoundingClientRect = () => new DOMRect(0, top, 300, height);
  return element;
};

beforeEach(async () => {
  vi.resetModules();
  WatchingObserver.all = [];
  vi.stubGlobal("IntersectionObserver", WatchingObserver);
  Object.defineProperty(window, "innerHeight", { value: SCREEN, configurable: true });
  ({ nearScreenNow, whenNearScreen, NEAR_SCREEN_MARGIN } = await import("./on-screen"));
});
afterEach(() => vi.unstubAllGlobals());

describe("nearScreenNow", () => {
  it("counts the screen and the margin past each edge", () => {
    expect(nearScreenNow(boxAt(100))).toBe(true);
    expect(nearScreenNow(boxAt(-NEAR_SCREEN_MARGIN - 40))).toBe(true);
    expect(nearScreenNow(boxAt(-NEAR_SCREEN_MARGIN - 41))).toBe(false);
    expect(nearScreenNow(boxAt(SCREEN + NEAR_SCREEN_MARGIN))).toBe(true);
    expect(nearScreenNow(boxAt(SCREEN + NEAR_SCREEN_MARGIN + 1))).toBe(false);
  });

  it("says near where it cannot tell: an element with no box, a browser with no observer", () => {
    expect(nearScreenNow(document.createElement("div"))).toBe(true);
    vi.stubGlobal("IntersectionObserver", undefined);
    expect(nearScreenNow(boxAt(-5000))).toBe(true);
  });
});

describe("whenNearScreen", () => {
  it("tells once, when the observer says the element came within the margin, then stops watching", () => {
    const element = boxAt(-5000);
    const near = vi.fn();
    whenNearScreen(element, near);
    const observer = WatchingObserver.all[0]!;
    expect(observer.options).toMatchObject({ rootMargin: `${NEAR_SCREEN_MARGIN}px 0px`, scrollMargin: `${NEAR_SCREEN_MARGIN}px 0px` });
    observer.report([{ target: element, isIntersecting: false }]);
    expect(near).not.toHaveBeenCalled();
    observer.report([{ target: element, isIntersecting: true }]);
    expect(near).toHaveBeenCalledTimes(1);
    expect(observer.watched.has(element)).toBe(false);
  });

  it("tells nothing once cancelled", () => {
    const element = boxAt(-5000);
    const near = vi.fn();
    const cancel = whenNearScreen(element, near);
    const observer = WatchingObserver.all[0]!;
    cancel();
    observer.report([{ target: element, isIntersecting: true }]);
    expect(near).not.toHaveBeenCalled();
  });
});
