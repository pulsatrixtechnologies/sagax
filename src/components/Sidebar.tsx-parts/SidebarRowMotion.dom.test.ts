// @vitest-environment happy-dom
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
  let played: { row: string | null; frames: Keyframe[]; animation: { cancel: () => void; onfinish: (() => void) | null } }[];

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
    expect(played.filter(({ row }) => row === "new").map(({ frames }) => frames[0])).toEqual([{ clipPath: "inset(0 0 40px 0)" }, { opacity: 0 }]);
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
