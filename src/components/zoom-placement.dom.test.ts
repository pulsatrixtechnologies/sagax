// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { AnchoredMenu } from "./AnchoredMenu";
import { useAnchoredPopover } from "@/hooks/use-anchored-popover";
import { DiagramViewer } from "./DiagramViewer";
import { ModeMenuLevel } from "./ModeMenuLevel";
import { useMenuInWindow } from "./menu-look";

const zoom = 1.25;
const anchor = document.createElement("button");
anchor.id = "zoom-trigger";
const popup = document.createElement("div");
const root = () => createRoot(document.createElement("div"));

afterEach(() => {
  anchor.remove();
  vi.restoreAllMocks();
});

it.each(["message", "routine", "model"])("keeps the %s panel by the bottom right trigger at Extra large", kind => {
  const tree = root();
  document.body.append(anchor);
  const x = window.innerWidth - 50;
  const y = window.innerHeight - 50;
  anchor.getBoundingClientRect = () => new DOMRect(x, y, 30, 30);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(200);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(120);
  function Message() {
    useAnchoredPopover(true, { current: anchor }, { current: popup }, { prefer: "above", align: "end" });
    return null;
  }
  function Routine() {
    useMenuInWindow({ current: popup }, { left: x, top: y });
    return null;
  }
  try {
    flushSync(() => tree.render(kind === "model" ? createElement(ModeMenuLevel, {
      level: "models", anchor: "#zoom-trigger", label: "Models", focus: false,
      onKeyDown: vi.fn(), onPointerEnter: vi.fn(), children: "Demo",
    }) : createElement(kind === "message" ? Message : Routine)));
    const panel = kind === "model" ? document.querySelector<HTMLElement>("[data-mode-level]")! : popup;
    Object.defineProperty(panel, "currentCSSZoom", { configurable: true, value: zoom });
    window.dispatchEvent(new Event("resize"));
    const right = (parseFloat(panel.style.left) + 200) * zoom;
    const bottom = (parseFloat(panel.style.top) + 120) * zoom;
    expect(right).toBeLessThanOrEqual(window.innerWidth);
    expect(bottom).toBeLessThanOrEqual(window.innerHeight);
    expect(right).toBeGreaterThan(x - 16);
    expect(bottom).toBeGreaterThan(y - 16);
  } finally {
    tree.unmount();
  }
});

it("keeps an anchored menu by the bottom right trigger at Extra large", () => {
  const tree = root();
  document.body.append(anchor);
  const x = window.innerWidth - 50;
  const y = window.innerHeight - 50;
  anchor.getBoundingClientRect = () => new DOMRect(x, y, 30, 30);
  const menuRef = { current: null as HTMLDivElement | null };
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200 * zoom, 120 * zoom));
  const had = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "currentCSSZoom");
  Object.defineProperty(HTMLElement.prototype, "currentCSSZoom", { configurable: true, value: zoom });
  try {
    flushSync(() => tree.render(createElement(AnchoredMenu, { anchor: { current: anchor }, menuRef, children: "Demo" })));
    const menu = menuRef.current!;
    const right = (parseFloat(menu.style.left) + 200) * zoom;
    const bottom = (parseFloat(menu.style.top) + 120) * zoom;
    expect(right).toBeLessThanOrEqual(window.innerWidth);
    expect(right).toBeGreaterThan(x);
    expect(bottom).toBeLessThanOrEqual(window.innerHeight);
  } finally {
    tree.unmount();
    if (had) Object.defineProperty(HTMLElement.prototype, "currentCSSZoom", had);
    else delete (HTMLElement.prototype as { currentCSSZoom?: number }).currentCSSZoom;
  }
});

it("fits a diagram around the stage centre in layout pixels", () => {
  const tree = root();
  try {
    flushSync(() => tree.render(createElement(DiagramViewer, {
      svg: '<svg viewBox="0 0 200 100"></svg>', code: "", onClose: vi.fn(), returnFocus: null,
    })));
    const drawing = document.querySelector<HTMLElement>("[data-diagram-content]")!;
    const stage = drawing.parentElement!;
    Object.defineProperty(stage, "currentCSSZoom", { value: zoom });
    stage.getBoundingClientRect = () => new DOMRect(0, 0, 750, 500);
    flushSync(() => stage.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
    expect(drawing.style.transform).toBe("translate(100px, 100px) scale(2)");
  } finally {
    tree.unmount();
  }
});
