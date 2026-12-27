import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BOTTOM_FOLLOW_THRESHOLD, followBottomGrowth, haltBottomChase, smoothBottomFollow, shouldResumeBottomFollow } from "./bottom-follow";

describe("followBottomGrowth", () => {
  it("scrolls resized content to its new bottom while following", () => {
    const calls: ScrollToOptions[] = [];
    const scroller = {
      scrollHeight: 1_240,
      scrollTo: (options: ScrollToOptions) => calls.push(options),
    };

    expect(followBottomGrowth(scroller, true)).toBe(true);
    expect(calls).toEqual([{ top: 1_240 }]);
  });

  it("preserves scrollback when bottom-follow is detached", () => {
    const calls: ScrollToOptions[] = [];
    const scroller = {
      scrollHeight: 1_240,
      scrollTo: (options: ScrollToOptions) => calls.push(options),
    };

    expect(followBottomGrowth(scroller, false)).toBe(false);
    expect(calls).toEqual([]);
  });
});

describe("shouldResumeBottomFollow", () => {
  it("does not re-pin a small upward scroll inside the near-bottom zone", () => {
    expect(
      shouldResumeBottomFollow({
        following: false,
        previousScrollTop: 1_000,
        scrollTop: 992,
        distanceFromBottom: 8,
      }),
    ).toBe(false);
  });

  it("re-pins after scrolling downward to the end", () => {
    expect(
      shouldResumeBottomFollow({
        following: false,
        previousScrollTop: 992,
        scrollTop: 1_000,
        distanceFromBottom: 0,
      }),
    ).toBe(true);
  });

  it("stays detached while downward movement remains away from the end", () => {
    expect(
      shouldResumeBottomFollow({
        following: false,
        previousScrollTop: 500,
        scrollTop: 600,
        distanceFromBottom: BOTTOM_FOLLOW_THRESHOLD,
      }),
    ).toBe(false);
  });

  it("does not re-pin in the old 48px magnet zone", () => {
    expect(
      shouldResumeBottomFollow({
        following: false,
        previousScrollTop: 952,
        scrollTop: 960,
        distanceFromBottom: 40,
      }),
    ).toBe(false);
  });

  it("glides only while a reply is arriving and motion is allowed", () => {
    expect(smoothBottomFollow(true, false)).toBe(true);
    expect(smoothBottomFollow(false, false)).toBe(false);
    expect(smoothBottomFollow(false, true)).toBe(false);
    expect(smoothBottomFollow(true, true)).toBe(false);
  });

  it("does nothing when bottom-follow is already active", () => {
    expect(
      shouldResumeBottomFollow({
        following: true,
        previousScrollTop: 992,
        scrollTop: 1_000,
        distanceFromBottom: 0,
      }),
    ).toBe(false);
  });
});

