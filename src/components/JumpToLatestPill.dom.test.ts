// @vitest-environment happy-dom
import { act, createElement, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import { jumpLatest } from "@/lib/jump-appearance";
import { positions, savePositions } from "@/lib/compact-positions";
import { INTERFACE_LAYOUT_IDS, interfaceLayoutChoice } from "@/lib/interface-layout";
import { JumpToLatestPill } from "./JumpToLatestPill";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, right: left + width, bottom: top + height, width, height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;

describe("JumpToLatestPill", () => {
  let pane: HTMLDivElement;
  let scroller: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    setLocale("en");
    pane = document.createElement("div");
    scroller = document.createElement("div");
    pane.append(scroller);
    document.body.append(pane);
    pane.getBoundingClientRect = () => rect(0, 0, 800, 600);
    scroller.getBoundingClientRect = () => rect(0, 0, 800, 600);
    root = createRoot(pane.appendChild(document.createElement("div")));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    pane.remove();
  });

  const mount = async (chip: DOMRect | null, room = false) => {
    scroller.replaceChildren();
    if (chip) {
      const node = document.createElement("button");
      node.setAttribute("data-jump-pill-avoid", "");
      node.getBoundingClientRect = () => chip;
      scroller.append(node);
    }
    const onClick = vi.fn();
    const scrollRef = createRef<HTMLElement>() as { current: HTMLElement | null };
    scrollRef.current = scroller;
    // happy-dom has no layout: the pill's box and offset parent are given.
    const proto = HTMLButtonElement.prototype as unknown as { getBoundingClientRect: () => DOMRect };
    const original = proto.getBoundingClientRect;
    proto.getBoundingClientRect = function (this: HTMLElement) {
      return this.hasAttribute("data-jump-pill") ? rect(340, 500, 120, 30) : original.call(this);
    };
    const parent = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetParent");
    Object.defineProperty(HTMLElement.prototype, "offsetParent", { configurable: true, get() { return pane; } });
    await act(async () => root.render(createElement(JumpToLatestPill, { onClick, bottom: 70, scrollRef, room })));
    proto.getBoundingClientRect = original;
    if (parent) Object.defineProperty(HTMLElement.prototype, "offsetParent", parent);
    else delete (HTMLElement.prototype as { offsetParent?: unknown }).offsetParent;
    const pill = document.querySelector<HTMLButtonElement>("[data-jump-pill]")!;
    return { pill, onClick };
  };

  it("keeps the inert pill mounted for the short reduced-motion fade", async () => {
    vi.useFakeTimers();
    document.documentElement.dataset.reducedMotion = "true";
    try {
      const { pill, onClick } = await mount(null);
      await act(async () => root.render(createElement(JumpToLatestPill, {
        onClick, bottom: 70, scrollRef: { current: scroller }, shown: false,
      })));
      expect(pill.hasAttribute("inert")).toBe(true);
      await act(async () => { vi.advanceTimersByTime(100); });
      expect(pill.isConnected).toBe(true);
      await act(async () => { vi.advanceTimersByTime(30); });
      expect(pill.isConnected).toBe(false);
    } finally {
      delete document.documentElement.dataset.reducedMotion;
      vi.useRealTimers();
    }
  });

  it("reverses the same transition on recall without restarting a keyframe animation", async () => {
    const { pill, onClick } = await mount(null);
    const scrollRef = { current: scroller };
    for (const shown of [false, true]) {
      await act(async () => root.render(createElement(JumpToLatestPill, { onClick, bottom: 70, scrollRef, shown })));
      expect(document.querySelector("[data-jump-pill]")).toBe(pill);
      expect(pill.classList.contains("jump-pill-motion")).toBe(true);
      expect(pill.hasAttribute("inert")).toBe(!shown);
    }
  });

  it("rises in, then sinks out inert before it goes (#11695)", async () => {
    vi.useFakeTimers();
    try {
      const { pill, onClick } = await mount(null);
      expect(pill.hasAttribute("inert")).toBe(false);
      const scrollRef = { current: scroller };
      await act(async () => root.render(createElement(JumpToLatestPill, { onClick, bottom: 70, scrollRef, shown: false })));
      expect(pill.isConnected).toBe(true);
      expect(pill.className).toContain("pointer-events-none");
      expect(pill.hasAttribute("inert")).toBe(true);
      expect(pill.getAttribute("aria-hidden")).toBe("true");
      await act(async () => { vi.advanceTimersByTime(200); });
      expect(document.querySelector("[data-jump-pill]")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([["claude", 199], ["grok", 119], ["sagax", 119], ["dots", 119]] as const)("leaves in the %s layout only once its fade is over (#11804)", async (layout, ms) => {
    vi.useFakeTimers();
    interfaceLayoutChoice.set(layout);
    try {
      const { pill, onClick } = await mount(null);
      await act(async () => root.render(createElement(JumpToLatestPill, { onClick, bottom: 70, scrollRef: { current: scroller }, shown: false })));
      await act(async () => { vi.advanceTimersByTime(ms); });
      expect(pill.isConnected).toBe(true);
      await act(async () => { vi.advanceTimersByTime(1); });
      expect(pill.isConnected).toBe(false);
    } finally {
      interfaceLayoutChoice.set("sagax");
      vi.useRealTimers();
    }
  });

  describe.each(["grok", "claude"] as const)("in the %s layout", (layout) => {
    beforeEach(() => interfaceLayoutChoice.set(layout));
    afterEach(() => {
      interfaceLayoutChoice.set("sagax");
      localStorage.clear();
    });

    it("is a neutral round button with no label, still named", async () => {
      const { pill, onClick } = await mount(null);
      expect(pill.textContent).toBe("");
      expect(pill.getAttribute("aria-label")).toBe("Jump to latest messages");
      expect(pill.title).toBe("Jump to latest");
      expect(pill.className).toContain("size-8");
      expect(pill.className).toContain("bg-raised");
      expect(pill.className).not.toContain("jump-pill-bot");
      await act(async () => pill.click());
      expect(onClick).toHaveBeenCalled();
    });

    it("stays neutral in a room", async () => {
      const { pill } = await mount(null, true);
      expect(pill.className).toContain("bg-raised");
    });

  });

  it.each(INTERFACE_LAYOUT_IDS)("sits where Customize put it in the %s layout, leaves and comes back (#11815)", async (layout) => {
    interfaceLayoutChoice.set(layout);
    try {
      positions.jumpLatest.set("end");
      expect((await mount(null)).pill.className).toContain("right-4");
      await act(async () => positions.jumpLatest.set("start"));
      expect(document.querySelector("[data-jump-pill]")?.className).toContain("left-4");
      await act(async () => jumpLatest.set("off"));
      expect(document.querySelector("[data-jump-pill]")).toBeNull();
      await act(async () => savePositions({ jumpLatest: "center" }));
      expect(document.querySelector("[data-jump-pill]")?.className).toContain("left-1/2");
    } finally {
      await act(async () => savePositions({ jumpLatest: "center" }));
      interfaceLayoutChoice.set("sagax");
    }
  });

  it("does not read the offset parent on a clear transcript scroll", async () => {
    const { pill } = await mount(null);
    const read = vi.fn(() => pane);
    Object.defineProperty(pill, "offsetParent", { configurable: true, get: read });
    await act(async () => {
      scroller.dispatchEvent(new Event("scroll"));
      await new Promise(resolve => requestAnimationFrame(resolve));
    });
    expect(read).not.toHaveBeenCalled();
  });

  it("keeps measuring moving obstacles without scanning the transcript on each scroll", async () => {
    const scan = vi.spyOn(scroller, "querySelectorAll");
    const { pill } = await mount(null);
    Object.defineProperty(pill, "offsetParent", { configurable: true, value: pane });
    pill.getBoundingClientRect = () => rect(340, 500, 120, 30);
    const scroll = async () => {
      await act(async () => {
        scroller.dispatchEvent(new Event("scroll"));
        await new Promise((resolve) => requestAnimationFrame(resolve));
      });
    };
    const initial = scan.mock.calls.length;
    await scroll();
    await scroll();
    expect(scan).toHaveBeenCalledTimes(initial);

    const card = document.createElement("div");
    const button = card.appendChild(document.createElement("button"));
    button.getBoundingClientRect = () => rect(60, 505, 680, 24);
    scroller.append(card);
    await scroll();
    expect(pill.dataset.jumpPill).toBe("center");
    card.dataset.askCard = "pending";
    await scroll();
    expect(pill.dataset.jumpPill).toBe("hidden");
    const pending = scan.mock.calls.length;
    button.getBoundingClientRect = () => rect(60, 100, 680, 24);
    await scroll();
    expect(pill.dataset.jumpPill).toBe("center");
    expect(scan).toHaveBeenCalledTimes(pending);
    button.getBoundingClientRect = () => rect(60, 505, 680, 24);
    card.remove();
    await scroll();
    expect(pill.dataset.jumpPill).toBe("center");
  });

  it("stays centered and jumps when nothing is under it", async () => {
    const { pill, onClick } = await mount(null);
    expect(pill.dataset.jumpPill).toBe("center");
    expect(pill.classList.contains("jump-pill-bot")).toBe(true);
    expect(pill.className).toContain("-translate-x-1/2");
    expect(pill.getAttribute("aria-label")).toBe("Jump to latest messages");
    pill.click();
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("uses the composer fill and ink in a room", async () => {
    const { pill } = await mount(null, true);
    expect(pill.classList.contains("bg-ink")).toBe(true);
    expect(pill.classList.contains("text-app")).toBe(true);
  });

  it("steps beside the stacked conversations chip instead of covering it", async () => {
    const { pill } = await mount(rect(300, 505, 200, 24));
    expect(pill.dataset.jumpPill).toBe("beside");
    expect(pill.style.left).toBe("508px");
    expect(pill.className).not.toContain("-translate-x-1/2");
  });

  it("hides while it cannot clear the chip", async () => {
    const { pill } = await mount(rect(60, 505, 680, 24));
    expect(pill.dataset.jumpPill).toBe("hidden");
    expect(pill.className).toContain("invisible");
    expect(pill.getAttribute("aria-hidden")).toBe("true");
  });
});

// #10155: the pill is under the composer dock, so it must rest above what the
// dock paints over its place: a floating approval (lifted above its own
// measured height) and the backdrop band over a pinned card.
describe("JumpToLatestPill over the composer dock", () => {
  it.each([
    ["a floating approval", "data-approval-fallback", "", "150px"],
    ["a pinned card's backdrop", "data-composer-waiting-overlay", "data-pinned-waiting", "134px"],
  ])("rests above %s", async (_name, attribute, child, expected) => {
    setLocale("en");
    const pane = document.createElement("div");
    const scroller = document.createElement("div");
    const dock = document.createElement("div");
    dock.setAttribute(attribute, "");
    if (child) dock.appendChild(document.createElement("div")).setAttribute(child, "");
    dock.getBoundingClientRect = () => rect(0, 466, 800, 134);
    pane.getBoundingClientRect = () => rect(0, 0, 800, 600);
    pane.append(scroller, dock);
    document.body.append(pane);
    const root = createRoot(pane.appendChild(document.createElement("div")));
    const parent = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetParent");
    Object.defineProperty(HTMLElement.prototype, "offsetParent", { configurable: true, get() { return pane; } });
    try {
      await act(async () => root.render(createElement(JumpToLatestPill, { onClick: () => {}, bottom: 70, scrollRef: { current: scroller } })));
      expect(pane.querySelector<HTMLElement>("[data-jump-pill]")!.style.bottom).toBe(expected);
    } finally {
      await act(async () => root.unmount());
      pane.remove();
      if (parent) Object.defineProperty(HTMLElement.prototype, "offsetParent", parent);
      else delete (HTMLElement.prototype as { offsetParent?: unknown }).offsetParent;
    }
  });
});

// A short pane: the floating card is lifted so high that nothing is left
// between it and the conversation header. A pill pushed there cannot be seen
// or clicked, so it hides and leaves the tab order.
describe("JumpToLatestPill with no room above the floating card", () => {
  it.each([
    ["under the header", 80, true],
    ["above the pane", -100, false],
  ])("hides instead of going %s", async (_name, cardTop, withHeader) => {
    setLocale("en");
    const pane = document.createElement("div");
    const scroller = document.createElement("div");
    const header = document.createElement("div");
    header.setAttribute("data-chat-header-bar", "");
    header.getBoundingClientRect = () => rect(0, 0, 800, 56);
    const card = document.createElement("div");
    card.setAttribute("data-approval-fallback", "");
    card.getBoundingClientRect = () => rect(0, cardTop, 800, 600 - cardTop);
    pane.getBoundingClientRect = () => rect(0, 0, 800, 600);
    pane.append(...(withHeader ? [header] : []), scroller, card);
    document.body.append(pane);
    const root = createRoot(pane.appendChild(document.createElement("div")));
    const parent = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetParent");
    const height = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
    Object.defineProperty(HTMLElement.prototype, "offsetParent", { configurable: true, get() { return pane; } });
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get() { return 30; } });
    try {
      await act(async () => root.render(createElement(JumpToLatestPill, { onClick: () => {}, bottom: 70, scrollRef: { current: scroller } })));
      const pill = pane.querySelector<HTMLButtonElement>("[data-jump-pill]")!;
      expect(pill.dataset.jumpPill).toBe("hidden");
      expect(pill.tabIndex).toBe(-1);
      expect(pill.getAttribute("aria-hidden")).toBe("true");
    } finally {
      await act(async () => root.unmount());
      pane.remove();
      for (const [name, was] of [["offsetParent", parent], ["offsetHeight", height]] as const) {
        if (was) Object.defineProperty(HTMLElement.prototype, name, was);
        else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name];
      }
    }
  });
});
