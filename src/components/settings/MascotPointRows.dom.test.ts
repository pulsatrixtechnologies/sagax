// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { defaultUiLayout, resetUiLayoutStoreForTests, setUiLayout } from "@/lib/ui-layout/preference";
import { hideInZone } from "@/lib/ui-layout/draft";
import { canHide, specOf } from "../ui-customize/movable-elements";
import { MascotPointRows } from "./MascotPointRows";

const mode = vi.hoisted(() => ({ active: false, draft: null as unknown }));
vi.mock("../ui-customize/UiCustomizeMode", async (original) => {
  const real = await original<typeof import("../ui-customize/UiCustomizeMode")>();
  return { ...real, useUiCustomize: () => ({ ...real.useUiCustomize(), ...mode }) };
});
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  resetUiLayoutStoreForTests();
  setUiLayout(defaultUiLayout());
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  Object.assign(mode, { active: false, draft: null });
});
const switches = () => [...host.querySelectorAll<HTMLElement>('[role="switch"]')];
const read = () => switches().map((one) => [one.getAttribute("aria-label"), one.getAttribute("aria-checked")]);

it("hides and shows each piece of point and chat, and a hidden one keeps its row", () => {
  act(() => root.render(createElement(MascotPointRows)));
  const names = ["Point and chat in its menu", "Mascot beside the pointer", "App and window under the pointer", "Window title on what you picked"];
  expect(read()).toEqual(names.map((name) => [name, "true"]));
  act(() => switches()[1]!.click());
  expect(read()).toEqual([[names[0], "true"], [names[1], "false"], [names[2], "true"], [names[3], "true"]]);
  act(() => switches()[1]!.click());
  expect(read()).toEqual(names.map((name) => [name, "true"]));
});

it("in Customize, each piece is an element of its zone that can be hidden", () => {
  Object.assign(mode, { active: true, draft: hideInZone(defaultUiLayout(), "mascotPoint", "label") });
  act(() => root.render(createElement(MascotPointRows)));
  expect([...host.querySelectorAll('[data-ui-zone="mascotPoint"]')].map((node) => node.getAttribute("data-ui-movable"))).toEqual(["menu", "mascot", "window"]);
  const set = [...host.querySelectorAll("[data-ui-edit]")].map(specOf);
  expect(set.map((spec) => [spec?.id, canHide(spec!)])).toEqual([["menu", true], ["mascot", true], ["window", true]]);
});
