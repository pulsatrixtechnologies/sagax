// @vitest-environment happy-dom
import { flushSync } from "react-dom";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ApiKeyRow } from "./ApiKeys";

const write = vi.hoisted(() => vi.fn(() => new Promise(() => {})));
vi.mock("@/state/store", () => ({ api: write, useStore: () => ({ state: {}, dispatch: vi.fn() }) }));

it("leaves confirmation to the input method and saves on the next plain Enter", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    flushSync(() => root.render(createElement(ApiKeyRow, { section: "box" })));
    const field = host.querySelector("input")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "sampledraft");
    flushSync(() => field.dispatchEvent(new Event("input", { bubbles: true })));
    for (const composition of [{ isComposing: true }, { keyCode: 229 }, {}]) {
      const event = new KeyboardEvent("keydown", { bubbles: true, key: "Enter" });
      Object.defineProperties(event, Object.getOwnPropertyDescriptors(composition));
      field.dispatchEvent(event);
      expect(write).toHaveBeenCalledTimes(Object.keys(composition).length ? 0 : 1);
    }
  } finally {
    root.unmount();
    host.remove();
  }
});
