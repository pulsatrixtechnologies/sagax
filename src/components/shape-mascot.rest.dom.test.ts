// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { subscribeFrames } from "open-bot-avatar/dom";
import { ShapeMascot, type ShapeMascotProps } from "./ShapeMascot";
import { loadAllBakedStills } from "./shape-stills";
import { SHAPE_SKINS } from "../../shared/mascot-look";

vi.mock("open-bot-avatar/dom", async (original) => ({
  ...await original<typeof import("open-bot-avatar/dom")>(),
  subscribeFrames: vi.fn(() => () => {}),
}));
vi.mock("./shape-material", () => ({
  useShapeMaterial: (name: string) => name === "fluffy" ? { id: name } : null,
  ShapeCanvas: () => createElement("canvas", { id: "fluffy" }),
  ShapeMaterialStill: () => createElement("img"),
}));

const host = document.createElement("div");
let root: ReturnType<typeof createRoot>;
beforeEach(async () => {
  await loadAllBakedStills();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("IntersectionObserver", undefined);
  vi.stubGlobal("Path2D", class {});
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});
const draw = (props: Partial<ShapeMascotProps> = {}) => act(() => {
  root.render(createElement(ShapeMascot, { shape: "circle", color: "blue", size: 58, alive: true, animated: false, ...props }));
});

it("keeps the engine clock for idle gaze and irregular blinks", async () => {
  await draw();
  expect(subscribeFrames).toHaveBeenCalledOnce();
});
it("keeps full motion under system reduction and honors system mode", async () => {
  const query = window.matchMedia("(prefers-reduced-motion: reduce)");
  Object.defineProperty(query, "matches", { value: true });
  vi.spyOn(window, "matchMedia").mockReturnValue(query);
  await draw({ engineLook: { motion: "full" } });
  expect(subscribeFrames).toHaveBeenCalledOnce();
  await draw({ engineLook: { motion: "system" } });
  expect(host.querySelector("[data-shape-alive]")).toBeNull();
});
it("keeps tracking the same pointer after 500 ms", async () => {
  await draw();
  await act(() => { window.dispatchEvent(new Event("pointermove")); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 550)); });
  expect(host.querySelector("[data-shape-live]")).toBeTruthy();
});
it("paints seated flat frames without changing SVG geometry", async () => {
  await draw();
  expect(host.querySelector("canvas[data-shape-live]")).toBeTruthy();
  expect(host.querySelector("svg")).toBeNull();
  await draw({ agentState: "working" });
  expect(host.querySelector("svg[data-shape-live]")).toBeTruthy();
});
it("keeps the fluffy engine mounted across pointer motion", async () => {
  await draw({ engineLook: { material: "fluffy" } });
  const canvas = host.querySelector("#fluffy");
  expect(canvas).toBeTruthy();
  await act(() => { window.dispatchEvent(new Event("pointermove")); });
  expect(host.querySelector("#fluffy")).toBe(canvas);
});

// #10188: a filter around a bitmap that moves is blurred again on every frame
it("draws its own shadow while its bitmap moves, and takes the skin's filter otherwise", async () => {
  await draw();
  expect(host.querySelector(".shape-mascot[data-own-shadow] canvas[data-shape-live]")).toBeTruthy();
  // past the mascot's box, and never a reason for a list to scroll
  expect(host.querySelector("canvas[data-shape-shadow]")!.parentElement!.className).toContain("contain-layout");
  await draw({ agentState: "working" });
  expect(host.querySelector("[data-own-shadow]")).toBeNull();
  expect(host.querySelector("[data-shape-shadow]")).toBeNull();
  await draw({ alive: false });
  expect(host.querySelector("[data-own-shadow]")).toBeNull();
});

it.each(SHAPE_SKINS)("a shape in the %s skin moves over its own shadow in the sidebar", async (skin) => {
  await draw({ skin, animated: false });
  expect(host.querySelector(".shape-mascot[data-own-shadow] [data-shape-live]")).toBeTruthy();
  // under everything it draws
  expect(host.querySelector(".shape-mascot")!.firstElementChild!.firstElementChild).toBe(host.querySelector("[data-shape-shadow]"));
});
it("a premium skin's large look keeps the filter: its glow and particles move on their own", async () => {
  await draw({ skin: "galaxy", animated: true });
  expect(host.querySelector("[data-own-shadow]")).toBeNull();
});
