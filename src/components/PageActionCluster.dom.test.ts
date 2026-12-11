// @vitest-environment happy-dom
// The open page's icon actions fold into one round button (D-20261210-029).
import { createElement, useState } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { PageActionCluster } from "./PageToolbar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Harness() {
  const [open, setOpen] = useState(false);
  return createElement(PageActionCluster, {
    label: "Page actions",
    open,
    onOpenChange: setOpen,
    children: [
      createElement("button", { type: "button", "data-action": "pin" }, "Pin"),
      createElement("button", { type: "button", "data-action": "more", "aria-haspopup": "menu" }, "More"),
      createElement("button", { type: "button", "data-action": "full" }, "Full screen"),
    ],
  });
}

let root: Root | null = null;
let host: HTMLElement;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(Harness)));
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

const cluster = () => host.querySelector<HTMLElement>("[data-page-action-cluster]")!;
const toggle = () => host.querySelector<HTMLButtonElement>("[data-page-actions]")!;
const tray = () => host.querySelector<HTMLElement>("[data-page-actions-tray]")!;
const names = () => [...tray().querySelectorAll<HTMLButtonElement>("button")].map((button) => button.getAttribute("data-action"));

function key(target: HTMLElement, keyName: string) {
  act(() => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key: keyName, bubbles: true }));
  });
}

describe("the page action cluster", () => {
  it("starts collapsed, and a click reveals every action in order", () => {
    expect(cluster().getAttribute("data-open")).toBe("false");
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(toggle().getAttribute("aria-label")).toBe("Page actions");
    expect(tray().getAttribute("aria-hidden")).toBe("true");
    expect(names()).toEqual(["pin", "more", "full"]);
    for (const button of tray().querySelectorAll("button")) expect(button.getAttribute("tabindex")).toBe("-1");
    act(() => toggle().click());
    expect(cluster().getAttribute("data-open")).toBe("true");
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(tray().hasAttribute("aria-hidden")).toBe(false);
    expect(names()).toEqual(["pin", "more", "full"]);
    for (const button of tray().querySelectorAll("button")) expect(button.hasAttribute("tabindex")).toBe(false);
  });

  it("opens with Enter or Space, and the arrows, Home and End move inside", () => {
    toggle().focus();
    key(toggle(), "Enter");
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    key(toggle(), "ArrowRight");
    expect(document.activeElement).toBe(tray().querySelector("[data-action=pin]"));
    key(document.activeElement as HTMLElement, "ArrowRight");
    expect(document.activeElement).toBe(tray().querySelector("[data-action=more]"));
    key(document.activeElement as HTMLElement, "End");
    expect(document.activeElement).toBe(tray().querySelector("[data-action=full]"));
    key(document.activeElement as HTMLElement, "Home");
    expect(document.activeElement).toBe(toggle());
    key(toggle(), "ArrowLeft");
    expect(document.activeElement).toBe(tray().querySelector("[data-action=full]"));
    key(toggle(), " ");
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
  });

  it("closes on Escape, on an action, and on a press outside, and stays open for its menu", () => {
    act(() => toggle().click());
    toggle().focus();
    key(toggle(), "Escape");
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(toggle());

    act(() => toggle().click());
    act(() => tray().querySelector<HTMLButtonElement>("[data-action=pin]")!.click());
    expect(toggle().getAttribute("aria-expanded")).toBe("false");

    act(() => toggle().click());
    act(() => tray().querySelector<HTMLButtonElement>("[data-action=more]")!.click());
    expect(toggle().getAttribute("aria-expanded")).toBe("true");

    act(() => {
      document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    });
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
  });
});
