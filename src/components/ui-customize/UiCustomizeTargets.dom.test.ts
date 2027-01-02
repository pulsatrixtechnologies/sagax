// @vitest-environment happy-dom
// The controls of the Customize mode (#11443): one bar beside the element
// touched, by mouse, touch and keyboard; nothing added to the app itself.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, createElement as h, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import { resetUiLayoutStoreForTests } from "@/lib/ui-layout/preference";
import { ConfirmProvider } from "../ConfirmProvider";
import { MemoryBlocks, MemoryRows } from "../bot-settings/MemoryChoice";
import { bar, barButton, drag, key, press, touch } from "./customize-driver.fixture";
import { UiCustomizeChrome } from "./UiCustomizeChrome";
import { UiCustomizeProvider, useUiCustomize, type UiCustomizeApi } from "./UiCustomizeMode";
import { placeBar } from "./UiCustomizeTargets";
import { UiMovable } from "./UiMovable";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let api: UiCustomizeApi;
function Probe() {
  api = useUiCustomize();
  return null;
}
let host: HTMLDivElement;
let root: Root;
const mount = (children: ReactNode) => {
  act(() => root.render(h(ConfirmProvider, null, h(UiCustomizeProvider, null, h(Probe), h("div", { "data-app": "" }, children), h(UiCustomizeChrome)))));
};
const app = () => host.querySelector("[data-app]")!;
const drawn = () => [...app().querySelectorAll("[data-ui-movable]")].map((node) => node.getAttribute("data-ui-movable"));
const frame = () => act(() => new Promise<void>((done) => { requestAnimationFrame(() => requestAnimationFrame(() => done())); }));

const pressed = vi.fn();
const IDS = ["search", "view", "create"];
function Library() {
  const { active, draft } = useUiCustomize();
  const list = active ? draft.zones.library.order.filter((id) => IDS.includes(id)) : IDS;
  return h("div", { className: "row" }, list.map((id) => h(UiMovable, { key: id, zoneId: "library", id, list, label: `The ${id}`,
    children: h("button", { type: "button", disabled: id === "create", onClick: pressed, onPointerDown: pressed }, h("span", null, id)) })),
  h(UiMovable, { zoneId: "library", id: "make", label: "Make", list: ["make"], children: h("section", null, h("a", { href: "#x", tabIndex: 0 }, "One"), h("input")) }));
}

beforeEach(() => {
  setLocale("en");
  resetUiLayoutStoreForTests();
  pressed.mockClear();
  // happy-dom lays nothing out: every element gets a box, but what is display: contents.
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(() => new DOMRect(100, 100, 40, 20));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe("the element being set", () => {
  it("adds and removes nothing in the app when the mode opens, selects and closes", () => {
    mount(h(Library));
    const nodes = () => [...app().querySelectorAll("*")];
    const before = nodes();
    const html = app().innerHTML;
    act(() => api.begin());
    act(() => api.save());
    act(() => api.begin());
    touch("search");
    expect(nodes()).toEqual(before);
    act(() => api.cancel());
    expect(nodes()).toEqual(before);
    expect(app().innerHTML).toBe(html);
  });

  it("opens one bar, named after the element, and never runs the control", () => {
    mount(h(Library));
    act(() => api.begin());
    expect(bar()).toBeNull();
    touch("search");
    expect(bar()!.getAttribute("role")).toBe("toolbar");
    expect(bar()!.getAttribute("aria-label")).toBe("The search");
    expect([...bar()!.querySelectorAll("button")].map((button) => button.getAttribute("aria-label")))
      .toEqual(["Move The search", "Move The search up", "Move The search down", "Hide The search"]);
    touch("view");
    expect(document.querySelectorAll("[data-ui-customize-bar]")).toHaveLength(1);
    expect(pressed).not.toHaveBeenCalled();
    act(() => api.cancel());
    act(() => app().querySelector("button")!.click());
    expect(pressed).toHaveBeenCalledTimes(1);
  });

  it("moves a step at a time, says where it is, and stops at the ends", async () => {
    mount(h(Library));
    act(() => api.begin());
    touch("view");
    const place = () => bar()!.querySelector("[aria-live]")!.textContent;
    expect(place()).toBe("2 / 3");
    act(() => barButton("up")!.click());
    expect(drawn()).toEqual(["view", "search", "create", "make"]);
    await frame();
    expect(place()).toBe("1 / 3");
    expect(barButton("up")!.getAttribute("aria-disabled")).toBe("true");
    act(() => barButton("up")!.click());
    expect(drawn()).toEqual(["view", "search", "create", "make"]);
    // alone in its place, it hides and has nowhere to go
    touch("make");
    expect(barButton("grip")).toBeNull();
    expect(barButton("eye")).not.toBeNull();
  });

  it("hides, and the trays bring it back", () => {
    mount(h(Library));
    act(() => api.begin());
    press("search", "eye");
    expect(api.draft.zones.library.hidden).toEqual(["search"]);
    expect(bar()).toBeNull();
    act(() => document.querySelector<HTMLElement>('[data-ui-customize-restore="search"]')!.click());
    expect(api.draft.zones.library.hidden).toEqual([]);
  });

  it("gives each element one keyboard stop, and gives every attribute back", async () => {
    mount(h(Library));
    const html = app().innerHTML;
    act(() => api.begin());
    await frame();
    const stop = (id: string) => app().querySelector<HTMLElement>(`[data-ui-movable="${id}"] [tabindex="0"]`)!;
    expect(stop("search").tagName).toBe("BUTTON");
    const make = stop("make");
    expect(make.tagName).toBe("SECTION");
    expect(make.getAttribute("role")).toBe("group");
    expect(make.getAttribute("aria-label")).toBe("Make");
    expect([...make.querySelectorAll("a, input")].map((node) => node.getAttribute("tabindex"))).toEqual(["-1", "-1"]);
    act(() => api.cancel());
    expect(app().innerHTML).toBe(html);
  });

  it("is set with the keyboard alone: arrows, Enter, Escape, Delete", async () => {
    mount(h(Library));
    act(() => api.begin());
    await frame();
    key("view", "ArrowDown");
    expect(drawn()).toEqual(["search", "create", "view", "make"]);
    key("view", "Enter");
    await frame();
    await vi.waitFor(() => expect(document.activeElement).toBe(barButton("grip")));
    act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true })); });
    expect(drawn()).toEqual(["search", "view", "create", "make"]);
    // the first Escape closes the bar, on its element; the next one leaves
    act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(bar()).toBeNull();
    expect(api.active).toBe(true);
    expect(document.activeElement).toBe(app().querySelector('[data-ui-movable="view"] button'));
    key("view", "Delete");
    expect(api.draft.zones.library.hidden).toEqual(["view"]);
    await frame();
    expect(document.activeElement).toBe(app().querySelector('[data-ui-movable="create"] span'));
    act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(api.active).toBe(false);
  });

  it("selects the block around an element with a second touch", () => {
    mount(h(UiMovable, { zoneId: "library", id: "search", list: ["search"], label: "Outer", children: h("div", null, h("p", null, "Words"),
      h(UiMovable, { zoneId: "library", id: "view", list: ["view"], label: "Inner", children: h("button", null, "In") })) }));
    act(() => api.begin());
    const tap = () => act(() => {
      const target = app().querySelector("button")!;
      for (const type of ["pointerdown", "pointerup"]) target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, isPrimary: true, pointerId: 3, pointerType: "touch", clientX: 500, clientY: 500 }));
    });
    tap();
    expect(bar()!.dataset.uiCustomizeBar).toBe("view");
    tap();
    expect(bar()!.dataset.uiCustomizeBar).toBe("search");
  });
});

