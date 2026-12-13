// @vitest-environment happy-dom
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { expect, it, vi } from "vitest";
import { ComposerAttachments } from "./ComposerAttachments";

it("routes a file through the overlay to the split leaf under the pointer", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const pending = [vi.fn(), vi.fn()];
  try {
    flushSync(() => root.render(pending.map((onPendingChange, i) => (
      createElement("div", { key: i, "data-split-leaf": i }, createElement(ComposerAttachments, {
        items: [], notice: null, onAdd: vi.fn(), onNotice: vi.fn(), onRemove: vi.fn(),
        onChangeCitation: vi.fn(), onDisplayInChatBox: vi.fn(), uploadImage: async () => null, uploadFile: async () => null, onPendingChange,
      }))
    ))));
    Array.from(host.children).forEach((leaf, i) => {
      vi.spyOn(leaf, "getBoundingClientRect").mockReturnValue(new DOMRect(i * 350, 0, 350, 600));
    });
    const drop = new MouseEvent("drop", { clientX: 480, clientY: 170, cancelable: true });
    Object.defineProperty(drop, "dataTransfer", { value: { types: ["Files"], files: [new File(["note"], "leaf.txt")] } });
    window.dispatchEvent(drop);
    expect(pending[0]).not.toHaveBeenCalled();
    expect(pending[1]).toHaveBeenCalledWith(true);
    expect(drop.defaultPrevented).toBe(true);
  } finally {
    root.unmount();
    host.remove();
  }
});
