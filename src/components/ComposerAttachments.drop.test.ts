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

it.each(["side-thread", "activity-conversation", "wizard-conversation", "coding-status"])(
  "routes through the main drag veil to the visible data-%s surface",
  (surface) => {
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    const main = vi.fn();
    const visible = vi.fn();
    const composer = (onPendingChange: (pending: boolean) => void) => createElement(ComposerAttachments, {
      items: [], notice: null, onAdd: vi.fn(), onNotice: vi.fn(), onRemove: vi.fn(),
      onChangeCitation: vi.fn(), onDisplayInChatBox: vi.fn(), uploadImage: async () => null,
      uploadFile: async () => null, onPendingChange,
    });
    const panel = createElement("section", { [`data-${surface}`]: "active" }, createElement("p"), composer(visible));
    const coding = surface === "coding-status";
    const transfer = { types: ["Files"], files: [new File(["note"], "note.txt")] };
    const previous = Object.getOwnPropertyDescriptor(document, "elementsFromPoint");
    try {
      flushSync(() => root.render(createElement("div", null,
        createElement("div", { "data-split-leaf": "main" }, composer(main), coding && panel),
        !coding && panel,
      )));
      const leaf = host.querySelector("[data-split-leaf]")!;
      leaf.getBoundingClientRect = () => new DOMRect(0, 0, 700, 600);
      flushSync(() => window.dispatchEvent(Object.assign(new Event("dragenter"), { dataTransfer: transfer })));
      const veilText = leaf.querySelector("[data-drop-composer]")!.nextElementSibling!.firstElementChild!;
      const hit = host.querySelector("p")!;
      Object.defineProperty(document, "elementsFromPoint", {
        configurable: true, value: () => [veilText, veilText.parentElement, hit, hit.parentElement, leaf],
      });
      const drop = new MouseEvent("drop", { clientX: 480, clientY: 170, cancelable: true, bubbles: true });
      veilText.dispatchEvent(Object.assign(drop, { dataTransfer: transfer }));
      expect(visible).toHaveBeenCalledWith(true);
      expect(main).not.toHaveBeenCalled();
      expect(drop.defaultPrevented).toBe(true);
    } finally {
      if (previous) Object.defineProperty(document, "elementsFromPoint", previous);
      else Reflect.deleteProperty(document, "elementsFromPoint");
      root.unmount();
      host.remove();
    }
  },
);

it("uploads items-only drops and reports unreadable file items", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const uploadFile = vi.fn(async () => "handled" as const);
  const onNotice = vi.fn();
  const file = new File(["note"], "note.txt");
  try {
    flushSync(() => root.render(createElement(ComposerAttachments, {
      items: [], notice: null, onAdd: vi.fn(), onNotice, onRemove: vi.fn(),
      onChangeCitation: vi.fn(), onDisplayInChatBox: vi.fn(), uploadImage: async () => null, uploadFile,
    })));
    const drop = (value: File | null) => window.dispatchEvent(Object.assign(new Event("drop"), {
      dataTransfer: { types: ["Files"], files: [], items: [{ kind: "file", getAsFile: () => value }] },
    }));
    drop(file);
    await vi.waitFor(() => expect(uploadFile.mock.calls[0]?.at(0)).toBe(file));
    drop(null);
    await vi.waitFor(() => expect(onNotice).toHaveBeenCalledWith(expect.any(String)));
  } finally {
    root.unmount();
    host.remove();
  }
});

it("marks the message box that would take the dragged file, until the file leaves", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const transfer = { types: ["Files"], files: [] };
  const drag = (type: string, clientX = 480) =>
    flushSync(() => window.dispatchEvent(Object.assign(new MouseEvent(type, { clientX, clientY: 170, cancelable: true }), { dataTransfer: transfer })));
  const marked = () => Array.from(host.children).map((leaf) => leaf.querySelector("[data-drop-taking]") !== null);
  try {
    flushSync(() => root.render([0, 1].map((i) => (
      createElement("div", { key: i, "data-split-leaf": i }, createElement(ComposerAttachments, {
        items: [], notice: null, onAdd: vi.fn(), onNotice: vi.fn(), onRemove: vi.fn(),
        onChangeCitation: vi.fn(), onDisplayInChatBox: vi.fn(), uploadImage: async () => null,
      }))
    ))));
    Array.from(host.children).forEach((leaf, i) => {
      vi.spyOn(leaf, "getBoundingClientRect").mockReturnValue(new DOMRect(i * 350, 0, 350, 600));
    });
    drag("dragenter");
    drag("dragover", 480);
    expect(marked()).toEqual([false, true]);
    expect(host.querySelector("[data-drop-veil]")!.classList).toContain("animate-card-fade-in");
    drag("dragover", 100);
    expect(marked()).toEqual([true, false]);
    drag("dragleave");
    expect(marked()).toEqual([false, false]);
  } finally {
    root.unmount();
    host.remove();
  }
});