it("finds the element when the page draws it after the mode's own layer", async () => {
  act(() => root.render(h(ConfirmProvider, null, h(UiCustomizeProvider, null, h(Probe), h(UiCustomizeChrome), h("div", { "data-app": "" }, h(Library))))));
  act(() => api.begin({ zoneId: "library", id: "search" }));
  await vi.waitFor(() => expect(bar()?.dataset.uiCustomizeBar).toBe("search"));
  expect(app().querySelector('[data-ui-movable="search"] [data-ui-target="selected"]')).toBeTruthy();
});

describe("what the page does not draw now", () => {
  it("is listed in the trays, and set from there", () => {
    mount(h("div", null, h(UiMovable, { zoneId: "library", id: "search", label: "Search", list: ["search", "view"] }),
      h(UiMovable, { zoneId: "library", id: "view", label: "Create", list: ["search", "view"], children: h("button", null, "Create") })));
    act(() => api.begin());
    const tray = () => document.querySelector("[data-ui-customize-undrawn]");
    expect([...tray()!.querySelectorAll("[data-ui-movable]")].map((node) => node.getAttribute("data-ui-movable"))).toEqual(["search"]);
    press("search", "eye", { within: tray()! });
    expect(api.draft.zones.library.hidden).toEqual(["search"]);
  });
});

describe("a drop on an element inside a block", () => {
  const memory = () => {
    mount(h(MemoryBlocks, {
      toggle: h("p", null, "Switch"),
      choice: h(MemoryRows, { botName: "Ada", choice: { name: "Notes", external: false, failed: false }, busy: false, choose: () => {}, link: () => {} }),
      team: h("p", null, "Team"),
    }));
    act(() => api.begin());
  };

  it("moves a block dropped on a row of another block beside that block", () => {
    memory();
    expect(drawn()).toEqual(["memory:toggle", "memory:choice", "memory:builtin", "memory:external", "memory:team"]);
    drag("memory:team", "memory:builtin");
    expect(drawn()).toEqual(["memory:toggle", "memory:team", "memory:choice", "memory:builtin", "memory:external"]);
  });

  it("moves only the row when it is dropped on a row of its own list", () => {
    memory();
    drag("memory:external", "memory:builtin");
    expect(drawn()).toEqual(["memory:toggle", "memory:choice", "memory:external", "memory:builtin", "memory:team"]);
  });

  it("keeps the order when a row is dropped on itself", () => {
    memory();
    const before = api.draft.zones.botPage.order;
    drag("memory:external", "memory:external");
    expect(api.draft.zones.botPage.order).toEqual(before);
  });

  it("still reorders the zone between two lists that stand side by side", () => {
    mount(h("div", null,
      h(UiMovable, { zoneId: "library", id: "search", children: h("p", null, "Search") }),
      h(UiMovable, { zoneId: "library", id: "chats", children: h("p", null, "Chats") })));
    act(() => api.begin());
    drag("chats", "search");
    expect(api.draft.zones.library.order.filter((id) => id === "search" || id === "chats")).toEqual(["chats", "search"]);
  });
});

