// @vitest-environment happy-dom
// #8325: the tail a list draws in its first frame is measured against its
// pane and widened before that frame is painted, so a switch never opens on
// a pane of placeholders that fills and shifts row by row. The DOM here has
// no layout: each row's box is the height it holds (a placeholder) or the
// height its content asks for, stacked from the top of the scroller.
import { act, createElement, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ESTIMATE = 160;
let root: Root;
let host: HTMLDivElement;
let paneHeight = 600;
let renders: number[] = [];

const rowsOf = (scroller: Element) => [...scroller.querySelectorAll<HTMLElement>("[data-virtual-row]")];
const boxOf = (row: HTMLElement) => row.style.height ? Number.parseFloat(row.style.height) : Number(row.querySelector("[data-height]")?.getAttribute("data-height") ?? 0);

beforeEach(() => {
  paneHeight = 600;
  renders = [];
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  // one frame for the whole test: nothing is painted between its commits
  Object.defineProperty(document, "timeline", { configurable: true, value: { currentTime: 1000 } });
  const prototype = HTMLElement.prototype;
  vi.spyOn(prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute("data-virtual-root") ? paneHeight : 0;
  });
  vi.spyOn(prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) {
    return rowsOf(this).reduce((total, row) => total + boxOf(row), 0);
  });
  vi.spyOn(prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const scroller = this.closest("[data-virtual-root]");
    let top = 0;
    if (scroller && scroller !== this) {
      for (const row of rowsOf(scroller)) {
        if (row === this) break;
        top += boxOf(row);
      }
    }
    const height = this === scroller ? paneHeight : boxOf(this);
    return { top, bottom: top + height, height, left: 0, right: 0, width: 0, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete (document as { timeline?: unknown }).timeline;
  vi.restoreAllMocks();
  vi.resetModules();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A list as the transcript draws it: `heights[i]` is what row i draws, 0 for
 * an item that draws nothing (a hidden step has no row at all); the last
 * `estimated` items are the tail counted from estimates. */
async function renderList(listKey: string, heights: readonly number[], estimated: number, measured = true) {
  const { VirtualRow, useFilledEagerTail } = await import("./VirtualRow");
  function List() {
    const pane = useRef<HTMLDivElement>(null);
    const from = useFilledEagerTail(listKey, heights.length, Math.max(0, heights.length - estimated), measured ? pane : undefined);
    renders.push(from);
    return createElement("div", { ref: pane, "data-virtual-root": "" }, heights.map((height, index) => height
      ? createElement(VirtualRow, { key: `${listKey}:${index}`, rowKey: `tail:${listKey}:${index}`, estimate: ESTIMATE, eager: index >= from, children: createElement("div", { "data-height": height }) })
      : null));
  }
  renders = [];
  act(() => root.render(createElement(List, { key: listKey })));
  const rows = rowsOf(host);
  const live = rows.filter((row) => row.getAttribute("data-virtual-row") === "live");
  return {
    live: live.length,
    /** The pixels of rows drawn at the end of the list. */
    drawn: live.reduce((total, row) => total + boxOf(row), 0),
    /** Live rows still boxed at a placeholder's height. */
    boxed: live.filter((row) => row.style.height).length,
    held: rows.length - live.length,
  };
}

describe("the tail drawn in a list's first frame fills its pane (#8325)", () => {
  it("widens a tail of short rows and of items that draw nothing until the pane and a half is drawn", async () => {
    // 120 items, two in three drawing nothing, the others 40 px: the 8 items
    // counted from the estimate draw 3 rows, 120 px of a 600 px pane
    const heights = Array.from({ length: 120 }, (_, index) => (index % 3 === 0 ? 40 : 0));
    const list = await renderList("short", heights, 8);
    expect(list.drawn).toBeGreaterThanOrEqual(600 * 1.5);
    // each row in its own box in that same commit: none keeps the placeholder it never showed
    expect(list.boxed).toBe(0);
    // widened from what was measured, in a few passes, and then left alone
    expect(renders[0]).toBe(112);
    expect(renders.length).toBeLessThanOrEqual(5);
    expect(list.held).toBeGreaterThan(0);
  });

  it("stops as soon as the pane and a half is drawn, the rows above still held", async () => {
    const heights = Array.from({ length: 80 }, () => 50);
    const list = await renderList("even", heights, 8);
    expect(list.drawn).toBeGreaterThanOrEqual(900);
    expect(list.drawn).toBeLessThan(900 * 2);
    expect(list.held).toBeGreaterThan(40);
  });

  it("keeps the estimated tail when it already fills the pane", async () => {
    const heights = Array.from({ length: 40 }, () => 200);
    const list = await renderList("tall", heights, 8);
    expect(list.live).toBe(8);
    expect(renders).toEqual([32]);
  });

  it("keeps the estimate for a pane without a box, and for a list given no pane", async () => {
    const heights = Array.from({ length: 40 }, () => 40);
    paneHeight = 0;
    expect((await renderList("hidden", heights, 8)).live).toBe(8);
    paneHeight = 600;
    expect((await renderList("no-pane", heights, 8, false)).live).toBe(8);
  });

  it("measures again when another list opens in the same pane", async () => {
    const heights = Array.from({ length: 60 }, () => 40);
    expect((await renderList("one", heights, 8)).drawn).toBeGreaterThanOrEqual(900);
    const next = await renderList("two", heights, 8);
    expect(renders[0]).toBe(52);
    expect(next.drawn).toBeGreaterThanOrEqual(900);
  });
});

it("draws a row that leaves the tail until its real size is known, so the thread never gets shorter (#10866)", async () => {
  const { VirtualRow } = await import("./VirtualRow");
  const draw = (className: string) => act(async () => root.render(createElement(VirtualRow, { rowKey: "left", eager: true, estimate: 96, className, children: "A reply" })));
  const drawn = () => host.querySelector<HTMLElement>("[data-virtual-row]")!.style.contentVisibility;
  await draw("contents");
  expect(drawn()).toBeFalsy();
  await draw("transcript-row");
  expect(drawn()).toBe("visible");
  act(() => { vi.advanceTimersByTime(50); });
  expect(drawn()).toBeFalsy();
});
