// @vitest-environment happy-dom
// #7337: the old assertions accepted an immediate loss of the held height.
// Check the selection commit separately from the frame that restores natural sizing.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** One of the scroller's reports: which of the rows it watches are on screen,
 * and the height of each of them. */
interface Report {
  onScreen: readonly boolean[];
  heights: readonly number[];
}

/** An observer the test can tell where its rows are. */
interface Watcher {
  callback: IntersectionObserverCallback;
  targets: Set<Element>;
}

/** A ResizeObserver that measures nothing: every height here comes from a report. */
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
/** Every IntersectionObserver the rows have made, and what each watches. */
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

/** The list as the sidebar draws it: every row virtualized, the picked one eager. */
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

/** The scroller's reports: one entry per row it watches, `onScreen` saying
 * which of them it shows. Both of a row's observers are told the same, as the
 * app's two are. */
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

describe("a row that is drawn keeps the box it held (#7337)", () => {
  it("keeps an unmeasured placeholder at its estimate until the next frame", async () => {
    const rows = await renderList("orion", false);
    expect(rows.map(drawn)).toEqual(["held", "held", "live", "held"]);
    expect(rows.map(heldHeight)).toEqual(["44px", "44px", null, "44px"]);
    await renderList("nimbus", false);
    expect(rows.map(drawn)).toEqual(["held", "live", "live", "held"]);
    expect(rows.map(heldHeight)).toEqual(["44px", "44px", null, "44px"]);
    act(() => vi.advanceTimersToNextFrame());
    expect(rows.map(heldHeight)).toEqual(["44px", null, null, "44px"]);
  });

  it("picking a held row draws it at the height it held, not at the estimate", async () => {
    const rows = await renderList("orion");
    const list = host.querySelector<HTMLElement>("[data-virtual-root]")!;
    list.scrollTop = 110;
    const checkSelection = () => {
      expect(list.scrollTop).toBe(110);
      expect(list.querySelector('[aria-pressed="true"]')?.textContent).toBe("nimbus");
    };

    // Reuse the same mounted row. A mount-only flag misses both transitions,
    // and reusing the first measurement would miss the change to 72px.
    for (const height of [96, 72]) {
      await renderList("orion");
      report({ onScreen: [false, false, true, true], heights: [44, height, 44, 44] });
      expect(rows.map(drawn)).toEqual(["held", "held", "live", "live"]);
      expect(rows.map(heldHeight)).toEqual(["44px", `${height}px`, null, null]);

      await renderList("nimbus");
      checkSelection();
      expect(rows.map(drawn)).toEqual(["held", "live", "live", "live"]);
      expect(rows.map(heldHeight)).toEqual(["44px", `${height}px`, null, null]);
      act(() => vi.advanceTimersToNextFrame());
      checkSelection();
      expect(rows.map(heldHeight)).toEqual(["44px", null, null, null]);
    }
  });

  it("keeps the box on observer promotion and cancels release if dropped again", async () => {
    const rows = await renderList("ada");
    expect(rows.map(drawn)).toEqual(["live", "live", "live", "live"]);
    expect(rows.map(heldHeight)).toEqual([null, null, null, null]);
    const away = { onScreen: [true, false, false, false], heights: [44, 44, 44, 44] };
    report(away);
    expect(rows.map(drawn)).toEqual(["live", "held", "held", "held"]);
    expect(rows.map(heldHeight)).toEqual([null, "44px", "44px", "44px"]);

    report({ ...away, onScreen: [true, true, false, false] });
    expect(rows.map(drawn)).toEqual(["live", "live", "held", "held"]);
    expect(rows.map(heldHeight)).toEqual([null, "44px", "44px", "44px"]);
    report(away);
    act(() => vi.advanceTimersToNextFrame());
    expect(rows.map(drawn)).toEqual(["live", "held", "held", "held"]);
    expect(rows.map(heldHeight)).toEqual([null, "44px", "44px", "44px"]);
  });
});
