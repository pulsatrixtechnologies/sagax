// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { CodeBlock } from "./CodeBlock";

it("tracks the streaming line until the person chooses whether to wrap", () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const draw = (code: string) => act(() => { root.render(createElement(CodeBlock, { code, lang: "text" })); });
  const wrapped = () => host.querySelector(".code-fence")?.classList.contains("is-wrap");
  const toggle = () => act(() => { host.querySelector<HTMLButtonElement>("button[aria-pressed]")!.click(); });
  const long = "x".repeat(81);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  try {
    draw(long.slice(1));
    expect(wrapped()).toBe(false);
    draw(long);
    expect(wrapped()).toBe(true);
    draw(long + "\ny");
    expect(wrapped()).toBe(false);
    toggle();
    draw(long + "\nyz");
    expect(wrapped()).toBe(true);
    toggle();
    draw(long);
    expect(wrapped()).toBe(false);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
