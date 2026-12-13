// @vitest-environment happy-dom
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { expect, it } from "vitest";
import { useAnchoredPopover } from "./use-anchored-popover";

it("places a message menu above the anchor when it would cover this transcript's dock", () => {
  const host = document.body.appendChild(document.createElement("div"));
  host.innerHTML = '<div data-transcript-viewport><button></button></div><div data-composer-dock></div>';
  const anchor = host.querySelector("button")!;
  const dock = host.lastElementChild!;
  const popup = document.createElement("div");
  const root = createRoot(popup);
  anchor.getBoundingClientRect = () => new DOMRect(40, 310, 55, 25);
  dock.getBoundingClientRect = () => new DOMRect(0, 380, 650, 240);
  Object.defineProperty(popup, "scrollHeight", { value: 150 });
  function Fixture() {
    useAnchoredPopover(true, { current: anchor }, { current: popup }, { prefer: "below", align: "end" });
    return null;
  }
  try {
    flushSync(() => root.render(createElement(Fixture)));
    expect(popup.dataset.side).toBe("above");
    dock.getBoundingClientRect = () => new DOMRect();
    window.dispatchEvent(new Event("resize"));
    expect(popup.dataset.side).toBe("below");
  } finally {
    root.unmount();
    host.remove();
  }
});
