// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { AnchoredPopover, PLACE_POPOVER } from "./AnchoredPopover";

it.each([1, 1.1, 1.25])("keeps an anchored dialog inside the viewport at zoom %s", zoom => {
  const root = createRoot(document.createElement("div"));
  const anchor = document.createElement("button");
  anchor.getBoundingClientRect = () => new DOMRect(window.innerWidth - 60, 100, 32, 32);
  const popoverRef = { current: null as HTMLElement | null };
  try {
    flushSync(() => root.render(createElement(AnchoredPopover, {
      anchorRef: { current: anchor }, popoverRef, role: "dialog", children: "Demo",
    })));
    const panel = popoverRef.current!;
    Object.defineProperties(panel, {
      currentCSSZoom: { value: zoom },
      offsetWidth: { value: 280 },
      offsetHeight: { value: 900 },
    });
    panel.dispatchEvent(new Event(PLACE_POPOVER));
    const top = parseFloat(panel.style.top) * zoom;
    const right = (parseFloat(panel.style.left) + panel.offsetWidth) * zoom;
    expect(right).toBeLessThanOrEqual(window.innerWidth);
    expect(top).toBeGreaterThanOrEqual(anchor.getBoundingClientRect().bottom);
    expect(top + parseFloat(panel.style.maxHeight) * zoom).toBeLessThanOrEqual(window.innerHeight);
  } finally {
    root.unmount();
  }
});
