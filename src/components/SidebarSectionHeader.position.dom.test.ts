// @vitest-environment happy-dom
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { SidebarSectionHeader } from "./SidebarSectionHeader";

function Section() {
  const [collapsed, set] = useState(false);
  return createElement(SidebarSectionHeader, {
    name: "Orchard", collapsed, dragging: false, reorderable: false, onToggle: () => set(!collapsed),
  });
}

it("holds the heading when folding clamps the scroll position and releases space on scroll", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const list = document.createElement("div");
  list.style.overflowY = "auto";
  list.style.paddingBottom = "12px";
  document.body.append(list);
  const root = createRoot(list);
  try {
    await act(async () => root.render(createElement(Section)));
    const button = list.querySelector("button")!;
    const folded = () => button.getAttribute("aria-expanded") === "false";
    Object.defineProperties(list, {
      clientHeight: { value: 300 },
      scrollHeight: { get: () => (folded() ? 245 : 605) + parseFloat(list.style.paddingBottom) },
    });
    list.scrollTop = 180;
    vi.spyOn(button, "getBoundingClientRect").mockImplementation(() => {
      list.scrollTop = Math.max(0, Math.min(list.scrollTop, list.scrollHeight - list.clientHeight));
      return new DOMRect(0, 210 - list.scrollTop, 120, 30);
    });
    await act(async () => button.click());
    expect(button.getBoundingClientRect().top).toBe(30);
    list.scrollTop = 0;
    list.dispatchEvent(new Event("scroll"));
    expect(list.style.paddingBottom).toBe("12px");
  } finally {
    await act(async () => root.unmount());
    list.remove();
    vi.unstubAllGlobals();
  }
});
