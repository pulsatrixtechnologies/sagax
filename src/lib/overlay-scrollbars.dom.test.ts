// @vitest-environment happy-dom
// Overlay scrollbars (2026-10-18): the scrolled element wears is-scrolling and
// its thumb shows only after a person's gesture, then both fade after IDLE_MS.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  GESTURE_WINDOW_MS,
  IDLE_MS,
  SCROLLING_CLASS,
  THUMB_BASE_LAYER,
  installOverlayScrollbars,
  scrollerLayer,
  scrollDeltaForThumbDelta,
  thumbGeometry,
} from "./overlay-scrollbars";

describe("thumbGeometry", () => {
  it("sizes the thumb by the visible share and places it by the scroll ratio", () => {
    expect(thumbGeometry({ scrollSize: 1000, clientSize: 250, scrollPos: 0, trackLength: 200 })).toEqual({ size: 50, offset: 0 });
    expect(thumbGeometry({ scrollSize: 1000, clientSize: 250, scrollPos: 750, trackLength: 200 })).toEqual({ size: 50, offset: 150 });
    expect(thumbGeometry({ scrollSize: 1000, clientSize: 250, scrollPos: 375, trackLength: 200 })).toEqual({ size: 50, offset: 75 });
  });

  it("keeps a minimum size and reads RTL negative offsets", () => {
    expect(thumbGeometry({ scrollSize: 100_000, clientSize: 100, scrollPos: -99_900, trackLength: 100 })).toEqual({ size: 32, offset: 68 });
  });

  it("returns null when nothing overflows", () => {
    expect(thumbGeometry({ scrollSize: 300, clientSize: 300, scrollPos: 0, trackLength: 300 })).toBeNull();
  });

  it("maps a thumb drag to the scroll distance", () => {
    expect(scrollDeltaForThumbDelta(15, { scrollSize: 1000, clientSize: 250, scrollPos: 0, trackLength: 200 })).toBe(75);
  });
});

