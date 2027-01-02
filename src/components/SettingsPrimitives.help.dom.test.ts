// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { PLACE_POPOVER } from "./AnchoredPopover";
import { HelpTip } from "./SettingsPrimitives";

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
