// @vitest-environment happy-dom
// #2791: a row keeps its observers when its key changes (the sidebar's
// density is part of the key), and a scroller that pans both ways (the Team
// map) gets sideways margins too.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

class FakeObserver {
  static made: FakeObserver[] = [];
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
  constructor(public callback: IntersectionObserverCallback, public options: IntersectionObserverInit) {
    FakeObserver.made.push(this);
  }
}

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  FakeObserver.made = [];
  vi.stubGlobal("IntersectionObserver", FakeObserver);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function load() {
  return (await import("./VirtualRow")).VirtualRow;
}

describe("virtualized rows keep their observers (#2791)", () => {
  it("a key change (density) neither unobserves nor observes the row again", async () => {
    const VirtualRow = await load();
    const list = (key: string) => createElement("div", { "data-virtual-root": "" },
      createElement(VirtualRow, { rowKey: key, estimate: 40, initiallyShown: true, children: "row" }));
    act(() => root.render(list("bot:comfortable:a")));
    const [near, far, visible] = FakeObserver.made;
    expect(near!.observe).toHaveBeenCalledTimes(1);
    expect(far!.observe).toHaveBeenCalledTimes(1);
    expect(visible!.observe).toHaveBeenCalledTimes(1);
    act(() => root.render(list("bot:compact:a")));
    expect(near!.observe).toHaveBeenCalledTimes(1);
    expect(near!.unobserve).not.toHaveBeenCalled();
    expect(far!.unobserve).not.toHaveBeenCalled();
    expect(visible!.unobserve).not.toHaveBeenCalled();
  });

  it("a list scroller reaches up and down only; a canvas marked both reaches sideways too", async () => {
    const VirtualRow = await load();
    act(() => root.render(createElement("div", null,
      createElement("div", { "data-virtual-root": "" }, createElement(VirtualRow, { rowKey: "list:a", estimate: 40, children: "a" })),
      createElement("div", { "data-virtual-root": "both" }, createElement(VirtualRow, { rowKey: "team-card:a", estimate: 126, children: "b" })),
    )));
    const margins = FakeObserver.made.map((observer) => observer.options.rootMargin);
    // The viewport observer must report crossing the actual edge even
    // inside the lookahead margin, along either axis.
    expect(margins).toEqual(["1200px 0px", "3000px 0px", "0px", "1200px", "3000px", "0px"]);
  });
});

// #3122: a row drawn without a box (display: contents, the transcript's drawn
// tail) never intersects, so "far" used to drop it, the held box came back,
// "near" mounted it again, and the row flipped every frame: the chat shook
// once the reader scrolled up from the bottom.
describe("a row without a box is never dropped as far (#3122)", () => {
  // IO supplies a width for a zero-height box, but neither dimension for contents.
  const entry = (target: Element, isIntersecting: boolean, width = 0) =>
    ({ target, isIntersecting, boundingClientRect: { width, height: 0 } }) as unknown as IntersectionObserverEntry;

  async function mountRow(className: string) {
    const VirtualRow = await load();
    act(() => root.render(createElement("div", { "data-virtual-root": "" },
      createElement(VirtualRow, { rowKey: `message:${className}`, estimate: 160, className, children: createElement("p", null, "reply") }))));
    const [near, far, visible] = FakeObserver.made;
    const row = container.querySelector("[data-virtual-row]")!;
    return { near: near!, far: far!, visible: visible!, row };
  }

  it("a held contents row mounts when visible and stays mounted when the observer loses it", async () => {
    const { near, far, visible, row } = await mountRow("contents");
    expect(row.getAttribute("data-virtual-row")).toBe("held");
    // Near now waits for idle, so use the actual viewport to mount before
    // exercising the far observer's handling of a live row.
    act(() => visible.callback([entry(row, true)], visible as unknown as IntersectionObserver));
    expect(row.getAttribute("data-virtual-row")).toBe("live");
    // Live, the row has no box: the observers now report it outside.
    act(() => {
      near.callback([entry(row, false)], near as unknown as IntersectionObserver);
      visible.callback([entry(row, false)], visible as unknown as IntersectionObserver);
      far.callback([entry(row, false)], far as unknown as IntersectionObserver);
    });
    expect(row.getAttribute("data-virtual-row")).toBe("live");
  });

  it("promotes a placeholder that enters the viewport while its lookahead mount waits", async () => {
    const request = vi.fn(() => 42);
    const cancel = vi.fn();
    vi.stubGlobal("requestIdleCallback", request);
    vi.stubGlobal("cancelIdleCallback", cancel);
    const { near, visible, row } = await mountRow("transcript-row");
    act(() => near.callback([entry(row, true)], near as unknown as IntersectionObserver));
    expect(request).toHaveBeenCalledOnce();
    expect(row.getAttribute("data-virtual-row")).toBe("held");
    // Crossing this edge does not deliver a second lookahead entry.
    act(() => visible.callback([entry(row, true)], visible as unknown as IntersectionObserver));
    expect(cancel).toHaveBeenCalledWith(42);
    expect(row.getAttribute("data-virtual-row")).toBe("live");
  });

  it("batches a scroller's lookahead rows and keeps the other row queued on promotion", async () => {
    let idle: IdleRequestCallback | undefined;
    const request = vi.fn((callback: IdleRequestCallback) => { idle = callback; return 42; });
    const cancel = vi.fn();
    vi.stubGlobal("requestIdleCallback", request);
    vi.stubGlobal("cancelIdleCallback", cancel);
    const VirtualRow = await load();
    act(() => root.render(createElement("div", { "data-virtual-root": "" },
      ...["first", "second"].map((name) =>
        createElement(VirtualRow, { key: name, rowKey: name, estimate: 160, children: name })),
    )));
    const [first, second] = container.querySelectorAll("[data-virtual-row]");
    const [near, , visible] = FakeObserver.made;
    act(() => near!.callback([entry(first!, true), entry(second!, true)], near as unknown as IntersectionObserver));
    expect(request).toHaveBeenCalledOnce();
    act(() => visible!.callback([entry(first!, true)], visible as unknown as IntersectionObserver));
    expect(first!.getAttribute("data-virtual-row")).toBe("live");
    expect(second!.getAttribute("data-virtual-row")).toBe("held");
    expect(cancel).not.toHaveBeenCalled();
    act(() => idle?.({ didTimeout: false, timeRemaining: () => 10 }));
    expect(second!.getAttribute("data-virtual-row")).toBe("live");
  });

  it("a row with a box still drops its content once far", async () => {
    const { visible, far, row } = await mountRow("transcript-row");
    // Near now waits for idle, so use the actual viewport to mount before
    // exercising the far observer's handling of a live row.
    act(() => visible.callback([entry(row, true)], visible as unknown as IntersectionObserver));
    expect(row.getAttribute("data-virtual-row")).toBe("live");
    act(() => far.callback([entry(row, false, 400)], far as unknown as IntersectionObserver));
    expect(row.getAttribute("data-virtual-row")).toBe("held");
  });
});
