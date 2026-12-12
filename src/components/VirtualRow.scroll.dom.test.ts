// @vitest-environment happy-dom
// #7337: the left bar goes back to the top every time a bot is picked. A row
// the scroller holds (its content away, its place kept by the height it was
// drawn at) that the person picks is drawn at once: its box changes in the
// commit that picks it, the browser reads that as a row above the reader
// moving, and lifts the list to its top. A row that goes from held to drawn
// keeps the box it held until the frame after that commit.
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
  vi.unstubAllGlobals();
});

/** The list as the sidebar draws it: every row virtualized, the picked one eager. */
async function renderList(picked: string) {
  const { VirtualRow } = await import("./VirtualRow");
  act(() => root.render(createElement("div", { "data-virtual-root": "" }, ids.map((id) => createElement(
    VirtualRow,
    {
      key: id,
      rowKey: `bot:comfortable:${id}`,
      estimate: ROW_HEIGHT,
      initiallyShown: false,
      eager: picked === id,
      heldAttributes: { "data-sidebar-bot-row": id },
      children: createElement("button", { type: "button" }, id),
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
  it("picking a held row draws it at the height it held, not at the estimate", async () => {
    // The person's list: every row virtualized, one of them drawn.
    let rows = await renderList("orion");
    expect(rows.map(drawn)).toEqual(["held", "held", "live", "held"]);
    expect(rows.map(heldHeight)).toEqual(["44px", "44px", null, "44px"]);

    // The scroller says where the rows are and how tall each one is: the first
    // is on screen, the second is 96px tall (a row drawn taller than the
    // estimate) and off it.
    report({ onScreen: [true, true, true, true], heights: [44, 96, 44, 44] });
    report({ onScreen: [true, false, false, false], heights: [44, 96, 44, 44] });
    rows = await renderList("orion");
    expect(rows.map(drawn)).toEqual(["live", "held", "live", "held"]);
    expect(rows.map(heldHeight)).toEqual([null, "96px", null, "44px"]);

    // The person picks the second row, the one the list holds at 96px. The
    // commit that picks it draws it at the height it held, so its box does not
    // change and the rows above the reader stay where they are: the list keeps
    // its place.
    rows = await renderList("nimbus");
    expect(rows.map(drawn)).toEqual(["live", "live", "live", "held"]);
    expect(rows.map(heldHeight)).toEqual([null, null, null, "44px"]);
  });

  it("a row the list holds keeps its box, and a drawn row never takes one", async () => {
    // Every row on screen: every row is drawn and holds no box.
    let rows = await renderList("ada");
    report({ onScreen: [true, true, true, true], heights: [44, 44, 44, 44] });
    expect(rows.map(drawn)).toEqual(["live", "live", "live", "live"]);
    expect(rows.map(heldHeight)).toEqual([null, null, null, null]);

    // The list scrolls on: every row past the scroller drops its content and
    // keeps the height it was drawn at, so the list keeps its length.
    report({ onScreen: [true, false, false, false], heights: [44, 44, 44, 44] });
    rows = await renderList("ada");
    expect(rows.map(drawn)).toEqual(["live", "held", "held", "held"]);
    expect(rows.map(heldHeight)).toEqual([null, "44px", "44px", "44px"]);
  });
});