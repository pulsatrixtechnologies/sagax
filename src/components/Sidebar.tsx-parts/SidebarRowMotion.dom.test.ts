// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listTravels, ROW_MOTION_ATTR, SidebarRowMotion } from "./SidebarRowMotion";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROW = 40;

describe("listTravels", () => {
  it("is the same list with a few rows different", () => {
    expect(listTravels(["a", "b"], ["b", "a"])).toBe(true);
    expect(listTravels(["a", "b"], ["a", "b", "c"])).toBe(true);
  });
  it("is not a first load, another list, nor a bulk arrival", () => {
    expect(listTravels([], ["a"])).toBe(false);
    expect(listTravels(["a"], ["b"])).toBe(false);
    expect(listTravels(["a"], ["a", ..."bcdefghijk"])).toBe(false);
  });
});

describe("SidebarRowMotion (#11695)", () => {
  let host: HTMLDivElement;
  let root: Root;
  let played: { row: string | null; frames: Keyframe[]; animation: { cancel: () => void; onfinish: (() => void) | null; oncancel: (() => void) | null } }[];

  beforeEach(() => {
    played = [];
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    // happy-dom lays nothing out: a row sits 40 px under the one before it
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const rows = [...host.querySelectorAll(`[${ROW_MOTION_ATTR}]`)];
      const top = Math.max(0, rows.indexOf(this)) * ROW;
      return { top, left: 0, width: 200, height: ROW, bottom: top + ROW, right: 200, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
    });
    (HTMLElement.prototype as { animate: unknown }).animate = function (this: HTMLElement, frames: Keyframe[]) {
      const animation = { cancel: vi.fn(), onfinish: null, oncancel: null };
      played.push({ row: this.getAttribute(ROW_MOTION_ATTR), frames, animation });
      return animation;
    };
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    delete document.documentElement.dataset.reducedMotion;
  });

  const draw = (ids: string[], scene = "all") => act(async () => root.render(
    createElement(SidebarRowMotion, { order: ids, scene, children: ids.map((id) => createElement("div", { key: id, id: `row-${id}`, [ROW_MOTION_ATTR]: id }, id)) }),
  ));
  const leaving = () => host.querySelector("[data-row-motion-leaving]")!;

  it("slides the rows a new one pushes, and unfolds the new one", async () => {
    await draw(["a", "b"]);
    expect(played).toEqual([]);
    await draw(["a", "new", "b"]);
    expect(played.filter(({ row }) => row === "a")).toEqual([]);
    expect(played.find(({ row }) => row === "b")!.frames[0]).toEqual({ transform: "translateY(-40px)" });
    expect(played.filter(({ row }) => row === "new").map(({ frames }) => frames[0])).toEqual([{ "--row-fold": "40px" }, { opacity: 0 }]);
  });

  it.each(["onfinish", "oncancel"] as const)("clips the new row by its fold, and only until the move ends (%s)", async (end) => {
    await draw(["a", "b"]);
    await draw(["a", "new", "b"]);
    const row = host.querySelector<HTMLElement>(`[${ROW_MOTION_ATTR}="new"]`)!;
    expect(row.style.clipPath).toBe("inset(0 0 var(--row-fold) 0)");
    played.find(({ frames }) => "--row-fold" in frames[0]!)!.animation[end]!();
    expect(row.style.clipPath).toBe("");
  });

  it("has its fold registered as a length, without which it would not animate", () => {
    expect(readFileSync("src/styles.css", "utf8")).toMatch(/@property --row-fold \{ syntax: "<length>"; inherits: false; initial-value: 0px; \}/);
  });

  it("slides both rows of a swap", async () => {
    await draw(["a", "b"]);
    await draw(["b", "a"]);
    expect(Object.fromEntries(played.map(({ row, frames }) => [row, frames[0]!.transform]))).toEqual({ a: "translateY(-40px)", b: "translateY(40px)" });
  });

  it("folds a picture of a row that left, inert and without its ids, then takes it away", async () => {
    await draw(["a", "b", "c"]);
    await draw(["a", "c"]);
    const picture = leaving().firstElementChild as HTMLElement;
    expect(picture.textContent).toBe("b");
    expect(picture.style.top).toBe("40px");
    expect(picture.id).toBe("");
    expect(leaving().hasAttribute("inert")).toBe(true);
    expect(host.querySelectorAll(`[${ROW_MOTION_ATTR}="b"]`)).toHaveLength(0);
    played.find(({ frames }) => frames[1]?.opacity === 0)!.animation.onfinish!();
    expect(leaving().childElementCount).toBe(0);
  });

  it("draws in place a search or a folded section, and everything under reduced motion", async () => {
    await draw(["a", "b"]);
    await draw(["b"], "search");
    expect(played).toEqual([]);
    expect(leaving().childElementCount).toBe(0);
    document.documentElement.dataset.reducedMotion = "true";
    await draw(["a", "b"], "search");
    expect(played).toEqual([]);
  });
});

