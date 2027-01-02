// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { GamertagButton } from "./SidebarProfileMenu";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("positions the points at the first resize delivery without measuring during a layout switch", async () => {
  let deliver!: () => void;
  const disconnect = vi.fn();
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { deliver = callback; }
    observe() {}
    disconnect = disconnect;
  });
  const foot = document.body.appendChild(document.createElement("div"));
  const slot = foot.appendChild(document.createElement("span"));
  const root = createRoot(foot.appendChild(document.createElement("div")));
  const read = vi.spyOn(slot, "getBoundingClientRect").mockReturnValue(new DOMRect(50, 210, 62, 18));
  foot.getBoundingClientRect = () => new DOMRect(10, 180, 220, 60);
  const open = vi.fn();
  try {
    await act(async () => root.render(createElement(GamertagButton, {
      slot, root: foot, size: 12, label: "Points", points: "42", onOpen: open,
    })));
    expect(read).not.toHaveBeenCalled();
    deliver();
    const button = foot.querySelector<HTMLButtonElement>("[data-gamertag-open]")!;
    expect([button.style.left, button.style.top, button.style.width, button.style.height]).toEqual(["40px", "30px", "62px", "18px"]);
    expect(button.style.visibility).not.toBe("hidden");
    button.click();
    expect(open).toHaveBeenCalledOnce();
    read.mockReturnValue(new DOMRect(60, 200, 62, 18));
    deliver();
    expect(button.style.left).toBe("50px");
  } finally {
    act(() => root.unmount());
    foot.remove();
    vi.unstubAllGlobals();
  }
  expect(disconnect).toHaveBeenCalledOnce();
});
