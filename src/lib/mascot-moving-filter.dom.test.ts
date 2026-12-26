// @vitest-environment happy-dom
// #10188: a filter around something that moves is blurred again on every frame. Every mascot, in every skin, is drawn
// here as the app draws it, and each element that carries a filter is refused when something under it is animated,
// unless the case is one of the exceptions named below.
import { act, createElement, type ComponentType, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import * as look from "../../shared/mascot-look";
import { skinBlockSheets } from "../../scripts/skin-stylesheets.mjs";
import { BunbuMascot } from "../components/BunbuMascot";
import { CrabMascot } from "../components/CrabMascot";
import { FrogMascot } from "../components/FrogMascot";
import { GrumpMascot } from "../components/GrumpMascot";
import { inheritCustomProperties, stubPictures } from "../components/mascot-shadow.fixture";
import { STILL_SHADOW_MAX } from "../components/mascot-still-shadow";
import { OgreMascot } from "../components/OgreMascot";
import { OwlAvatar } from "../components/OwlAvatar";
import { ShapeMascot } from "../components/ShapeMascot";
import { loadAllBakedStills } from "../components/shape-stills";
import { ShibaMascot } from "../components/ShibaMascot";
import { SkinnedTrombi } from "../components/skin-fx/SkinnedTrombi";

vi.mock("../components/shape-material", () => ({
  useShapeMaterial: (name: string) => (name === "flat" ? null : { id: name }),
  ShapeCanvas: () => createElement("canvas", { "data-shape-canvas": "" }),
  ShapeMaterialStill: () => createElement("img"),
}));

/* --------------------------------------------------------- the cases */

interface Case {
  character: string;
  skin: string;
  size: number;
  /** What the mascot is doing: at rest unless said. */
  state?: "working" | "waiting" | "listening";
  /** The premium skins' large look, asked for at any size (skin cards). */
  detail?: "full";
  material?: "fluffy" | "glass";
  /** The place that holds it, when that place carries a shadow of its own. */
  place?: "profile" | "desktop";
}

const CHARACTERS: Record<string, [ComponentType<never>, readonly string[]]> = {
  bunbu: [BunbuMascot, look.BUNBU_SKINS],
  shiba: [ShibaMascot, look.SHIBA_SKINS],
  grump: [GrumpMascot, look.GRUMP_SKINS],
  ogre: [OgreMascot, look.OGRE_SKINS],
  frog: [FrogMascot, look.FROG_SKINS],
  crab: [CrabMascot, look.CRAB_SKINS],
};

const CASES: Case[] = [
  { character: "owl", skin: "plain", size: 44 },
  { character: "owl", skin: "plain", size: 120 },
  ...look.SHAPE_SKINS.flatMap((skin): Case[] => [
    { character: "shape", skin, size: 40 },
    { character: "shape", skin, size: 58, state: "waiting" },
    { character: "shape", skin, size: 40, state: "working" },
    { character: "shape", skin, size: 40, detail: "full" },
    { character: "shape", skin, size: 120 },
  ]),
  { character: "shape", skin: "plain", size: 40, material: "fluffy" },
  { character: "shape", skin: "plain", size: 40, material: "glass" },
  ...Object.entries(CHARACTERS).flatMap(([character, [, skins]]) => skins.flatMap((skin): Case[] => [
    { character, skin, size: 32, detail: "full" },
    { character, skin, size: 40 },
    { character, skin, size: STILL_SHADOW_MAX },
    { character, skin, size: 40, state: "listening" },
    { character, skin, size: 120 },
  ])),
  ...["owl", "shape", "bunbu"].flatMap((character): Case[] => [
    { character, skin: "plain", size: 120, place: "profile" },
    { character, skin: "plain", size: 120, place: "desktop" },
  ]),
  ...look.TROMBI_SKINS.map((skin): Case => ({ character: "trombi", skin, size: 40 })),
];

/** What may still move under a filter, and why. A case leaves its exception by drawing its own shadow. */
const EXCEPTIONS: { name: string; covers: (c: Case) => boolean }[] = [
  { name: "the one mascot of a profile, under the page's own shadow (.profile-mascot-shadow)", covers: (c) => c.place === "profile" },
  { name: "the desktop mascot, alone in its window (.fb-body)", covers: (c) => c.place === "desktop" },
  { name: "Trombi, whose every pose moves its outline", covers: (c) => c.character === "trombi" },
  { name: "a shape in a material, painted by the engine on its own canvas (#5414)", covers: (c) => c.material !== undefined },
  { name: "a shape at work, whose ribbons and marks change the outline", covers: (c) => c.character === "shape" && c.state === "working" },
  { name: "a large shape, or a skin's card: one or a few on a page", covers: (c) => c.character === "shape" && (c.size > 88 || c.detail === "full") },
  { name: "a character past the size a still shadow holds at", covers: (c) => c.character in CHARACTERS && c.size > STILL_SHADOW_MAX },
  { name: "a character in another mood, whose ears and arms move", covers: (c) => c.character in CHARACTERS && c.state !== undefined },
  { name: "the Glitch skin's ghosts, which jump out of the outline", covers: (c) => c.skin === "glitch" && (c.detail === "full" || c.size >= 44) },
];

/* ------------------------------------------- the page's own style rules */

const sheets = [skinBlockSheets(), ...["shape-mascot", "bunbu-mascot", "shiba-mascot", "grump-mascot", "ogre-mascot", "frog-mascot", "crab-mascot", "skin-fx/skin-fx", "floating-bots/floating-bots", "retro-assistant/trombi"]
  .map((name) => readFileSync(join(__dirname, "..", "components", `${name}.css`), "utf8"))].join("\n").replace(/\/\*[\s\S]*?\*\//g, "");

/** The selectors of the rules that set a property, and what they set it to. */
function rulesOf(property: string): { selector: string; value: string }[] {
  const declared = new RegExp(`(?<![-\\w])${property}\\s*:\\s*([^;]+)`);
  return [...sheets.matchAll(/([^{};]+)\{([^{}]*)\}/g)].flatMap(([, selector, body]) => {
    const value = declared.exec(body!)?.[1]?.trim();
    // a keyframe's step is no selector
    return value && !/^(from|to|[\d.]+%)/.test(selector!.trim()) ? [{ selector: selector!.trim(), value }] : [];
  });
}
const FILTERS = rulesOf("filter");
const ANIMATIONS = [...rulesOf("animation"), ...rulesOf("animation-name")].filter((rule) => !rule.value.startsWith("none"));

const matches = (element: Element, selector: string) => {
  try { return element.matches(selector); } catch { return false; }
};
const filtered = (element: Element) => {
  if (element.hasAttribute("filter") || (element as HTMLElement).style?.filter) return true;
  const own = FILTERS.filter((rule) => matches(element, rule.selector));
  // the rule that takes the filter off is the more specific one (styles.css, "Mascot shadow")
  return own.length > 0 && !own.some((rule) => rule.value === "none");
};
/** A drawing the frame loop writes, or a part a style rule animates. */
const animated = (element: Element) => matches(element, "[data-shape-live], [data-shape-canvas]") || ANIMATIONS.some((rule) => matches(element, rule.selector));

/** The elements that carry a filter around something that moves. */
const refused = (host: Element) => [...host.querySelectorAll("*")].filter((element) => filtered(element) && [...element.querySelectorAll("*")].some(animated));

/* -------------------------------------------------------------- the page */

let host: HTMLElement;
let root: Root;
beforeAll(async () => {
  await loadAllBakedStills();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("IntersectionObserver", undefined);
  vi.stubGlobal("Path2D", class {});
  inheritCustomProperties();
  stubPictures();
  host = document.body.appendChild(document.createElement("div"));
  host.style.setProperty("--mascot-filter", "drop-shadow(0 0 1px black)");
  root = createRoot(host);
});
afterAll(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function draw({ character, skin, size, state, detail, material }: Case) {
  const props = { skin, size, detail, color: "#3b93f0" };
  if (character === "owl") return createElement(OwlAvatar, { color: "blue", size, state: "idle" } as never);
  if (character === "trombi") return createElement(SkinnedTrombi, { ...props, pose: "idle", width: 31 } as never);
  if (character === "shape") return createElement(ShapeMascot, { ...props, shape: "circle", alive: size < 88, animated: size >= 88 || detail === "full", agentState: state ?? "idle", ...(material ? { engineLook: { material } } : {}) } as never);
  return createElement(CHARACTERS[character]![0], { ...props, mood: state ?? "idle" } as never);
}
/** The classes that hold it there (MascotLookPreview.tsx, FloatingBotStage.tsx). */
const PLACES = { profile: ["profile-mascot-shadow"], desktop: ["fb-root", "fb-stage", "fb-body"] };
const placed = (one: Case) => (one.place ? PLACES[one.place] : [""]).reduceRight<ReactElement>((held, className) => createElement("div", { className }, held), draw(one));
const nameOf = (c: Case) => [c.character, c.skin, c.material, `${c.size}px`, c.detail, c.state, c.place].filter(Boolean).join(" ");

/* ------------------------------------------------------------- the guard */

it("no mascot moves under a filter, but for the named exceptions", async () => {
  const under: string[] = [];
  const idle: string[] = [];
  const used = new Set<string>();
  for (const one of CASES) {
    await act(async () => { root.render(createElement("div", { key: nameOf(one) }, placed(one))); await new Promise((done) => setTimeout(done, 0)); });
    const found = refused(host);
    const exception = EXCEPTIONS.find((entry) => entry.covers(one));
    if (found.length && !exception) under.push(`${nameOf(one)}: ${found.map((element) => element.getAttribute("class") ?? element.tagName).join(", ")}`);
    if (found.length && exception) used.add(exception.name);
    if (!found.length && exception) idle.push(`${nameOf(one)} (${exception.name})`);
  }
  // draw its shadow once (mascot-shadow.ts), or name it above with its reason
  expect(under).toEqual([]);
  // an exception that no longer holds comes off the list
  expect(idle).toEqual([]);
  expect([...used].sort()).toEqual(EXCEPTIONS.map((entry) => entry.name).sort());
}, 60_000);

it("sees a filter around a child that moves", () => {
  const box = document.createElement("div");
  box.innerHTML = '<span class="bunbu-mascot bunbu-live"><svg><g class="bunbu-body"></g></svg></span>';
  expect(refused(box)).toHaveLength(1);
  box.firstElementChild!.setAttribute("data-own-shadow", "");
  expect(refused(box)).toEqual([]);
  box.innerHTML = '<span class="bunbu-mascot"><svg><g class="bunbu-body"></g></svg></span>';
  expect(refused(box)).toEqual([]);
});
