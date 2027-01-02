// @vitest-environment happy-dom
// #7337: the sidebar keeps its place when a bot is picked. A row that is held
// by its remembered height and then drawn (the picked bot becomes eager) must
// keep the box it held through the commit that picks it, so no row above the
// reader changes size in that commit; the natural box returns the next frame.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** One scroller report: which watched rows are on screen and each of their
 * heights, in target order. */
interface Report {
  onScreen: readonly boolean[];
  heights: readonly number[];
}

interface Watcher {
  callback: IntersectionObserverCallback;
  targets: Set<Element>;
}

/** A ResizeObserver that measures nothing: every height here comes from a
 * report, so the remembered heights are the ones the scroller reported. */
class FakeResizeObserver {
  observe = () => {};
  unobserve = () => {};
  disconnect = () => {};
  constructor(_callback: ResizeObserverCallback) {}
}

const ROW_HEIGHT = 44;
const ids = ["ada", "nimbus", "orion", "pixel"];
const drawn = (element: HTMLElement) => element.getAttribute("data-virtual-row");
const heldHeight = (element: HTMLElement) => element.style.height || null;

let root: Root;
let host: HTMLDivElement;
let observers: Watcher[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
  observers = [];
  const made = class implements Watcher {
    callback: IntersectionObserverCallback;
    targets = new Set<Element>();
    observe = (element: Element) => { this.targets.add(element); };
    unobserve = (element: Element) => { this.targets.delete(element); };
    disconnect = () => { this.targets.clear(); };
    constructor(callback: IntersectionObserverCallback) { this.callback = callback; observers.push(this); }
  };
  vi.stubGlobal("IntersectionObserver", made);
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.resetModules();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The list as the sidebar draws it: every row virtualized, the picked one
 * eager, as the picked bot's row is (`selected` feeds `eager`). */
async function renderList(picked: string, initiallyShown = true) {
  const { VirtualRow } = await import("./VirtualRow");
  act(() => root.render(createElement("div", { "data-virtual-root": "", style: { height: 64, overflowY: "auto" } }, ids.map((id) => createElement(
    VirtualRow,
    {
      key: id,
      rowKey: `bot:comfortable:${id}`,
      estimate: ROW_HEIGHT,
      initiallyShown,
      eager: picked === id,
      heldAttributes: { "data-sidebar-bot-row": id },
      children: createElement("button", { type: "button", "aria-pressed": picked === id }, id),
    },
  )))));
  return [...host.querySelectorAll<HTMLElement>("[data-virtual-row]")];
}

/** Tell every observer of every row the same, as the app's three observers of
 * one row are told. */
function report(...reports: Report[]): void {
  act(() => {
    for (const entry of reports) {
      for (const observer of observers) {
        const batch = [...observer.targets].map((target, index) => {
          const height = entry.heights[index] ?? ROW_HEIGHT;
          return {
            target,
            isIntersecting: entry.onScreen[index] ?? false,
            boundingClientRect: { width: 240, height, top: 0, bottom: height, left: 0, right: 240, x: 0, y: 0, toJSON: () => ({}) },
          };
        }) as IntersectionObserverEntry[];
        observer.callback(batch, observer as unknown as IntersectionObserver);
      }
    }
  });
}

describe("a drawn row keeps the box it held (#7337)", () => {
  it("keeps a placeholder through the commit that draws it, then releases it", async () => {
    const rows = await renderList("orion", false);
    expect(rows.map(drawn)).toEqual(["held", "held", "live", "held"]);
    expect(rows.map(heldHeight)).toEqual(["44px", "44px", null, "44px"]);
    // nimbus was held at its estimate; the commit that picks it keeps that
    // estimate on the row, and only that row.
    await renderList("nimbus", false);
    expect(rows.map(drawn)).toEqual(["held", "live", "live", "held"]);
    expect(rows.map(heldHeight)).toEqual(["44px", "44px", null, "44px"]);
    // The natural box is back the next frame, and only there.
    act(() => vi.advanceTimersToNextFrame());
    expect(rows.map(heldHeight)).toEqual(["44px", null, null, "44px"]);
  });

  it("picking a row its height was measured for keeps that height, not the estimate", async () => {
    const rows = await renderList("orion");
    const list = host.querySelector<HTMLElement>("[data-virtual-root]")!;
    list.scrollTop = 110;
    const place = () => {
      expect(list.scrollTop).toBe(110);
      expect(list.querySelector('[aria-pressed="true"]')?.textContent).toBe("nimbus");
    };

    // The row is measured 72 px, then held at 72 px off screen, then picked
    // again: the pick commit must still hold 72 px (not the 44 px estimate)
    // and the scroll must not move.
    report({ onScreen: [false, false, true, true], heights: [44, 72, 44, 44] });
    expect(rows.map(drawn)).toEqual(["held", "held", "live", "live"]);
    expect(rows.map(heldHeight)).toEqual(["44px", "72px", null, null]);

    await renderList("nimbus");
    place();
    expect(rows.map(drawn)).toEqual(["held", "live", "live", "live"]);
    expect(rows.map(heldHeight)).toEqual(["44px", "72px", null, null]);
    act(() => vi.advanceTimersToNextFrame());
    place();
    expect(rows.map(heldHeight)).toEqual(["44px", null, null, null]);
  });

  it("keeps the box on observer promotion and cancels the release when dropped again", async () => {
    const rows = await renderList("ada");
    expect(rows.map(drawn)).toEqual(["live", "live", "live", "live"]);
    const away = { onScreen: [true, false, false, false], heights: [44, 44, 44, 44] };
    report(away);
    expect(rows.map(drawn)).toEqual(["live", "held", "held", "held"]);
    expect(rows.map(heldHeight)).toEqual([null, "44px", "44px", "44px"]);

    // Back on screen: drawn, but the held box stays through that commit.
    report({ ...away, onScreen: [true, true, false, false] });
    expect(rows.map(drawn)).toEqual(["live", "live", "held", "held"]);
    expect(rows.map(heldHeight)).toEqual([null, "44px", "44px", "44px"]);
    // Dropped again before the frame: the release is cancelled, the box stays.
    report(away);
    act(() => vi.advanceTimersToNextFrame());
    expect(rows.map(drawn)).toEqual(["live", "held", "held", "held"]);
    expect(rows.map(heldHeight)).toEqual([null, "44px", "44px", "44px"]);
  });

  it("does not keep a placeholder that was never painted (#8325)", async () => {
    // The page's frame clock: the same value until the page is drawn again.
    const timeline = { currentTime: 1000 };
    Object.defineProperty(document, "timeline", { configurable: true, value: timeline });
    try {
      const rows = await renderList("orion", false);
      expect(rows.map(heldHeight)).toEqual(["44px", "44px", null, "44px"]);
      // Drawn in the same frame its placeholder was committed in (a list that
      // widens its tail before the first paint): nobody saw that box, so the
      // row takes its own at once.
      await renderList("nimbus", false);
      expect(rows.map(drawn)).toEqual(["held", "live", "live", "held"]);
      expect(rows.map(heldHeight)).toEqual(["44px", null, null, "44px"]);
      // A frame later the other placeholders were on screen: one drawn now
      // keeps its box through that commit, as before.
      timeline.currentTime = 1016;
      await renderList("ada", false);
      expect(rows.map(drawn)).toEqual(["live", "live", "live", "held"]);
      expect(rows.map(heldHeight)).toEqual(["44px", null, null, "44px"]);
      act(() => vi.advanceTimersToNextFrame());
      expect(rows.map(heldHeight)).toEqual([null, null, null, "44px"]);
    } finally {
      delete (document as { timeline?: unknown }).timeline;
    }
  });
});

it("draws the rows a jump is about to show, and keeps them until it lands (#11475)", async () => {
  const rows = await renderList("", false);
  const { drawRowsAhead, letRowsRest } = await import("./VirtualRow");
  rows.forEach((row, index) => {
    row.getBoundingClientRect = () => ({ width: 240, height: ROW_HEIGHT, top: index * ROW_HEIGHT, bottom: (index + 1) * ROW_HEIGHT }) as DOMRect;
  });
  const scroller = host.querySelector("[data-virtual-root]")!;
  const marked = new Set<HTMLElement>();
  const ahead = () => {
    let done = false;
    act(() => { done = drawRowsAhead(scroller, ROW_HEIGHT + 1, 2 * ROW_HEIGHT + 1, marked); });
    return done;
  };
  expect(ahead()).toBe(false);
  expect(rows.map(drawn)).toEqual(["held", "live", "live", "held"]);
  // still at the placeholder's height until the next frame
  expect(ahead()).toBe(false);
  act(() => vi.advanceTimersToNextFrame());
  expect(ahead()).toBe(true);
  expect(rows.map((row) => row.style.contentVisibility)).toEqual(["", "visible", "visible", ""]);
  // far from the pane until the jump is made: they stay drawn
  const far = { onScreen: [false, false, false, false], heights: [] };
  report(far);
  expect(rows.map(drawn)).toEqual(["held", "live", "live", "held"]);
  letRowsRest(marked);
  report(far);
  expect(rows.map(drawn)).toEqual(["held", "held", "held", "held"]);
  expect(rows.map((row) => row.style.contentVisibility)).toEqual(["", "", "", ""]);
});
