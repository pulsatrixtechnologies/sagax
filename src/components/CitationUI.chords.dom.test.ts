// @vitest-environment happy-dom
// #8717: Cmd/Ctrl+L with words selected in a reply. Sagax's own chord quotes
// them into the message. The dots layout's list gives that chord to the
// browser's address, so there the selection stays and Quote keeps its
// button; every other layout quotes as before.
import { act, createElement, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { INTERFACE_LAYOUT_IDS, INTERFACE_LAYOUT_KEY, interfaceLayoutChoice, type InterfaceLayoutId } from "@/lib/interface-layout";
import { CitationSelectionToolbar } from "./CitationUI";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
let viewport: HTMLDivElement;
const onAdd = vi.fn();

async function selectAndPress(layout: InterfaceLayoutId) {
  interfaceLayoutChoice.set(layout);
  (window as unknown as { ogb?: unknown }).ogb = { platform: "darwin" };
  const ref = createRef<HTMLElement>();
  (ref as { current: HTMLElement }).current = viewport;
  await act(async () => { root.render(createElement(CitationSelectionToolbar, { viewportRef: ref, onAdd })); });
  const text = viewport.querySelector("[data-citation-source]")!.firstChild!;
  const range = document.createRange();
  range.setStart(text, 0);
  range.setEnd(text, 5);
  const rect = { left: 0, top: 0, bottom: 10, right: 10, width: 10, height: 10 };
  range.getClientRects = () => ({ length: 1, item: () => rect }) as never;
  range.getBoundingClientRect = () => rect as never;
  range.cloneRange = () => range;
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  await act(async () => { document.dispatchEvent(new Event("selectionchange")); });
  const event = new KeyboardEvent("keydown", { key: "l", metaKey: true, bubbles: true, cancelable: true });
  await act(async () => { document.body.dispatchEvent(event); });
  return event.defaultPrevented;
}

beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  viewport = document.body.appendChild(document.createElement("div"));
  viewport.innerHTML = '<div data-citation-source="m1" data-citation-owner-type="bot" data-citation-owner="atlas" data-citation-thread="t1">Hello from the reply</div>';
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  viewport.remove();
  window.getSelection()?.removeAllRanges();
  delete (window as unknown as { ogb?: unknown }).ogb;
  interfaceLayoutChoice.set("sagax");
  localStorage.removeItem(INTERFACE_LAYOUT_KEY);
  vi.clearAllMocks();
});

describe("Cmd+L on a selection", () => {
  it.each(INTERFACE_LAYOUT_IDS.filter((id) => id !== "dots"))("quotes it into the message in the %s layout", async (layout) => {
    expect(await selectAndPress(layout)).toBe(true);
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd.mock.calls[0]![0]).toMatchObject({ kind: "citation", quote: "Hello" });
  });

  it("is left to the browser's address in the dots layout, the Quote button still there", async () => {
    expect(await selectAndPress("dots")).toBe(false);
    expect(onAdd).not.toHaveBeenCalled();
    expect(document.body.querySelector("[data-citation-toolbar], [role=toolbar], button")).not.toBeNull();
  });
});