describe("follow glide", () => {
  const frames: FrameRequestCallback[] = [];

  beforeEach(() => {
    frames.length = 0;
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      frames.push(cb);
      return frames.length;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => {
      const index = id - 1;
      if (frames[index]) frames[index] = () => {};
    });
    vi.stubGlobal("window", { devicePixelRatio: 1 });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function flush() {
    const pending = frames.splice(0);
    for (const cb of pending) cb(0);
  }

  function pane(height: number, view: number, top = 0) {
    const calls: ScrollToOptions[] = [];
    let scrollTop = top;
    const el = {
      scrollHeight: height,
      clientHeight: view,
      get scrollTop() {
        return scrollTop;
      },
      set scrollTop(next: number) {
        scrollTop = next;
      },
      scrollTo(options?: ScrollToOptions) {
        calls.push({ ...options });
        if (typeof options?.top === "number") scrollTop = Math.min(options.top, this.scrollHeight - this.clientHeight);
      },
    };
    return { el, calls };
  }

  it("measures the growing end once per frame and lands with one write", () => {
    const { el, calls } = pane(1_000, 400, 598);
    // The fake browser clamps without going through the instrumented getter.
    el.scrollTo = (options) => { calls.push({ ...options }); el.scrollTop = 600; };
    const read = vi.fn(() => 1_000);
    Object.defineProperty(el, "scrollHeight", { get: read });
    let top = 598;
    const position = vi.fn(() => top);
    const writes = vi.fn((next: number) => { top = next; });
    Object.defineProperty(el, "scrollTop", { get: position, set: writes });
    followBottomGrowth(el, true, true);
    followBottomGrowth(el, true, true);
    expect(read.mock.calls.length).toBeLessThanOrEqual(1);
    for (let i = 0; i < 4 && frames.length; i++) {
      read.mockClear();
      position.mockClear();
      writes.mockClear();
      calls.length = 0;
      flush();
      expect(read).toHaveBeenCalledTimes(1);
      expect(position).toHaveBeenCalledTimes(1);
      expect(writes).toHaveBeenCalledTimes(1);
    }
    expect(el.scrollTop).toBe(600);
  });

  it("glides to the last line and stops", () => {
    const { el, calls } = pane(2_000, 400, 1_400);
    expect(followBottomGrowth(el, true, true)).toBe(true);
    expect(calls).toEqual([]);
    let guard = 0;
    while (calls.length === 0 && guard < 80) {
      flush();
      guard += 1;
    }
    expect(el.scrollTop).toBe(1_600);
    expect(calls).toEqual([{ top: 2_000 }]);
  });

  it("stays one glide while the reply grows and does not jump until growth ends", () => {
    const { el, calls } = pane(1_000, 400, 500);
    followBottomGrowth(el, true, true);
    for (let step = 0; step < 5; step++) {
      flush();
      el.scrollHeight += 80;
      followBottomGrowth(el, true, true);
      expect(calls).toEqual([]);
    }
    let guard = 0;
    while (calls.length === 0 && guard < 80) {
      flush();
      guard += 1;
    }
    expect(calls).toEqual([{ top: el.scrollHeight }]);
    expect(el.scrollTop).toBe(el.scrollHeight - el.clientHeight);
  });

  it("lands at once when the gap is most of the view", () => {
    const { el, calls } = pane(2_000, 400, 0);
    expect(followBottomGrowth(el, true, true)).toBe(true);
    expect(calls).toEqual([{ top: 2_000 }]);
    expect(frames).toHaveLength(0);
  });

  it("lands when a write does not move", () => {
    const { el, calls } = pane(1_000, 400, 500);
    const frozen = 500;
    Object.defineProperty(el, "scrollTop", { get: () => frozen, set: () => {} });
    followBottomGrowth(el, true, true);
    flush();
    expect(calls).toEqual([]);
    flush();
    expect(calls).toEqual([{ top: 1_000 }]);
  });

  it("lets go when the reader moves the pane", () => {
    const { el, calls } = pane(1_000, 400, 500);
    followBottomGrowth(el, true, true);
    flush();
    const moved = el.scrollTop;
    el.scrollTop = moved - 40;
    followBottomGrowth(el, true, true);
    const after = calls.length;
    flush();
    expect(calls.length).toBe(after);
    expect(el.scrollTop).toBe(moved - 40);
  });

  it("stops without moving when follow ends or the chase is halted", () => {
    const { el, calls } = pane(1_000, 400, 500);
    followBottomGrowth(el, true, true);
    expect(followBottomGrowth(el, false, true)).toBe(false);
    flush();
    expect(calls).toEqual([]);
    expect(el.scrollTop).toBe(500);
    followBottomGrowth(el, true, true);
    haltBottomChase(el);
    flush();
    expect(el.scrollTop).toBe(500);
    expect(calls).toEqual([]);
  });

  it("asks for nothing when the pane is already at the end", () => {
    const { el, calls } = pane(1_000, 400, 600);
    expect(followBottomGrowth(el, true, true)).toBe(true);
    expect(calls).toEqual([]);
    expect(frames).toHaveLength(0);
  });

  it("uses a smooth jump when the pane has no layout to glide", () => {
    const calls: ScrollToOptions[] = [];
    const el = { scrollHeight: 1_240, scrollTo: (options?: ScrollToOptions) => calls.push({ ...options }) };
    expect(followBottomGrowth(el, true, true)).toBe(true);
    expect(calls).toEqual([{ top: 1_240, behavior: "smooth" }]);
  });
});