describe("the place of the bar", () => {
  const view = { width: 390, height: 844 };
  const size = { width: 300, height: 52 };
  const overlaps = (spot: { left: number; top: number }, r: DOMRect) =>
    spot.left < r.right && spot.left + size.width > r.left && spot.top < r.bottom && spot.top + size.height > r.top;

  it.each([
    ["at the top", new DOMRect(10, 10, 40, 40)], ["at the foot", new DOMRect(340, 790, 40, 40)],
    ["in the middle", new DOMRect(170, 400, 40, 40)], ["on a wide block", new DOMRect(16, 300, 358, 200)],
  ])("stays in the window, off the element and off the trays: %s", (_name, at) => {
    const trays = [new DOMRect(12, 560, 366, 60)];
    const spot = placeBar(at, size, view, trays);
    expect(spot.left).toBeGreaterThanOrEqual(8);
    expect(spot.left + size.width).toBeLessThanOrEqual(view.width - 8);
    expect(spot.top).toBeGreaterThanOrEqual(8);
    expect(spot.top + size.height).toBeLessThanOrEqual(view.height - 8);
    expect(overlaps(spot, at)).toBe(false);
    for (const tray of trays) expect(overlaps(spot, tray)).toBe(false);
  });
});

it("outlines what can be set without a box, a tremble or a size", () => {
  const css = readFileSync(resolve("src/styles.css"), "utf8");
  const rule = css.slice(css.indexOf(':root[data-ui-customize="1"] [data-ui-target] {'), css.indexOf("/* A frame inside an element, or a control that is off"));
  expect(rule).toMatch(/outline: 1px dashed/);
  expect(rule).not.toMatch(/(^|[\s;{])(margin|padding|border|width|height|display|position|transform)\s*:/);
  expect(css).not.toContain("jiggle");
});

describe("opening the mode, and leaving it", () => {
  // A measure after a write makes the browser lay the whole page out again, once per element.
  it("measures every element before it writes on any", () => {
    mount(h(Library));
    const steps: string[] = [];
    const { getComputedStyle } = window;
    vi.spyOn(window, "getComputedStyle").mockImplementation((...args) => { steps.push("measure"); return getComputedStyle.apply(window, args); });
    vi.spyOn(globalThis, "getComputedStyle").mockImplementation((...args) => { steps.push("measure"); return getComputedStyle.apply(window, args); });
    const { setAttribute } = Element.prototype;
    vi.spyOn(Element.prototype, "setAttribute").mockImplementation(function (this: Element, name, value) {
      if (name === "data-ui-target" && value === "") steps.push("write");
      setAttribute.call(this, name, value);
    });
    act(() => api.begin());
    expect(steps.filter((step) => step === "write").length).toBeGreaterThan(3);
    expect(steps.slice(steps.indexOf("write"), steps.lastIndexOf("write"))).not.toContain("measure");
  });

  it("closes the bar on the first Escape after a touch, and keeps the changes", () => {
    mount(h(Library));
    act(() => api.begin());
    press("view", "eye");
    touch("search");
    const escape = () => act(() => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    escape();
    expect(bar()).toBeNull();
    expect(api.active).toBe(true);
    expect(api.draft.zones.library.hidden).toContain("view");
    escape();
    expect(api.active).toBe(false);
  });

  it("does not count a press on the trays or the bar as a press outside an open panel", () => {
    const outside = vi.fn();
    // Both orders: a panel opened before the mode, and one opened after it.
    document.addEventListener("pointerdown", outside, true);
    mount(h(Library));
    act(() => api.begin());
    window.addEventListener("pointerdown", outside);
    touch("search");
    outside.mockClear();
    const down = (node: Element) => act(() => { node.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, isPrimary: true, pointerId: 1, button: 0 })); });
    down(document.querySelector("[data-ui-customize-chrome] summary")!);
    down(barButton("up")!);
    expect(outside).not.toHaveBeenCalled();
    expect(bar()).not.toBeNull();
    document.removeEventListener("pointerdown", outside, true);
    window.removeEventListener("pointerdown", outside);
  });

  it("gives the keyboard the next Restore, then Save", async () => {
    mount(h(Library));
    act(() => api.begin());
    press("view", "eye");
    press("search", "eye");
    const restore = () => [...document.querySelectorAll<HTMLButtonElement>("[data-ui-customize-restore]")];
    act(() => restore()[0]!.click());
    await frame();
    expect(document.activeElement).toBe(restore()[0]);
    act(() => restore()[0]!.click());
    await frame();
    expect(document.activeElement?.hasAttribute("data-ui-customize-save")).toBe(true);
  });
});
