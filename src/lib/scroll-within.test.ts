// @vitest-environment happy-dom
// #11475: rows drawn for the first time during a jump push its target away.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { centerWithin, holdCentered } from "./scroll-within";

const PANE = 400;
const HEIGHT = 5_000;
let scroller: HTMLElement;
/** Where the row starts in the thread, and its height: 100px tall, centred at offset - 150. */
let offset: number;
let frames: FrameRequestCallback[];
let release: () => void;

const rect = (top: number, height: number) => ({ top, height, bottom: top + height }) as DOMRect;
const row = () => {
  const element = document.createElement("div");
  element.getBoundingClientRect = () => rect(offset - scroller.scrollTop, 100);
  scroller.replaceChildren(element);
  return element;
};
const tick = (count: number) => {
  for (let i = 0; i < count; i++) for (const frame of frames.splice(0)) frame(performance.now());
};

beforeEach(() => {
  scroller = document.createElement("div");
  scroller.style.overflowY = "auto";
  document.body.append(scroller);
  Object.defineProperties(scroller, { clientHeight: { value: PANE }, scrollHeight: { value: HEIGHT } });
  scroller.getBoundingClientRect = () => rect(0, PANE);
  scroller.scrollTo = ((options: ScrollToOptions) => { scroller.scrollTop = options.top!; }) as typeof scroller.scrollTo;
  offset = 2_000;
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
  vi.stubGlobal("cancelAnimationFrame", () => { frames = []; });
});
afterEach(() => { release?.(); vi.unstubAllGlobals(); document.body.replaceChildren(); });

const land = () => {
  let target = row();
  centerWithin(target, "instant");
  release = holdCentered(() => ({ target }));
  return { replace: () => { target = row(); } };
};

describe("a jump holds its target in the middle until the thread rests", () => {
  it("centres it again after the rows above it took their real height", () => {
    land();
    expect(scroller.scrollTop).toBe(1_850);
    tick(2);
    offset = 2_600;
    tick(8);
    expect(scroller.scrollTop).toBe(2_450);
    // and once more, as the rows drawn by that move settle in turn
    offset = 2_700;
    tick(8);
    expect(scroller.scrollTop).toBe(2_550);
  });

  it("centres the words found, not the whole message", () => {
    const target = row();
    const range = { getBoundingClientRect: () => rect(offset + 300 - scroller.scrollTop, 20) } as Range;
    centerWithin(target, "instant");
    release = holdCentered(() => ({ target, range }));
    tick(8);
    expect(scroller.scrollTop).toBe(2_110);
  });

  it("follows a message that a re-render replaced", () => {
    const jump = land();
    offset = 2_300;
    jump.replace();
    tick(8);
    expect(scroller.scrollTop).toBe(2_150);
  });

  it("stops at the thread's end", () => {
    land();
    offset = HEIGHT - 100;
    tick(40);
    expect(scroller.scrollTop).toBe(HEIGHT - PANE);
    expect(frames).toHaveLength(0);
  });

  it("leaves a smooth scroll on its way alone", () => {
    land();
    for (scroller.scrollTop = 0; scroller.scrollTop < 1_000; ) {
      const top = (scroller.scrollTop += 100);
      tick(1);
      expect(scroller.scrollTop).toBe(top);
    }
  });

  it("ends once the thread rested, so a later change is not its own", () => {
    land();
    tick(30);
    expect(frames).toHaveLength(0);
    offset = 3_000;
    tick(10);
    expect(scroller.scrollTop).toBe(1_850);
  });

  it.each(["wheel", "touchstart", "pointerdown", "keydown"])("gives way to the reader (%s)", (gesture) => {
    land();
    tick(1);
    window.dispatchEvent(new Event(gesture));
    offset = 2_600;
    tick(20);
    expect(scroller.scrollTop).toBe(1_850);
  });
});
