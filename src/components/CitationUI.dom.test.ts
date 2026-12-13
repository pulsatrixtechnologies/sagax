// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { CitationBadge } from "./CitationUI";
import type { CitationAttachment } from "@/lib/citations";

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
