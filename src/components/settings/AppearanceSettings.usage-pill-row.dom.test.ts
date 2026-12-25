// @vitest-environment happy-dom
// Settings > Appearance, the usage pill placement row. On a narrow sheet the
// label must keep a readable line and the menu must sit under it, inside the
// sheet. Wide sheets keep the label on the left and the menu on the right.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@/state/store", () => ({ api: vi.fn() }));

import { UsagePillRows } from "./AppearanceSettings";

let root: Root;
let container: HTMLDivElement;

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

it("places the usage pill menu under its label when the row is narrow", () => {
  localStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(createElement(UsagePillRows)));
  const row = container.querySelector<HTMLElement>('[data-settings-row="usagePillPlacement"]');
  expect(row).toBeTruthy();
  // The row is its own container. Narrow: a column. From 28rem: a row.
  expect(row!.className).toContain("@container");
  const line = row!.querySelector<HTMLElement>(":scope > div");
  expect(line).toBeTruthy();
  expect(line!.className).toContain("flex-col");
  expect(line!.className).toContain("@min-[28rem]:flex-row");
  const control = line!.lastElementChild as HTMLElement;
  expect(control.className).toContain("max-w-full");
  expect(row!.querySelector("[data-pill-select]")).toBeTruthy();
});
