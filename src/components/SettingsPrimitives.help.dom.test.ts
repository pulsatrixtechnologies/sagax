// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { PLACE_POPOVER } from "./AnchoredPopover";
import { HelpTip } from "./SettingsPrimitives";
import { subPageKeyAction } from "./SettingsSubPage";

it("shifts a help disclosure back inside a narrow settings pane", () => {
  const pane = document.createElement("div");
  pane.dataset.settingsPane = "";
  pane.getBoundingClientRect = () => new DOMRect(24, 50, 340, 600);
  document.body.append(pane);
  const card = document.createElement("div");
  card.style.overflow = "clip";
  pane.append(card);
  const root = createRoot(card);
  try {
    act(() => root.render(createElement(HelpTip, { label: "Voice help", children: "How voice works" })));
    const disclosure = pane.querySelector("details")!;
    const anchor = pane.querySelector("summary")!;
    disclosure.getBoundingClientRect = anchor.getBoundingClientRect = () => new DOMRect(180, 100, 20, 20);
    act(() => {
      disclosure.open = true;
      disclosure.dispatchEvent(new Event("toggle"));
    });
    const panel = document.querySelector<HTMLElement>(".popover-surface")!;
    expect(card.contains(panel)).toBe(false);
    Object.defineProperty(panel, "offsetWidth", { value: 240 });
    panel.dispatchEvent(new Event(PLACE_POPOVER));
    const left = parseFloat(panel.style.left);
    expect(left + panel.offsetWidth).toBeLessThanOrEqual(pane.getBoundingClientRect().right);
    expect(left).toBeGreaterThanOrEqual(pane.getBoundingClientRect().left);
  } finally {
    act(() => root.unmount());
    pane.remove();
  }
});

it("keeps Escape for an open help, and gives it back to the page once closed", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    act(() => root.render(createElement(HelpTip, { label: "Voice help", children: "How voice works" })));
    const disclosure = host.querySelector("details")!;
    const press = () => subPageKeyAction({ key: "Escape", defaultPrevented: false, target: host.querySelector("summary") });
    const toggle = (open: boolean) => act(() => {
      disclosure.open = open;
      disclosure.dispatchEvent(new Event("toggle"));
    });
    expect(press()).toBe("back");
    toggle(true);
    expect(press()).toBeNull();
    const bubble = document.querySelector<HTMLElement>("[data-anchored-popover]")!;
    expect.soft(bubble.hasAttribute("tabindex")).toBe(true);
    bubble.focus();
    expect.soft(subPageKeyAction({ key: "Escape", defaultPrevented: false, target: document.activeElement })).toBeNull();
    // the key itself: taken by the help, before Settings hears it
    const key = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => { bubble.dispatchEvent(key); });
    expect(key.defaultPrevented).toBe(true);
    expect(disclosure.open).toBe(false);
    expect(document.activeElement === host.querySelector("summary")).toBe(true);
    toggle(false);
    expect(press()).toBe("back");
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});
