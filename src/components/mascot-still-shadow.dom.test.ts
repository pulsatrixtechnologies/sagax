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

interface Props { size?: number; animated?: boolean; mood?: "idle" | "listening"; skin?: string; detail?: "full" }
type Mascot = ComponentType<Props & { color: string }>;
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
const show = (mascot: Mascot, props: Props = {}) =>
  act(async () => { root.render(createElement(mascot, { color: "blue", size: 40, ...props })); await new Promise((done) => setTimeout(done, 0)); });
const own = () => host.querySelector("[data-own-shadow]");

it.each(CHARACTERS)("%s breathes over one still picture of its shadow", async (group, mascot) => {
  await show(mascot);
  expect(own()).toBeTruthy();
  // in a copy of the group that breathes, with nothing drawn before it
  const picture = host.querySelector(`[data-still-shadow] > .${group} > image`)!;
  expect(own()!.querySelector("svg, img, canvas")).toBe(picture.closest("svg"));
  expect(picture.getAttribute("href")).toBe("data:image/png;base64,shadow");
  expect(stills).toHaveLength(1);
  await show(mascot);
  expect(stills).toHaveLength(1);
});

it.each(["neon", "molten", "crystal"])("keeps the shadow under the glow of the %s skin", async (skin) => {
  await show(BunbuMascot as Mascot, { skin, detail: "full", size: 32 });
  const shadow = host.querySelector<SVGElement>("[data-still-shadow]")!;
  const glow = own()!.querySelector('[stroke-width][filter^="url("]')!;
  expect(glow.closest(".bunbu-body")).toBeNull();
  expect(shadow.compareDocumentPosition(glow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(shadow.style.zIndex).toBe("-1");
});

it("casts no shadow for the particles that come and go around a skin", async () => {
  await show(ShibaMascot as Mascot, { skin: "gold", detail: "full" });
  expect(own()!.querySelector(".fx-twinkle")).toBeTruthy();
  expect(stills).toHaveLength(1);
  expect(stills[0]).not.toMatch(/fx-(twinkle|glint|ember|heat)"/);
  // small, they stand still and are part of the outline
  await show(CrabMascot as Mascot, { skin: "galaxy" });
  expect(stills[1]).toContain("fx-twinkle");
});

it("keeps the filter around the ghosts of the Glitch skin, only while they jump", async () => {
  await show(FrogMascot as Mascot, { skin: "glitch", detail: "full" });
  expect(own()).toBeNull();
  await show(FrogMascot as Mascot, { skin: "glitch" });
  expect(own()).toBeTruthy();
});

it("moves in step with the body, paused or not", async () => {
  const body = { startTime: 1200 as number | null, currentTime: 300 };
  const shadow: { startTime?: number; currentTime?: number } = {};
  const animations = function (this: Element) { return this.querySelector("image") ? [shadow] : [body]; };
  Object.defineProperty(Element.prototype, "getAnimations", { configurable: true, value: animations });
  try {
    await show(BunbuMascot as Mascot);
    expect(shadow).toEqual({ startTime: 1200 });
    delete shadow.startTime;
    body.startTime = null;
    await show(BunbuMascot as Mascot, { size: 36 });
    expect(shadow).toEqual({ currentTime: 300 });
  } finally {
    delete (Element.prototype as { getAnimations?: unknown }).getAnimations;
  }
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
