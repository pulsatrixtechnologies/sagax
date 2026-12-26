// @vitest-environment happy-dom
import { act, createElement, type ComponentType } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BunbuMascot } from "./BunbuMascot";
import { CrabMascot } from "./CrabMascot";
import { FrogMascot } from "./FrogMascot";
import { GrumpMascot } from "./GrumpMascot";
import { OgreMascot } from "./OgreMascot";
import { ShibaMascot } from "./ShibaMascot";
import { STILL_SHADOW_MAX } from "./mascot-still-shadow";

type Mascot = ComponentType<{ color: string; size?: number; animated?: boolean; mood?: "idle" | "listening" }>;
const CHARACTERS: [string, Mascot][] = [["bunbu-body", BunbuMascot], ["shiba-whole", ShibaMascot], ["grump-whole", GrumpMascot], ["ogre-whole", OgreMascot], ["frog-whole", FrogMascot], ["crab-whole", CrabMascot]] as [string, Mascot][];

let host: HTMLElement;
let root: Root;
let stills: string[] = [];
/** Custom properties as a browser inherits them. */
function inheritCustomProperties() {
  const real = window.getComputedStyle.bind(window);
  vi.stubGlobal("getComputedStyle", (element: HTMLElement) => {
    const style = real(element);
    return {
      opacity: "1",
      overflow: element.style?.overflow || "visible",
      getPropertyValue(name: string) {
        for (let at: HTMLElement | null = element; at && name.startsWith("--"); at = at.parentElement) if (at.style?.getPropertyValue(name)) return at.style.getPropertyValue(name);
        return style.getPropertyValue(name);
      },
    };
  });
}

beforeEach(() => {
  inheritCustomProperties();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  stills = [];
  vi.stubGlobal("Image", class {
    src = "";
    decode() { stills.push(decodeURIComponent(this.src)); return Promise.resolve(); }
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ resetTransform() {}, drawImage() {} } as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,shadow");
  host = document.body.appendChild(document.createElement("div"));
  skin("drop-shadow(0 0 1px black)");
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const skin = (filter: string) => host.style.setProperty("--mascot-filter", filter);
const show = (mascot: Mascot, props: { size?: number; animated?: boolean; mood?: "idle" | "listening" } = {}) =>
  act(async () => { root.render(createElement(mascot, { color: "blue", size: 40, ...props })); await new Promise((done) => setTimeout(done, 0)); });
const own = () => host.querySelector("[data-own-shadow]");

it.each(CHARACTERS)("%s breathes over one still picture of its shadow", async (group, mascot) => {
  await show(mascot);
  expect(own()).toBeTruthy();
  // in the group that breathes, under everything it draws
  const picture = host.querySelector(`.${group} > image`)!;
  expect(picture.previousElementSibling).toBeNull();
  expect(picture.getAttribute("href")).toBe("data:image/png;base64,shadow");
  expect(stills).toHaveLength(1);
  await show(mascot);
  expect(stills).toHaveLength(1);
});

it("gives the skin's filter back as soon as the outline may change", async () => {
  await show(BunbuMascot as Mascot);
  await show(BunbuMascot as Mascot, { mood: "listening" });
  expect(own()).toBeNull();
  expect(host.querySelector("image")).toBeNull();
});

it("casts again when the skin changes its shadow, and only then", async () => {
  await show(BunbuMascot as Mascot);
  const change = (name: string) => act(async () => { document.documentElement.setAttribute(name, "x"); await new Promise((done) => setTimeout(done, 5)); });
  await change("data-something");
  expect(stills).toHaveLength(1);
  host.style.setProperty("--mascot-shadow-color", "rgba(1,2,3,0.3)");
  await change("data-skin");
  expect(stills).toHaveLength(2);
  expect(own()).toBeTruthy();
  skin("none");
  await change("data-skin-tint");
  expect(own()).toBeNull();
  for (const name of ["data-something", "data-skin", "data-skin-tint"]) document.documentElement.removeAttribute(name);
});

it("leaves a still mascot, a large one and a skin with no shadow alone", async () => {
  await show(BunbuMascot as Mascot, { animated: false });
  expect(own()).toBeNull();
  await show(BunbuMascot as Mascot, { size: STILL_SHADOW_MAX + 1 });
  expect(own()).toBeNull();
  skin("none");
  await show(BunbuMascot as Mascot, { size: 30 });
  expect(own()).toBeNull();
  expect(stills).toEqual([]);
});
