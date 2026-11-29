// @vitest-environment happy-dom
// The entry the person uses now (M-20261129-029, #5729): a right click or a
// long press on an element opens one shared menu, Customize enters the mode with
// that element highlighted, and the account menu offers nothing. A text field
// keeps the browser's own Copy and Paste.
import { createElement, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { setLocale } from "@/lib/i18n";
import { ConfirmProvider } from "../ConfirmProvider";
import { UiMovable } from "./UiMovable";
import { UiCustomizeContextMenu } from "./UiCustomizeMenu";
import {
  UiCustomizeProvider,
  useUiCustomize,
  useUiZoneProps,
  type UiCustomizeApi,
} from "./UiCustomizeMode";

/** The live context value, read through a child that never draws anything. */
let api: UiCustomizeApi | null = null;
function Probe() {
  api = useUiCustomize();
  return null;
}

const h = createElement;

/** A sidebar-shaped surface: the zone, two of its elements, a text field. */
function Surface() {
  const zoneProps = useUiZoneProps("sidebar");
  const row = (id: string, label: string, marker: string): ReactNode => h(
    UiMovable,
    // children go in the props object: createElement never fills them for us.
    { key: id, zoneId: "sidebar", id, label, children: h("button", { type: "button", [marker]: "" }, label) },
  );
  return h(
    "div",
    zoneProps,
    row("search", "Search", "data-el-search"),
    row("new", "New", "data-el-new"),
    h("textarea", { "data-note": "", defaultValue: "", "aria-label": "note" }),
  );
}

let host: HTMLDivElement;
let root: Root;

function mount() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  render();
}

function render() {
  flushSync(() => root.render(createElement(
    ConfirmProvider,
    null,
    createElement(
      UiCustomizeProvider,
      null,
      createElement(Surface),
      createElement(UiCustomizeContextMenu),
      createElement(Probe),
    ),
  )));
}

const el = (selector: string) => document.querySelector<HTMLElement>(selector);
const menu = () => el("[data-ui-customize-menu]");
const action = () => el("[data-ui-customize-menu-action]");

function pointEvent(type: string, x = 24, y = 24): MouseEvent {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
  return event;
}

function rightClick(node: HTMLElement) {
  flushSync(() => {
    node.dispatchEvent(pointEvent("contextmenu"));
  });
}

function click(node: HTMLElement) {
  flushSync(() => {
    node.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

function touchPress(node: HTMLElement, x = 24, y = 24) {
  const event = pointEvent("pointerdown", x, y);
  Object.defineProperty(event, "pointerType", { value: "touch" });
  flushSync(() => {
    node.dispatchEvent(event);
  });
  return event;
}

beforeEach(() => {
  setLocale("en");
  api = null;
  mount();
});

afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  document.documentElement.removeAttribute("data-ui-customize");
});

describe("the right-click entry (M-20261129-029)", () => {
  it("keeps every element's zone and id on the node before the mode opens", () => {
    const search = el("[data-el-search]")!;
    const wrapper = search.closest("[data-ui-movable]");
    expect(wrapper?.getAttribute("data-ui-movable")).toBe("search");
    expect(wrapper?.getAttribute("data-ui-zone")).toBe("sidebar");
    // The wrapper draws no box outside the mode, so the surface looks the same.
    expect(getComputedStyle(wrapper as Element).display).toBe("contents");
    expect(api?.active).toBe(false);
  });

  it("opens one menu named for the zone and the element clicked", () => {
    rightClick(el("[data-el-search]")!);
    expect(menu()).not.toBeNull();
    expect(menu()?.getAttribute("data-ui-customize-menu-zone")).toBe("sidebar");
    expect(menu()?.getAttribute("data-ui-customize-menu-id")).toBe("search");
    expect(action()?.textContent).toBe("Customize");
  });

  it("Customize enters the mode with that element highlighted, not the others", () => {
    rightClick(el("[data-el-search]")!);
    click(action()!);
    expect(api?.active).toBe(true);
    expect(document.documentElement.getAttribute("data-ui-customize")).toBe("1");
    expect(el("[data-el-search]")?.closest("[data-ui-movable]")?.hasAttribute("data-ui-selected")).toBe(true);
    expect(el("[data-el-new]")?.closest("[data-ui-movable]")?.hasAttribute("data-ui-selected")).toBe(false);
    expect(menu()).toBeNull();
  });

  it("leaves the mode on Escape and drops the highlight with it", () => {
    rightClick(el("[data-el-new]")!);
    click(action()!);
    expect(el("[data-el-new]")?.closest("[data-ui-movable]")?.hasAttribute("data-ui-selected")).toBe(true);
    flushSync(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(api?.active).toBe(false);
    expect(el("[data-ui-movable='new']")?.hasAttribute("data-ui-selected")).toBe(false);
  });

  it("a second Customize while in the mode moves the highlight and keeps the draft", () => {
    rightClick(el("[data-el-search]")!);
    click(action()!);
    flushSync(() => api?.hide("sidebar", "new"));
    expect(api?.draft.zones.sidebar.hidden).toContain("new");
    rightClick(el("[data-el-search]")!);
    click(action()!);
    expect(api?.active).toBe(true);
    expect(api?.draft.zones.sidebar.hidden).toContain("new");
    expect(api?.selected).toEqual({ zoneId: "sidebar", id: "search" });
  });

  it("a field keeps its own right-click menu, so Copy and Paste stay", () => {
    rightClick(el("[data-note]")!);
    expect(menu()).toBeNull();
  });

  it("a surface with no id and no zone answers nothing", () => {
    flushSync(() => {
      document.body.dispatchEvent(pointEvent("contextmenu"));
    });
    expect(menu()).toBeNull();
  });

  it("a long press on a touch screen opens the same menu", async () => {
    touchPress(el("[data-el-search]")!);
    expect(menu()).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 600));
    flushSync(() => undefined);
    expect(menu()?.getAttribute("data-ui-customize-menu-id")).toBe("search");
  });

  it("a long press that turns into a scroll never opens a menu", async () => {
    touchPress(el("[data-el-search]")!, 24, 24);
    flushSync(() => {
      const move = pointEvent("pointermove", 24, 90);
      Object.defineProperty(move, "pointerType", { value: "touch" });
      document.dispatchEvent(move);
    });
    await new Promise((resolve) => setTimeout(resolve, 600));
    flushSync(() => undefined);
    expect(menu()).toBeNull();
  });
});