describe("installOverlayScrollbars", () => {
  let uninstall: () => void = () => undefined;
  let scroller: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "requestAnimationFrame", "cancelAnimationFrame"] });
    document.documentElement.dataset.skin = "pulsatrix";
    scroller = document.createElement("div");
    scroller.style.overflowY = "auto";
    scroller.style.height = "100px";
    Object.defineProperty(scroller, "scrollHeight", { configurable: true, value: 1000 });
    Object.defineProperty(scroller, "clientHeight", { configurable: true, value: 100 });
    scroller.getBoundingClientRect = () => ({ top: 0, left: 0, right: 300, bottom: 100, width: 300, height: 100, x: 0, y: 0, toJSON: () => ({}) });
    document.body.appendChild(scroller);
    uninstall = installOverlayScrollbars(document);
  });

  afterEach(() => {
    uninstall();
    scroller.remove();
    delete document.documentElement.dataset.skin;
    vi.useRealTimers();
  });

  const wheel = () => scroller.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: 40 }));
  const scroll = () => scroller.dispatchEvent(new Event("scroll"));

  it.each([1, 1.25])("keeps table thumbs between sticky titles and the composer, page zoom %s (#11363, #11362)", (zoom) => {
    Object.defineProperty(document.body, "currentCSSZoom", { configurable: true, value: zoom });
    const pane = document.createElement("div");
    pane.dataset.transcriptViewport = "";
    pane.style.scrollPaddingBottom = "24px";
    pane.getBoundingClientRect = scroller.getBoundingClientRect;
    document.body.append(pane);
    pane.append(scroller);
    try {
      scroller.dataset.tableScroll = "";
      scroller.style.scrollPaddingTop = "20px";
      scroller.style.overflowX = "auto";
      Object.defineProperties(scroller, { scrollWidth: { value: 900 }, clientWidth: { value: 300 } });
      wheel();
      scroll();
      vi.advanceTimersByTime(20);
      const thumb = (axis: string) => document.querySelector<HTMLElement>(`[data-overlay-scrollbar-part="${axis}"]`)!;
      expect.soft(thumb("y").style.top).toBe("22px");
      // The pane ends at 100 window pixels: 24 for the composer and 12 for the thumb above it, zoomed.
      expect.soft(parseFloat(thumb("x").style.top)).toBeCloseTo(100 / zoom - 36);
      expect(thumb("x").dataset.visible).toBe("true");
    } finally {
      delete (document.body as { currentCSSZoom?: number }).currentCSSZoom;
      pane.remove();
    }
  });

  describe("a scroller only part of which shows (#11362)", () => {
    const thumbBox = (axis: string) => {
      const { style } = document.querySelector<HTMLElement>(`[data-overlay-scrollbar-part="${axis}"][data-visible="true"]`)!;
      const [left, top] = [parseFloat(style.left), parseFloat(style.top)];
      return { left, top, right: left + (parseFloat(style.width) || 10), bottom: top + (parseFloat(style.height) || 10) };
    };
    const show = (rect: DOMRect) => {
      scroller.style.overflowX = "auto";
      Object.defineProperties(scroller, { scrollWidth: { value: 9000 }, clientWidth: { value: rect.width } });
      scroller.getBoundingClientRect = () => rect;
      scroller.scrollTop = 900;
      scroller.scrollLeft = 9000;
      wheel();
      scroll();
      vi.advanceTimersByTime(20);
    };

    it("keeps both bars inside the window", () => {
      show(new DOMRect(-50, -50, innerWidth + 200, innerHeight + 200));
      for (const axis of ["x", "y"]) {
        const box = thumbBox(axis);
        expect.soft(Math.min(box.left, box.top), axis).toBeGreaterThanOrEqual(0);
        expect.soft(box.right, axis).toBeLessThanOrEqual(innerWidth);
        expect.soft(box.bottom, axis).toBeLessThanOrEqual(innerHeight);
      }
    });

    it.each([["static", 200], ["fixed", 300]])("keeps both bars inside an ancestor that cuts it, %s scroller", (position, edge) => {
      const frame = document.body.appendChild(document.createElement("div"));
      Object.assign(frame.style, { overflowX: "hidden", overflowY: "hidden" });
      frame.getBoundingClientRect = () => new DOMRect(0, 0, 200, 200);
      frame.append(scroller);
      scroller.style.position = position;
      try {
        show(new DOMRect(0, 0, 300, 300));
        // A fixed box is not cut by the ancestors it sits in.
        expect.soft(thumbBox("y").right).toBe(edge - 2);
        expect.soft(thumbBox("x").bottom).toBe(edge - 2);
      } finally { frame.remove(); }
    });

    const overflows = ["visible", "clip", "hidden", "auto", "scroll"];
    it.each(overflows.flatMap((x) => overflows.map((y) => [x, y])))("cuts each axis on its own: overflow-x %s, overflow-y %s", (overflowX, overflowY) => {
      const frame = document.body.appendChild(document.createElement("div"));
      Object.assign(frame.style, { overflowX, overflowY });
      frame.getBoundingClientRect = () => new DOMRect(0, 0, 200, 200);
      frame.append(scroller);
      try {
        show(new DOMRect(0, 0, 300, 300));
        expect.soft(thumbBox("y").right).toBe((overflowX === "visible" ? 300 : 200) - 2);
        expect.soft(thumbBox("x").bottom).toBe((overflowY === "visible" ? 300 : 200) - 2);
      } finally { frame.remove(); }
    });

    it("keeps the bar of a menu that opens above a frame clipped in width only", () => {
      // The composer's "/" and "@" menus: wholly above the frame that clips them.
      const frame = document.body.appendChild(document.createElement("div"));
      Object.assign(frame.style, { overflowX: "clip", position: "relative" });
      frame.getBoundingClientRect = () => new DOMRect(0, 400, 250, 60);
      frame.append(scroller);
      Object.assign(scroller.style, { position: "absolute", bottom: "100%" });
      try {
        show(new DOMRect(0, 100, 300, 300));
        const box = thumbBox("y");
        expect.soft(box.right).toBe(248);
        expect.soft(box.top).toBeGreaterThanOrEqual(102);
        expect.soft(box.bottom).toBe(400 - 2 - 8);
      } finally { frame.remove(); }
    });
  });

  it("shares one track measurement across axes and successive scroll frames", () => {
    scroller.style.overflowX = "auto";
    Object.defineProperties(scroller, { scrollWidth: { value: 900 }, clientWidth: { value: 300 } });
    const style = vi.spyOn(window, "getComputedStyle");
    wheel();
    scroll();
    vi.advanceTimersByTime(20);
    expect(document.querySelectorAll('[data-overlay-scrollbar-part][data-visible="true"]')).toHaveLength(2);
    scroller.scrollTop = 450;
    scroll();
    vi.advanceTimersByTime(20);
    // One style read for the track and one for its stacking context.
    const reads = style.mock.calls.filter(([element]) => element === scroller);
    style.mockRestore();
    expect(reads).toHaveLength(2);
    expect(document.querySelector<HTMLElement>('[data-overlay-scrollbar-part="y"]')!.style.top).toBe("30px");
  });

  function pushScrollerDown() {
    const sibling = document.createElement("div");
    sibling.style.height = "100px";
    scroller.before(sibling);
    // happy-dom has no layout engine. Model the shift without a resize.
    const rect = scroller.getBoundingClientRect();
    scroller.getBoundingClientRect = () => ({ ...rect, top: 100, y: 100, bottom: 200 });
    return sibling;
  }

  it("moves the thumb when a sibling pushes the scroller down without resizing it", () => {
    wheel();
    scroll();
    vi.advanceTimersByTime(20);
    const thumb = document.querySelector<HTMLElement>('[data-overlay-scrollbar-part="y"]')!;
    expect(thumb.style.top).toBe("2px");
    const sibling = pushScrollerDown();
    try {
      scroll();
      vi.advanceTimersByTime(20);
      expect(thumb.style.top).toBe("102px");
    } finally {
      sibling.remove();
    }
  });

  it("detects the edge on the same pointer target after a sibling moves it", () => {
    const move = (clientX: number, clientY: number) => {
      scroller.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX, clientY }));
      vi.advanceTimersByTime(20);
    };
    move(100, 50);
    expect(scroller.classList.contains(SCROLLING_CLASS)).toBe(false);
    const sibling = pushScrollerDown();
    try {
      move(299, 150);
      expect(scroller.classList.contains(SCROLLING_CLASS)).toBe(true);
    } finally {
      sibling.remove();
    }
  });

  it("corrects a dialog thumb from where it really landed", () => {
    const dialog = document.createElement("dialog");
    dialog.open = true;
    document.body.appendChild(dialog);
    dialog.appendChild(scroller);
    scroller.getBoundingClientRect = () => new DOMRect(0, 100, 300, 100);
    // A containing block at y=80, with no CSS property that says so.
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return new DOMRect(parseFloat(this.style.left) || 0, 80 + (parseFloat(this.style.top) || 0), 10, 32);
    });
    try {
      wheel();
      scroll();
      vi.advanceTimersByTime(20);
      expect(dialog.querySelector<HTMLElement>('[data-overlay-scrollbar-part="y"]')!.style.top).toBe("22px");
    } finally {
      rect.mockRestore();
      dialog.remove();
    }
  });

  it("reuses the pointer target's ancestors but checks the new coordinates", () => {
    const child = scroller.appendChild(document.createElement("span"));
    const style = vi.spyOn(window, "getComputedStyle");
    const move = (clientX: number) => {
      child.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX, clientY: 50 }));
      vi.advanceTimersByTime(20);
    };
    try {
      move(100);
      style.mockClear();
      move(150);
      expect(style).not.toHaveBeenCalled();
      move(299);
      expect(scroller.classList.contains(SCROLLING_CLASS)).toBe(true);
    } finally {
      style.mockRestore();
    }
  });

  it("drags with the updated track after a resize", () => {
    wheel();
    scroll();
    vi.advanceTimersByTime(20);
    const thumb = document.querySelector<HTMLElement>('[data-overlay-scrollbar-part="y"]')!;
    const rect = scroller.getBoundingClientRect();
    scroller.getBoundingClientRect = () => ({ ...rect, height: 200, bottom: 200 });
    Object.defineProperty(scroller, "clientHeight", { value: 200 });
    window.dispatchEvent(new Event("resize"));
    vi.advanceTimersByTime(20);
    expect(parseFloat(thumb.style.height)).toBeCloseTo(39.2);
    const pointer = (type: string, clientY: number) =>
      thumb.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, button: 0, clientY }));
    pointer("pointerdown", 10);
    pointer("pointermove", 88.4);
    expect(scroller.scrollTop).toBeCloseTo(400);
    pointer("pointerup", 88.4);
    expect(thumb.dataset.dragging).toBeUndefined();
  });

  it("adds is-scrolling while the person scrolls and removes it after a second of rest", () => {
    wheel();
    scroll();
    expect(scroller.classList.contains(SCROLLING_CLASS)).toBe(true);
    vi.advanceTimersByTime(IDLE_MS - 50);
    scroll();
    vi.advanceTimersByTime(IDLE_MS - 50);
    expect(scroller.classList.contains(SCROLLING_CLASS)).toBe(true);
    vi.advanceTimersByTime(100);
    expect(scroller.classList.contains(SCROLLING_CLASS)).toBe(false);
  });

  it("ignores a programmatic scroll, such as the chat following a stream", () => {
    scroll();
    expect(scroller.classList.contains(SCROLLING_CLASS)).toBe(false);
    wheel();
    vi.advanceTimersByTime(GESTURE_WINDOW_MS + 1);
    scroll();
    expect(scroller.classList.contains(SCROLLING_CLASS)).toBe(false);
  });

  it("shows a thumb part that never takes focus and is hidden from assistive tech", () => {
    wheel();
    scroll();
    vi.advanceTimersByTime(20);
    const thumb = document.querySelector<HTMLElement>('[data-overlay-scrollbar-part="y"]');
    expect(thumb).not.toBeNull();
    expect(thumb!.getAttribute("aria-hidden")).toBe("true");
    expect(thumb!.tabIndex).toBe(-1);
    expect(thumb!.dataset.visible).toBe("true");
    vi.advanceTimersByTime(IDLE_MS + 10);
    expect(thumb!.dataset.visible).toBe("false");
  });

  it("leaves Hibou 98 and opted-out elements to their native bars", () => {
    document.documentElement.dataset.skin = "retro98";
    wheel();
    scroll();
    expect(scroller.classList.contains(SCROLLING_CLASS)).toBe(false);
    document.documentElement.dataset.skin = "pulsatrix";
    scroller.dataset.nativeScrollbar = "";
    wheel();
    scroll();
    expect(scroller.classList.contains(SCROLLING_CLASS)).toBe(false);
  });

  it("removes its listeners and parts on uninstall", () => {
    uninstall();
    uninstall = () => undefined;
    wheel();
    scroll();
    expect(scroller.classList.contains(SCROLLING_CLASS)).toBe(false);
    expect(document.querySelector("[data-overlay-scrollbar-part]")).toBeNull();
  });

  // 2026-11-04: the thread list's bar painted over the thread menu (z 2147483646).
  it("paints the thumb at its scroller's level, under a menu layered above it", () => {
    wheel();
    scroll();
    vi.advanceTimersByTime(20);
    const thumb = document.querySelector<HTMLElement>('[data-overlay-scrollbar-part="y"]')!;
    expect(Number(thumb.style.zIndex)).toBe(THUMB_BASE_LAYER);
    expect(Number(thumb.style.zIndex)).toBeLessThan(50);
  });

  it("translates a transcript thumb without measuring it when there is no overlay", () => {
    scroller.dataset.transcriptViewport = "";
    wheel();
    scroll();
    vi.advanceTimersByTime(20);
    const thumb = document.querySelector<HTMLElement>('[data-overlay-scrollbar-part="y"]')!;
    const before = thumb.style.translate;
    const measure = vi.spyOn(thumb, "getBoundingClientRect");

    scroller.scrollTop = 300;
    scroll();
    vi.advanceTimersByTime(20);
    expect(thumb.style.top).toBe("0px");
    expect(thumb.style.translate).not.toBe(before);
    expect(thumb.dataset.visible).toBe("true");
    expect(measure).not.toHaveBeenCalled();
  });

  it("writes the thumb in the pixels of a page zoomed by the text size (#11362)", () => {
    Object.defineProperty(document.body, "currentCSSZoom", { configurable: true, value: 1.25 });
    try {
      wheel();
      scroll();
      vi.advanceTimersByTime(20);
      const thumb = document.querySelector<HTMLElement>('[data-overlay-scrollbar-part="y"]')!;
      // In window pixels: 10 wide and 2 from the edge, both times 1.25.
      expect(parseFloat(thumb.style.left) * 1.25).toBeCloseTo(300 - 12 * 1.25);
      expect(parseFloat(thumb.style.top) * 1.25).toBeCloseTo(2 * 1.25);
      expect(parseFloat(thumb.style.height) * 1.25).toBeCloseTo(32 * 1.25);
    } finally {
      delete (document.body as { currentCSSZoom?: number }).currentCSSZoom;
    }
  });

  it("takes the new ink when the skin's tint changes while the bar shows (#11362)", async () => {
    const root = document.documentElement;
    const ink = vi.spyOn(window, "getComputedStyle");
    try {
      wheel();
      scroll();
      vi.advanceTimersByTime(20);
      const before = ink.mock.calls.length;
      root.dataset.skinTint = "slate";
      await vi.waitFor(() => {
        vi.advanceTimersByTime(20);
        expect(ink.mock.calls.length).toBeGreaterThan(before);
      });
    } finally {
      ink.mockRestore();
      delete root.dataset.skinTint;
    }
  });

  it("finds a scroller an ancestor's data attribute just made, under a still pointer (#11362)", async () => {
    const style = document.head.appendChild(document.createElement("style"));
    style.textContent = "[data-fold='open'] > .late { overflow-y: auto; }";
    const box = document.body.appendChild(document.createElement("div"));
    const late = box.appendChild(scroller);
    late.style.overflowY = "";
    late.className = "late";
    const move = () => {
      late.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 295, clientY: 50 }));
      vi.advanceTimersByTime(20);
    };
    try {
      move();
      expect(late.classList.contains(SCROLLING_CLASS)).toBe(false);
      box.dataset.fold = "open";
      await vi.waitFor(() => {
        move();
        expect(late.classList.contains(SCROLLING_CLASS)).toBe(true);
      });
    } finally {
      box.remove();
      style.remove();
    }
  });

  it("tells the pane its bar is taken, then let go of (#10866)", () => {
    const held: boolean[] = [];
    scroller.addEventListener("sagax:bar-held", (event) => held.push((event as CustomEvent<boolean>).detail));
    wheel();
    scroll();
    vi.advanceTimersByTime(20);
    const thumb = document.querySelector<HTMLElement>('[data-overlay-scrollbar-part="y"]')!;
    thumb.dispatchEvent(new PointerEvent("pointerdown", { button: 0, pointerId: 1, clientY: 5 }));
    expect(held).toEqual([true]);
    thumb.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1 }));
    expect(held).toEqual([true, false]);
  });

  it("hides the thumb while an open menu crosses its strip", () => {
    const menu = document.createElement("div");
    menu.setAttribute("role", "menu");
    menu.getBoundingClientRect = () => ({ top: 10, left: 280, right: 500, bottom: 300, width: 220, height: 290, x: 280, y: 10, toJSON: () => ({}) });
    document.body.appendChild(menu);
    try {
      wheel();
      scroll();
      vi.advanceTimersByTime(20);
      const thumb = document.querySelector<HTMLElement>('[data-overlay-scrollbar-part="y"]')!;
      thumb.getBoundingClientRect = () => ({ top: 2, left: 288, right: 298, bottom: 12, width: 10, height: 10, x: 288, y: 2, toJSON: () => ({}) });
      scroll();
      vi.advanceTimersByTime(20);
      expect(thumb.dataset.visible).toBe("false");
      menu.remove();
      scroll();
      vi.advanceTimersByTime(20);
      expect(thumb.dataset.visible).toBe("true");
    } finally {
      menu.remove();
    }
  });
});

describe("scrollerLayer", () => {
  it("takes the z-index of the scroller's outermost stacking context", () => {
    const modal = document.createElement("div");
    modal.style.position = "fixed";
    modal.style.zIndex = "50";
    const inner = document.createElement("div");
    inner.style.position = "relative";
    inner.style.zIndex = "3";
    const list = document.createElement("div");
    inner.appendChild(list);
    modal.appendChild(inner);
    document.body.appendChild(modal);
    try {
      expect(scrollerLayer(list, document.body, window)).toBe(50);
      modal.style.zIndex = "";
      modal.style.position = "";
      expect(scrollerLayer(list, document.body, window)).toBe(3);
      inner.style.zIndex = "";
      expect(scrollerLayer(list, document.body, window)).toBe(THUMB_BASE_LAYER);
    } finally {
      modal.remove();
    }
  });
});