describe("a press while the rows travel (#11736)", () => {
  let host: HTMLDivElement;
  let root: Root;
  let playing: { playState: string }[];
  let opened: string[];

  beforeEach(() => {
    playing = [];
    opened = [];
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    // laid out as above: without places, a reorder would play no move
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return new DOMRect(0, Math.max(0, [...host.querySelectorAll(`[${ROW_MOTION_ATTR}]`)].indexOf(this)) * ROW, 200, ROW);
    });
    (HTMLElement.prototype as { animate: unknown }).animate = () => {
      const animation = { playState: "running", cancel() { this.playState = "idle"; } };
      playing.push(animation);
      return animation;
    };
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.restoreAllMocks();
  });

  const draw = (ids: string[]) => act(async () => root.render(
    createElement(SidebarRowMotion, { order: ids, scene: "all", children: ids.map((id) => createElement("div", { key: id, [ROW_MOTION_ATTR]: id },
      createElement("button", { type: "button", "data-open": id, onClick: (event: { shiftKey: boolean }) => opened.push(event.shiftKey ? `${id}+shift` : id) }, id))) }),
  ));
  const row = (id: string) => host.querySelector<HTMLElement>(`[${ROW_MOTION_ATTR}="${id}"]`)!;
  const button = (id: string) => host.querySelector<HTMLElement>(`[data-open="${id}"]`)!;
  const list = () => host.firstElementChild as HTMLElement;
  const down = (node: HTMLElement, y = 20) => node.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 10, clientY: y }));
  const click = (node: HTMLElement, y = 20, more: MouseEventInit = {}) => node.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, clientX: 10, clientY: y, ...more }));

  it("opens the row the browser pressed, though it slid away before the release", async () => {
    await draw(["a", "b", "c"]);
    await draw(["new", "a", "b", "c"]);
    // press and release on two rows: the browser clicks what holds both
    await act(async () => { down(button("a")); click(list(), 20, { shiftKey: true }); });
    expect(opened).toEqual(["a+shift"]);
  });

  it("opens the row the browser pressed when its box has left the point", async () => {
    await draw(["a", "b"]);
    await draw(["new", "a", "b"]);
    vi.spyOn(row("a"), "getBoundingClientRect").mockReturnValue(new DOMRect(0, 400, 200, 40));
    await act(async () => { down(button("a")); click(button("new")); });
    expect(opened).toEqual(["a"]);
  });

  it("opens the new row when it is the one pressed, once", async () => {
    await draw(["a", "b"]);
    await draw(["new", "a", "b"]);
    await act(async () => { down(button("new")); click(button("new")); });
    expect(opened).toEqual(["new"]);
  });

  it("opens the row pressed when the release falls on another part of it", async () => {
    await draw(["a", "b"]);
    await draw(["new", "a", "b"]);
    await act(async () => { down(button("a")); click(row("a")); });
    expect(opened).toEqual(["a"]);
  });

  it("opens the row on top where two cross, the one the browser pressed", async () => {
    await draw(["a", "b", "c", "d"]);
    await draw(["b", "c", "d", "a"]);
    await act(async () => { down(button("a")); click(button("b")); });
    expect(opened).toEqual(["a"]);
  });

  it("opens nothing where no row was pressed, after a drag, or once the rows are still", async () => {
    await draw(["a", "b", "c"]);
    await draw(["new", "a", "b", "c"]);
    await act(async () => { down(list()); click(list()); });
    await act(async () => { down(button("a")); click(list(), 90); });
    for (const animation of playing) animation.playState = "finished";
    await act(async () => { down(button("a")); click(list()); });
    expect(opened).toEqual([]);
  });
});
