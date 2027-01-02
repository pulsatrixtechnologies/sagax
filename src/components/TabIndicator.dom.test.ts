// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { TabIndicator, TabIndicatorGroup } from "./TabIndicator";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("reads no box on first display but still measures both ends of a tab change", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const read = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 0, 80, 20));
  const select = (key: string) => act(async () => {
    root.render(createElement(TabIndicatorGroup, { children: createElement(TabIndicator, { key }) }));
  });
  try {
    await select("first");
    expect(read).not.toHaveBeenCalled();
    await select("second");
    expect(read).toHaveBeenCalledTimes(2);
  } finally {
    act(() => root.unmount());
    read.mockRestore();
    host.remove();
  }
});
