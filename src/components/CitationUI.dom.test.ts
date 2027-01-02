// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { CitationBadge } from "./CitationUI";
import type { CitationAttachment } from "@/lib/citations";

it("keeps citation details inside the viewport at extra large text size", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    const citation = { quote: "Clouds" } as CitationAttachment;
    act(() => root.render(createElement(CitationBadge, { citation })));
    const trigger = host.querySelector("button")!;
    trigger.getBoundingClientRect = () => new DOMRect(300, 640, 60, 30);
    act(() => trigger.click());
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    Object.defineProperty(dialog, "currentCSSZoom", { value: 1.25 });
    dialog.getBoundingClientRect = () => new DOMRect(0, 0, 370, 150);
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 720);
    window.dispatchEvent(new Event("resize"));
    expect(parseFloat(dialog.style.left) * 1.25 + 370).toBeLessThanOrEqual(382);
    expect(parseFloat(dialog.style.top) * 1.25 + 150).toBeLessThanOrEqual(712);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("lets the input method dismiss its own candidate list without losing the comment", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    const citation = { quote: "Clouds", comment: "Rain" } as CitationAttachment;
    act(() => root.render(createElement(CitationBadge, { citation, onChange: vi.fn() })));
    act(() => host.querySelector("button")!.click());
    act(() => document.body.querySelector<HTMLButtonElement>('[role="dialog"] button')!.click());
    const field = document.querySelector("textarea")!;
    const escape = (keyCode: number) => {
      act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode, bubbles: true })); });
    };
    escape(229);
    expect(field.isConnected).toBe(true);
    escape(27);
    expect(field.isConnected).toBe(false);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
