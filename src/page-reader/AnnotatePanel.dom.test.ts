// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { AnnotatePanel } from "./AnnotatePanel";
import { ANNOTATE_SELECT_MESSAGE } from "../../shared/page-threads";
import type { ReaderBoot } from "../../shared/page-reader";

const readerApi = vi.hoisted(() => vi.fn());
vi.mock("./api", () => ({ readerApi }));

it("leaves comment submission and dismissal to the reader after composition", async () => {
  readerApi.mockResolvedValue({ threads: [] });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const frame = document.body.appendChild(document.createElement("iframe"));
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => root.render(createElement(AnnotatePanel, {
      boot: { lang: "en" } as ReaderBoot, pageId: "clouds", frame, onClose: vi.fn(),
    })));
    const anchor = { kind: "text", quote: "rain", prefix: "", suffix: "", path: "body", tag: "p" };
    act(() => { window.dispatchEvent(new MessageEvent("message", {
      data: { v: 1, type: ANNOTATE_SELECT_MESSAGE, anchor }, source: frame.contentWindow,
    })); });
    const field = document.querySelector<HTMLTextAreaElement>("[data-reader-draft] textarea")!;
    const enter = new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, isComposing: true, bubbles: true, cancelable: true });
    act(() => { field.dispatchEvent(enter); });
    expect.soft(enter.defaultPrevented).toBe(false);
    act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 229, bubbles: true })); });
    expect(field.isConnected).toBe(true);
    act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(field.isConnected).toBe(false);
  } finally {
    act(() => root.unmount());
    frame.remove();
    vi.unstubAllGlobals();
  }
});

it("sends a thread reply only on Enter after input method confirmation", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  readerApi.mockReset().mockResolvedValue({ threads: [{
    id: "rain", by: "reader", at: Date.now(), replies: [], text: "Clouds",
    anchor: { kind: "text", quote: "rain", prefix: "", suffix: "", path: "body", tag: "p" },
  }] });
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => root.render(createElement(AnnotatePanel, {
      boot: { lang: "en" } as ReaderBoot, pageId: "clouds", frame: null, onClose: vi.fn(),
    })));
    const input = document.querySelector<HTMLInputElement>("[data-thread] input")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Rain");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    readerApi.mockClear();
    const enter = (init: KeyboardEventInit) => act(async () => {
      const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init });
      // happy-dom needs the browser's implicit form submission simulated.
      if (input.dispatchEvent(event)) input.form!.requestSubmit();
    });
    await enter({ isComposing: true });
    await enter({ keyCode: 229 });
    expect(readerApi).not.toHaveBeenCalled();
    expect(input.value).toBe("Rain");
    await enter({});
    expect(readerApi).toHaveBeenCalledExactlyOnceWith("/api/pages/clouds/threads/rain/replies", {
      method: "POST", body: { text: "Rain" },
    });
    expect(input.value).toBe("");
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
