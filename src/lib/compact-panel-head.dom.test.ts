// @vitest-environment happy-dom
// #10218: the head's words never run through the panel's round buttons: once
// the name has scrolled up to the top bar, a band goes behind them.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";

import { PanelHeadBand } from "@/components/PanelHeadBand";
import { useCompactPanelHead } from "./compact-panel-head";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("a docked panel's head band", () => {
  it("shows once the name reaches the bar, and not while it is below", () => {
    let panel!: ReturnType<typeof useCompactPanelHead>;
    function Panel() {
      panel = useCompactPanelHead();
      return createElement("div", null,
        createElement(PanelHeadBand, { shown: panel.covered }),
        createElement("div", { ref: panel.bodyRef, "data-body": "" },
          createElement("div", { "data-bot-name-title": "" }),
          createElement("div", { ref: panel.tabsRef })));
    }
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    act(() => root.render(createElement(Panel)));
    const body = host.querySelector<HTMLElement>("[data-body]")!;
    const name = host.querySelector<HTMLElement>("[data-bot-name-title]")!;
    Object.defineProperty(name, "offsetTop", { value: 160 });
    Object.defineProperty(panel.tabsRef.current!, "offsetTop", { value: 260 });
    const band = () => host.querySelector<HTMLElement>("[data-panel-head-band]")!;
    const scroll = (top: number) => act(() => { body.scrollTop = top; panel.onBodyScroll(); });

    scroll(80);
    expect(band().hasAttribute("data-shown")).toBe(false);
    scroll(120);
    expect(band().hasAttribute("data-shown")).toBe(true);
    expect(band().className).toContain("from-[var(--bot-panel-bg)]");
    expect(panel.compact).toBe(false);
    scroll(0);
    expect(band().hasAttribute("data-shown")).toBe(false);
    act(() => root.unmount());
    host.remove();
  });
});
