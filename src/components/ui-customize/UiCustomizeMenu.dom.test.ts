// @vitest-environment happy-dom
// The entry the person uses now (M-20261129-029, #5729): a right click or a
// long press on an element opens one shared menu, Customize enters the mode with
// that element highlighted, and the account menu offers nothing. A text field
// keeps the browser's own Copy and Paste.
import { createElement, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import { ConfirmProvider } from "../ConfirmProvider";
import { UiMovable } from "./UiMovable";
import { UiCustomizeContextMenu, useCustomizeMenu } from "./UiCustomizeMenu";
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

/** How many times the row with its own menu opened that menu. */
let ownMenus = 0;

/** A sidebar-shaped surface: the zone, two of its elements, a line of
 * read-only text, a row that answers the right click with its own menu (as a
 * conversation row does), a text field. */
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
    h(UiMovable, {
      key: "pinnedTiles",
      zoneId: "sidebar",
      id: "pinnedTiles",
      label: "Tiles",
      children: h("p", { "data-el-text": "" }, "Read-only words"),
    }),
    h("div", {
      "data-own-row": "",
      onContextMenu: (event: { preventDefault(): void; stopPropagation(): void }) => {
        event.preventDefault();
        event.stopPropagation();
        ownMenus += 1;
      },
    }, "A conversation"),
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

/** What a mouse right click sends: the press, then the menu event. Returns the
 * menu event, so a test can tell whether the browser's own menu was kept. */
function rightClick(node: HTMLElement, beforeMenu?: () => void): MouseEvent {
  const down = new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 2, clientX: 24, clientY: 24 });
  const menuEvent = pointEvent("contextmenu");
  flushSync(() => {
    node.dispatchEvent(down);
    beforeMenu?.();
    node.dispatchEvent(menuEvent);
  });
  return menuEvent;
}

/** Selects the whole text of a node, as a drag across it would. */
function selectText(node: Node) {
  const range = document.createRange();
  range.selectNodeContents(node);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
}

/** Lets the check that runs after a menu event's dispatch have its turn. */
async function afterDispatch() {
  await new Promise((resolve) => setTimeout(resolve, 10));
  flushSync(() => undefined);
}

