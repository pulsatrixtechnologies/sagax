// @vitest-environment happy-dom
// A classic bar narrows the field while a draft is long enough to scroll.
// Shrinking that draft used to restore the textarea and leave the bar's width
// on the mirror, so the highlight wrapped before the caret. Both update paths
// clear that pad and do not read the box. A later width change measures the
// bar again. The first observation is the mount size, which the layout effect
// already handled, so it is not a second read.
import { createElement, createRef, type RefObject } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MentionTextarea } from "./MentionTextarea";

const LONG = "a".repeat(120);

let host: HTMLDivElement;
let root: Root;
const inputRef: RefObject<HTMLTextAreaElement | null> = createRef();
let offsetWidth: ReturnType<typeof vi.spyOn>;
let clientWidth: ReturnType<typeof vi.spyOn>;
let bar = 0;

type Observed = { cb: ResizeObserverCallback };
const observed: Observed[] = [];

class RecordingResizeObserver {
  cb: ResizeObserverCallback;
  constructor(cb: ResizeObserverCallback) {
    this.cb = cb;
    observed.push(this);
  }
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  bar = 0;
  observed.length = 0;
  offsetWidth = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(200);
  clientWidth = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => 200 - bar);
  vi.stubGlobal("ResizeObserver", RecordingResizeObserver);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  offsetWidth.mockRestore();
  clientWidth.mockRestore();
  vi.unstubAllGlobals();
});

function paint(value: string) {
  act(() => {
    root.render(createElement(MentionTextarea, {
      inputRef,
      peers: [],
      value,
    }));
  });
}

function mirror(): HTMLElement {
  const node = host.querySelector<HTMLElement>(".mention-editor-mirror");
  if (!node) throw new Error("missing mirror");
  return node;
}

function frames(count: number) {
  return act(async () => {
    for (let i = 0; i < count; i += 1) {
      await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    }
  });
}

function type(value: string) {
  const input = inputRef.current;
  if (!input) throw new Error("missing field");
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  if (!setValue) throw new Error("missing value setter");
  setValue.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function resizeTo(width: number) {
  for (const entry of observed) {
    entry.cb([{ contentRect: { width, height: 40 } } as ResizeObserverEntry], entry as unknown as ResizeObserver);
  }
}

it("clears the classic-bar gutter when a saved draft becomes short", () => {
  bar = 15;
  paint(LONG);
  expect(mirror().style.getPropertyValue("--mention-bar-end")).toBe("15px");
  const reads = offsetWidth.mock.calls.length;
  bar = 0;
  paint("hi");
  expect(mirror().style.getPropertyValue("--mention-bar-end")).toBe("0px");
  expect(mirror().style.getPropertyValue("--mention-bar-start")).toBe("0px");
  // The short restore clears the pad left by the long draft and does not
  // measure the box again.
  expect(offsetWidth.mock.calls.length).toBe(reads);
});

it("clears the gutter when keys shrink a long draft and a short key does not read the box", async () => {
  bar = 15;
  paint(LONG);
  expect(mirror().style.getPropertyValue("--mention-bar-end")).toBe("15px");
  offsetWidth.mockClear();
  clientWidth.mockClear();
  bar = 0;
  type("hi");
  await frames(2);
  expect(mirror().style.getPropertyValue("--mention-bar-end")).toBe("0px");
  expect(offsetWidth).not.toHaveBeenCalled();
  expect(clientWidth).not.toHaveBeenCalled();
  type("h");
  await frames(2);
  expect(offsetWidth).not.toHaveBeenCalled();
  expect(clientWidth).not.toHaveBeenCalled();
});

it("keeps the classic bar when 118 characters still overflow a narrow field", async () => {
  // Reason: shrinking from 128 to 118 wide characters with no newline left the
  // 16 px bar on the textarea and cleared the mirror, because 118 is under the
  // wide-field guess. The gutter follows the measured bar.
  bar = 16;
  paint("W".repeat(128));
  expect(mirror().style.getPropertyValue("--mention-bar-end")).toBe("16px");
  offsetWidth.mockClear();
  clientWidth.mockClear();
  type("W".repeat(118));
  await frames(2);
  expect(mirror().style.getPropertyValue("--mention-bar-end")).toBe("16px");
  expect(offsetWidth).toHaveBeenCalled();
});

it("pads a narrow field from the measured bar before 120 characters", async () => {
  // Reason: typing in a 160 px field overflows without a newline and without
  // reaching 120 characters. The old guess left the mirror pad at 0 while the
  // textarea kept its classic bar.
  bar = 16;
  paint("");
  offsetWidth.mockClear();
  clientWidth.mockClear();
  type("W".repeat(118));
  await frames(2);
  expect(mirror().style.getPropertyValue("--mention-bar-end")).toBe("16px");
  expect(offsetWidth).toHaveBeenCalled();
});

it("measures the bar on a width change under 120 characters", () => {
  // Reason: narrowing the field can show the classic bar with no key. A draft
  // under 120 characters used to clear the pad instead of measuring.
  bar = 0;
  paint("W".repeat(118));
  expect(mirror().style.getPropertyValue("--mention-bar-end")).toBe("0px");
  offsetWidth.mockClear();
  bar = 16;
  resizeTo(400);
  expect(offsetWidth).not.toHaveBeenCalled();
  resizeTo(160);
  expect(mirror().style.getPropertyValue("--mention-bar-end")).toBe("16px");
  expect(offsetWidth).toHaveBeenCalled();
});

it("does not read computed style again while a long draft only grows", async () => {
  bar = 15;
  paint(LONG);
  const reads = vi.spyOn(globalThis, "getComputedStyle");
  type(`${LONG}bb`);
  await frames(2);
  type(`${LONG}bbb`);
  await frames(2);
  expect(reads).not.toHaveBeenCalled();
  reads.mockRestore();
});

it("measures the classic bar again when the field width changes", () => {
  bar = 15;
  paint(LONG);
  expect(mirror().style.getPropertyValue("--mention-bar-end")).toBe("15px");
  offsetWidth.mockClear();
  resizeTo(200);
  expect(mirror().style.getPropertyValue("--mention-bar-end")).toBe("15px");
  expect(offsetWidth).not.toHaveBeenCalled();
  bar = 17;
  resizeTo(183);
  expect(mirror().style.getPropertyValue("--mention-bar-end")).toBe("17px");
  expect(offsetWidth).toHaveBeenCalled();
});
