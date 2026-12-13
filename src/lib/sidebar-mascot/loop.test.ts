// The sidebar's mascot loop sleeps once every avatar rests: it used to run at
// the display's rate forever, rewriting every face (2026-10-18).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { attachSidebarMascotRoot, registerSidebarMascot, resetSidebarMascotLoopForTests, setSidebarMascotReducedMotion } from "./loop";

const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;

function fakeSidebar() {
  const listeners: Record<string, (event: never) => void> = {};
  return {
    el: {
      getBoundingClientRect: () => rect(0, 0, 260, 600),
      addEventListener: (type: string, fn: (event: never) => void) => (listeners[type] = fn),
      removeEventListener: () => {},
    } as unknown as HTMLElement,
    fire: (type: string, event: object = {}) => listeners[type]?.(event as never),
  };
}

describe("the sidebar mascot loop", () => {
  let frames: FrameRequestCallback[] = [];
  let clock = 0;
  const run = (max = 400) => {
    let n = 0;
    while (frames.length && n < max) {
      clock += 16;
      frames.shift()!(clock);
      n += 1;
    }
    return n;
  };

  beforeEach(() => {
    frames = [];
    clock = 0;
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
    vi.stubGlobal("cancelAnimationFrame", () => {});
    vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {} });
    resetSidebarMascotLoopForTests();
    setSidebarMascotReducedMotion(false);
  });
  afterEach(() => {
    attachSidebarMascotRoot(null);
    resetSidebarMascotLoopForTests();
    vi.unstubAllGlobals();
  });

  it("stops at rest, follows the pointer, then sleeps again once it is still or gone", () => {
    const side = fakeSidebar();
    attachSidebarMascotRoot(side.el);
    const gazes: number[] = [];
    let rests = 0;
    registerSidebarMascot({ getBox: () => rect(10, 100, 36, 36), onRest: () => (rests += 1), onGaze: (g) => gazes.push(g.x) });
    // registering asks for one frame; nothing moves, so the loop ends there
    expect(run()).toBeLessThanOrEqual(1);
    expect(frames).toHaveLength(0);

    side.fire("pointermove", { pointerType: "mouse", clientX: 200, clientY: 120 });
    const following = run();
    expect(following).toBeGreaterThan(5);
    // a still pointer: the gaze settles and the loop sleeps instead of spinning at display rate
    expect(following).toBeLessThan(400);
    expect(frames).toHaveLength(0);
    expect(gazes[gazes.length - 1]).toBeGreaterThan(0);

    side.fire("pointerleave");
    run();
    expect(frames).toHaveLength(0);
    expect(rests).toBeGreaterThan(0);
  });

  it("does not measure the sidebar while a gaze only eases back to rest", () => {
    // A box read on the way back to rest forced a layout on every such frame,
    // including while a person typed in the composer. The return uses the gaze
    // already stored, so it measures nothing.
    let rects = 0;
    let boxes = 0;
    const side = fakeSidebar();
    const measure = side.el.getBoundingClientRect.bind(side.el);
    side.el.getBoundingClientRect = () => { rects += 1; return measure(); };
    attachSidebarMascotRoot(side.el);
    registerSidebarMascot({ getBox: () => { boxes += 1; return rect(10, 100, 36, 36); }, onRest: () => {}, onGaze: () => {} });
    run();
    side.fire("pointermove", { pointerType: "mouse", clientX: 200, clientY: 120 });
    run(8);
    const beforeLeave = { rects, boxes };
    side.fire("pointerleave");
    run();
    expect(rects).toBe(beforeLeave.rects);
    expect(boxes).toBe(beforeLeave.boxes);
  });

  it("reads no box in the frame: the boxes are read when the pointer moves or the sidebar scrolls (M-20261210-020)", () => {
    const side = fakeSidebar();
    attachSidebarMascotRoot(side.el);
    const calls: string[] = [];
    for (const [name, top] of [["a", 100], ["b", 150], ["c", 200]] as const) {
      registerSidebarMascot({
        getBox: () => { calls.push(`read ${name}`); return rect(10, top, 36, 36); },
        onRest: () => calls.push(`write ${name}`),
        onGaze: (_gaze, _intensity, box) => calls.push(`write ${name} ${box.top}`),
      });
    }
    run();
    calls.length = 0;
    side.fire("pointermove", { pointerType: "mouse", clientX: 200, clientY: 160 });
    // the pointer's event reads every face once, before any write
    expect(calls).toEqual(["read a", "read b", "read c"]);
    calls.length = 0;
    clock += 16;
    frames.shift()!(clock);
    // the frame writes each face from those boxes and reads none
    expect(calls).toEqual(["write a 100", "write b 150", "write c 200"]);
    // a scroll moves the faces: its event reads them again
    calls.length = 0;
    side.fire("scroll");
    expect(calls).toEqual(["read a", "read b", "read c"]);
  });

  it("a scroll under a still pointer wakes it", () => {
    const side = fakeSidebar();
    attachSidebarMascotRoot(side.el);
    registerSidebarMascot({ getBox: () => rect(10, 100, 36, 36), onRest: () => {}, onGaze: () => {} });
    run();
    side.fire("scroll");
    expect(frames.length).toBe(1);
  });
});