function click(node: HTMLElement) {
  flushSync(() => {
    node.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

/** A pointer event from a finger. */
function touchEvent(type: string, x = 24, y = 24): MouseEvent {
  const event = pointEvent(type, x, y);
  Object.defineProperty(event, "pointerType", { value: "touch" });
  return event;
}

function touchPress(node: HTMLElement, x = 24, y = 24) {
  const event = touchEvent("pointerdown", x, y);
  flushSync(() => {
    node.dispatchEvent(event);
  });
  return event;
}

beforeEach(() => {
  setLocale("en");
  api = null;
  ownMenus = 0;
  mount();
});

afterEach(() => {
  window.getSelection()?.removeAllRanges();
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

  it("flips the shared menu above its anchor and keeps its right edge inside the window", () => {
    const x = window.innerWidth - 100;
    const y = window.innerHeight - 80;
    flushSync(() => {
      el("[data-el-search]")!.dispatchEvent(pointEvent("contextmenu", x, y));
    });
    const popup = menu()!;
    popup.getBoundingClientRect = () => new DOMRect(0, 0, 160, 120);
    window.dispatchEvent(new Event("resize"));
    expect(popup.hasAttribute("data-menu-flipped")).toBe(true);
    expect(popup.style.top).toBe(`${y - 120}px`);
    expect(popup.style.left).toBe(`${window.innerWidth - 160 - 8}px`);

    // Once the menu fits, reuse the original click instead of the clamped position.
    popup.getBoundingClientRect = () => new DOMRect(0, 0, 80, 60);
    window.dispatchEvent(new Event("resize"));
    expect(popup.hasAttribute("data-menu-flipped")).toBe(false);
    expect(popup.style.top).toBe(`${y}px`);
    expect(popup.style.left).toBe(`${x}px`);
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

  it("a right click on selected text keeps the browser's menu, so Copy stays", () => {
    const text = el("[data-el-text]")!;
    selectText(text);
    const event = rightClick(text);
    expect(menu()).toBeNull();
    expect(event.defaultPrevented).toBe(false);
  });

  it("the same text with nothing selected opens Customize, on that element", () => {
    const event = rightClick(el("[data-el-text]")!);
    expect(event.defaultPrevented).toBe(true);
    expect(menu()?.getAttribute("data-ui-customize-menu-id")).toBe("pinnedTiles");
  });

  it("a word the right click itself selects (macOS) is not the person's selection", () => {
    const text = el("[data-el-text]")!;
    // The browser selects the word under the pointer between the press and
    // the menu event; nothing was selected when the button went down.
    rightClick(text, () => selectText(text));
    expect(menu()?.getAttribute("data-ui-customize-menu-id")).toBe("pinnedTiles");
  });

  it("text selected elsewhere does not take Customize from another element", () => {
    selectText(el("[data-el-text]")!);
    rightClick(el("[data-el-search]")!);
    expect(menu()?.getAttribute("data-ui-customize-menu-id")).toBe("search");
  });

  it("a long press on selected text leaves the platform's own menu alone", async () => {
    const text = el("[data-el-text]")!;
    selectText(text);
    touchPress(text);
    await new Promise((resolve) => setTimeout(resolve, 600));
    flushSync(() => undefined);
    expect(menu()).toBeNull();
  });

  it("a right click on a row with its own menu opens only that menu", async () => {
    rightClick(el("[data-own-row]")!);
    await afterDispatch();
    expect(ownMenus).toBe(1);
    expect(menu()).toBeNull();
  });

  it("a long press on a row with its own menu: the row's menu answers first, ours never opens", async () => {
    const row = el("[data-own-row]")!;
    touchPress(row);
    // Android fires the row's contextmenu during the press, before our beat.
    flushSync(() => {
      row.dispatchEvent(pointEvent("contextmenu"));
    });
    await new Promise((resolve) => setTimeout(resolve, 600));
    flushSync(() => undefined);
    expect(ownMenus).toBe(1);
    expect(menu()).toBeNull();
  });

  it("a long press on a row with its own menu: ours, opened first, closes when the row answers", async () => {
    const row = el("[data-own-row]")!;
    touchPress(row);
    // The row is inside the zone, so the beat opened ours first. The beat is a
    // window timer: on a loaded CI runner it can run well past a fixed wait,
    // so poll for the menu instead of sleeping once (#8683).
    await vi.waitFor(() => expect(menu()).not.toBeNull(), { timeout: 10_000, interval: 25 });
    // Windows fires the contextmenu when the finger lifts: the row answers it.
    flushSync(() => {
      row.dispatchEvent(pointEvent("contextmenu"));
    });
    await afterDispatch();
    // The row's answer closes ours once its post-dispatch check has run.
    await vi.waitFor(() => expect(menu()).toBeNull(), { timeout: 10_000, interval: 25 });
    expect(ownMenus).toBe(1);
  });

  it("once the platform answers a long touch itself, a long press waits for it instead of our beat", async () => {
    // First press: the platform fires contextmenu while the finger is down
    // (Android); nothing handles it, so ours answers it, once.
    touchPress(el("[data-el-search]")!);
    flushSync(() => {
      el("[data-el-search]")!.dispatchEvent(pointEvent("contextmenu"));
    });
    expect(menu()?.getAttribute("data-ui-customize-menu-id")).toBe("search");
    flushSync(() => {
      el("[data-el-search]")!.dispatchEvent(touchEvent("pointerup"));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(menu()).toBeNull();
    // Second press: our beat no longer opens anything on its own...
    const next = el("[data-el-new]")!;
    touchPress(next);
    await new Promise((resolve) => setTimeout(resolve, 600));
    flushSync(() => undefined);
    expect(menu()).toBeNull();
    // ...the platform's event does.
    flushSync(() => {
      next.dispatchEvent(pointEvent("contextmenu"));
    });
    expect(menu()?.getAttribute("data-ui-customize-menu-id")).toBe("new");
  });

  it("the platform's contextmenu after our long press is the same gesture: one menu, the browser's stays shut", async () => {
    const search = el("[data-el-search]")!;
    touchPress(search);
    await new Promise((resolve) => setTimeout(resolve, 600));
    flushSync(() => undefined);
    const event = pointEvent("contextmenu");
    flushSync(() => {
      search.dispatchEvent(event);
    });
    await afterDispatch();
    expect(event.defaultPrevented).toBe(true);
    expect(document.querySelectorAll("[data-ui-customize-menu]")).toHaveLength(1);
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

  it("lifting the finger keeps the menu open and presses nothing under it", async () => {
    const search = el("[data-el-search]")!;
    let pressedUnder = 0;
    search.addEventListener("click", () => { pressedUnder += 1; });
    touchPress(search);
    await new Promise((resolve) => setTimeout(resolve, 600));
    flushSync(() => undefined);
    expect(menu()).not.toBeNull();
    // What a browser sends when the finger lifts: the pointer's end, then the
    // mouse events it makes up for the same touch.
    const lift = touchEvent("pointerup");
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    const tap = new MouseEvent("click", { bubbles: true, cancelable: true });
    flushSync(() => {
      search.dispatchEvent(lift);
      search.dispatchEvent(down);
      search.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true }));
      search.dispatchEvent(tap);
    });
    expect(menu()).not.toBeNull();
    expect(tap.defaultPrevented).toBe(true);
    expect(pressedUnder).toBe(0);
    // The next tap is the person's own: Customize answers it.
    flushSync(() => {
      action()!.dispatchEvent(touchEvent("pointerdown"));
      action()!.dispatchEvent(touchEvent("pointerup"));
    });
    click(action()!);
    expect(api?.active).toBe(true);
    expect(api?.selected).toEqual({ zoneId: "sidebar", id: "search" });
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

  // #11226: Enter after Shift+F10 pressed the command under the menu.
  it("opened from the keyboard: the focus enters the menu, Escape gives it back", () => {
    const search = el("[data-el-search]")!;
    search.focus();
    flushSync(() => { search.dispatchEvent(pointEvent("contextmenu")); });
    expect(document.activeElement).toBe(action());
    flushSync(() => {
      action()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(search);
  });

  it("opened with the mouse: the focus stays where it was", () => {
    const search = el("[data-el-search]")!;
    search.focus();
    rightClick(el("[data-el-new]")!);
    expect(menu()).not.toBeNull();
    expect(document.activeElement).toBe(search);
  });
});

// #11471: a project's row builds its menu anew on every render, so any update of
// the app sent the focus back to the first row under the person's arrows.
it("a render of the caller leaves the focus on the row the person moved to", () => {
  const opener = document.body.appendChild(document.createElement("button"));
  const container = document.body.appendChild(document.createElement("div"));
  const caller = createRoot(container);
  const items = ["Edit", "Delete"].map((label) => h("button", { key: label, type: "button", role: "menuitem" }, label));
  function Caller() {
    return useCustomizeMenu({ left: 1, top: 1, target: { zoneId: "sidebar", id: null } }, () => {}, { opener, actions: items });
  }
  const draw = () => flushSync(() => caller.render(h(UiCustomizeProvider, null, h(Caller))));
  draw();
  expect(document.activeElement?.textContent).toBe("Edit");
  flushSync(() => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
  expect(document.activeElement?.textContent).toBe("Delete");
  draw();
  expect(document.activeElement?.textContent).toBe("Delete");
  flushSync(() => caller.unmount());
  opener.remove();
  container.remove();
});
