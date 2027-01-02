// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act, createElement } from "react";
import { flushSync } from "react-dom";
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

  it("paints a travelling row over the names it crosses", async () => {
    await draw(["a", "b", "c"]);
    await draw(["c", "a", "b"]);
    const travel = played.find(({ row }) => row === "c")!;
    expect(travel.frames.map((frame) => frame.backgroundColor)).toEqual(Array(2).fill("var(--sidebar-row-ground, var(--color-sidebar))"));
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

  it("drops a leaving picture on the first palette input even with unchanged row order", async () => {
    await draw(["a", "b"]);
    await draw(["a"]);
    const palette = document.body.appendChild(document.createElement("div"));
    const input = palette.appendChild(document.createElement("input"));
    try {
      input.dispatchEvent(new Event("input", { bubbles: true }));
      expect(leaving().childElementCount).toBe(1);
      palette.dataset.commandPalette = "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      expect(leaving().childElementCount).toBe(0);
    } finally {
      palette.remove();
    }
  });

  it("clears the picture when the scene changes without reordering", async () => {
    await draw(["a", "b"]);
    await draw(["a"]);
    await draw(["a"], "search");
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

  const tree = (ids: string[]) => createElement(SidebarRowMotion, { order: ids, scene: "all", children: ids.map((id) => createElement("div", { key: id, [ROW_MOTION_ATTR]: id },
      createElement("button", { type: "button", "data-open": id, onClick: (event: { shiftKey: boolean }) => opened.push(event.shiftKey ? `${id}+shift` : id) }, id),
      createElement("button", { type: "button", "data-menu": id, onClick: () => opened.push(`${id} menu`) }))) });
  const draw = (ids: string[]) => act(async () => root.render(tree(ids)));
  const row = (id: string) => host.querySelector<HTMLElement>(`[${ROW_MOTION_ATTR}="${id}"]`)!;
  const button = (id: string) => host.querySelector<HTMLElement>(`[data-open="${id}"]`)!;
  const list = () => host.firstElementChild as HTMLElement;
  const down = (node: HTMLElement, y = 20) => node.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 10, clientY: y }));
  const up = (node: HTMLElement, y = 20, more: PointerEventInit = {}) => node.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerType: "mouse", clientX: 10, clientY: y, ...more }));
  const settled = () => act(async () => { await new Promise((done) => setTimeout(done, 5)); });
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

  describe("made before the rows move", () => {
    const before = ["a", "b", "c"];
    const after = ["new", "a", "b", "c"];

    it("opens its row when the click goes to the list", async () => {
      await draw(before);
      down(button("a"));
      await draw(after);
      await act(async () => { up(list()); click(list()); });
      await settled();
      expect(opened).toEqual(["a"]);
    });

    it("opens its row once, with its keys, when no click comes at all", async () => {
      await draw(before);
      down(button("a"));
      await draw(after);
      up(button("new"), 20, { shiftKey: true });
      await settled();
      expect(opened).toEqual(["a+shift"]);
      up(button("new"));
      await settled();
      expect(opened).toEqual(["a+shift"]);
    });

    it("opens its row when the release falls under a list that got shorter", async () => {
      await draw(before);
      down(button("c"));
      await draw(["b", "c"]);
      up(document.body);
      await settled();
      expect(opened).toEqual(["c"]);
    });

    it("opens its row once when the browser does click it", async () => {
      await draw(before);
      down(button("a"));
      await draw(after);
      await act(async () => { up(button("a")); click(button("a")); });
      await settled();
      expect(opened).toEqual(["a"]);
    });

    it("reaches the control pressed inside the row, not the row", async () => {
      await draw(before);
      down(host.querySelector<HTMLElement>('[data-menu="a"]')!);
      await draw(after);
      up(button("new"));
      await settled();
      expect(opened).toEqual(["a menu"]);
    });

    it("leaves a finger's release to its click, which can come later", async () => {
      await draw(before);
      down(button("a"));
      await draw(after);
      up(button("new"), 20, { pointerType: "touch" });
      await settled();
      expect(opened).toEqual([]);
      await act(async () => { click(button("new")); });
      expect(opened).toEqual(["a"]);
    });

    it("opens nothing once its row is gone, even between the release and its turn", async () => {
      await draw(before);
      down(button("a"));
      await draw(["b", "c"]);
      up(button("b"));
      await settled();
      const clicked = vi.fn();
      button("b").addEventListener("click", clicked);
      down(button("b"));
      await draw(["c", "b"]);
      up(button("c"));
      flushSync(() => root.render(tree(["c"])));
      await settled();
      expect(clicked).not.toHaveBeenCalled();
      expect(opened).toEqual([]);
    });

    it("opens nothing when released further away, in the list or out of it", async () => {
      await draw(before);
      down(button("a"));
      await draw(after);
      up(button("b"), 26);
      await settled();
      down(button("a"));
      up(document.body, 400);
      await settled();
      expect(opened).toEqual([]);
    });

    it("forgets a tap that got no click at the next press, wherever it is", async () => {
      await draw(before);
      down(button("a"));
      await draw(after);
      up(button("new"), 20, { pointerType: "touch" });
      await settled();
      down(document.body);
      up(document.body);
      await settled();
      expect(opened).toEqual([]);
    });

    it.each(["dragstart", "contextmenu", "pointercancel"])("opens nothing after a %s", async (type) => {
      await draw(before);
      down(button("a"));
      await draw(after);
      button("a").dispatchEvent(new Event(type, { bubbles: true }));
      up(button("new"));
      await settled();
      expect(opened).toEqual([]);
    });

    it("opens nothing for another button than the main one", async () => {
      await draw(before);
      button("a").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 2, clientX: 10, clientY: 20 }));
      await draw(after);
      up(button("new"), 20, { button: 2 });
      await settled();
      expect(opened).toEqual([]);
    });

    it("leaves the keyboard's click where it is", async () => {
      await draw(before);
      down(button("a"));
      await draw(after);
      await act(async () => { click(button("b"), 20, { detail: 0 }); });
      expect(opened).toEqual(["b"]);
    });
  });

  it("leaves a still list to the browser: one click opens once, a release alone nothing", async () => {
    await draw(["a", "b"]);
    await act(async () => { down(button("a")); up(button("a")); click(button("a")); });
    await settled();
    expect(opened).toEqual(["a"]);
    down(button("a"));
    up(button("a"));
    await settled();
    expect(opened).toEqual(["a"]);
  });

  it("listens once for the whole list, and no more once it is gone", async () => {
    const on = vi.spyOn(window, "addEventListener");
    const off = vi.spyOn(window, "removeEventListener");
    const ours = (spy: typeof on | typeof off) => spy.mock.calls.map(([type]) => type).filter((type) => ["pointerdown", "pointerup", "pointercancel", "dragstart", "contextmenu"].includes(type)).sort();
    await draw(["a", "b", "c"]);
    await draw(["c", "a", "b"]);
    expect(ours(on)).toEqual(["contextmenu", "dragstart", "pointercancel", "pointerdown", "pointerup"]);
    await act(async () => root.render(null));
    expect(ours(off)).toEqual(ours(on));
  });
});
