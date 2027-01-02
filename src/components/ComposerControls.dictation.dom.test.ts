// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { DictationChip } from "./ComposerControls";

it("lets search take Escape first when microphone permission arrives late", () => {
  const host = document.createElement("div");
  const search = document.createElement("input");
  document.body.append(host, search);
  const root = createRoot(host);
  const cancel = vi.fn();
  const escape = () => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", {
    key: "Escape", bubbles: true, cancelable: true,
  }));
  try {
    search.focus();
    act(() => root.render(createElement(DictationChip, {
      seconds: 1, levels: [], processing: false, onStop: vi.fn(), onCancel: cancel, onSend: vi.fn(),
    })));
    expect(document.activeElement === search).toBe(true);
    escape();
    expect(cancel).not.toHaveBeenCalled();
    search.remove();
    expect(document.activeElement === document.body).toBe(true);
    escape();
    expect(cancel).toHaveBeenCalledTimes(1);
  } finally {
    act(() => root.unmount());
    search.remove();
    host.remove();
  }
});
