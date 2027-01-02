// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getUiLayout, resetUiLayoutStoreForTests } from "@/lib/ui-layout/preference";
import { MascotHoverRows } from "./MascotHoverRows";

let host: HTMLElement;
let root: Root;
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value), removeItem: (key: string) => data.delete(key) });
  resetUiLayoutStoreForTests();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(createElement(MascotHoverRows)));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  resetUiLayoutStoreForTests();
  vi.unstubAllGlobals();
});

it("hides and shows the mascot's field and its count, one by one (#11704)", async () => {
  const switches = [...host.querySelectorAll<HTMLElement>("[role=switch]")];
  expect(switches.map((control) => control.getAttribute("aria-label"))).toEqual(["Message field under the pointer", "Count of waiting requests on the mascot"]);
  expect(getUiLayout().zones.mascotHover.hidden).toEqual([]);
  await act(async () => switches[1]!.click());
  expect(getUiLayout().zones.mascotHover.hidden).toEqual(["badge"]);
  await act(async () => host.querySelectorAll<HTMLElement>("[role=switch]")[1]!.click());
  expect(getUiLayout().zones.mascotHover.hidden).toEqual([]);
});
