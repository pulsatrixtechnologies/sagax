// The mascot picker as it is drawn (#5369, [D-20261130-044]/[D-20261130-045]):
// Bot / Characters / Generate / Upload tabs, Reset, a five-wide grid, twelve
// colour swatches, materials and eyes kept, no title / close / Use.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { resetAchievementsForTests } from "@/lib/achievements";
import { loadLocale } from "@/lib/i18n";
import { resetMaterialSupport } from "@/components/shape-material";
import { LOCKED_UNTIL_LOADED, NOTHING_LOCKED } from "../../../shared/achievements";
import { botMascotLook, MASCOT_SHAPES } from "../../../shared/mascot-look";
import MascotPicker, { type MascotPickerProps } from "./MascotPicker";

const render = (mascotLook: unknown, extra: Partial<MascotPickerProps> = {}, color = "green") =>
  renderToStaticMarkup(createElement(MascotPicker, { bot: { name: "Ada", color: color as never, mascotSkin: "none", mascotLook: botMascotLook(mascotLook) }, onPatch: () => undefined, ...extra }));
const count = (html: string, needle: string) => html.split(needle).length - 1;

beforeEach(async () => {
  await loadLocale("en");
  resetAchievementsForTests({ unlocks: NOTHING_LOCKED });
  resetMaterialSupport(true);
});
afterEach(() => resetMaterialSupport(null));

describe("the mascot picker", () => {
  it("has Bot / Characters / Upload (and Generate when wired), opening on what the bot wears", () => {
    const shapes = render({ character: "shape", shape: "cup" });
    expect(count(shapes, 'role="tab"')).toBe(3);
    expect(shapes).toContain('data-mascot-picker-grid="bot"');
    expect(shapes).toMatch(/data-mascot-picker-tab="bot"[^>]*aria-selected="true"/);
    expect(shapes).toContain('data-mascot-picker-tab="upload"');
    expect(shapes).not.toContain('data-mascot-picker-tab="generate"');
    expect(render({ character: "frog" })).toContain('data-mascot-picker-grid="characters"');
    const withGenerate = render({ character: "shape", shape: "cup" }, { onGenerate: async () => "" });
    expect(count(withGenerate, 'role="tab"')).toBe(4);
    expect(withGenerate).toContain('data-mascot-picker-tab="generate"');
  });

  it("draws every shape once, the worn one pressed, with no plus cell", () => {
    const html = render({ character: "shape", shape: "cup" });
    expect(count(html, "data-character-shape=")).toBe(MASCOT_SHAPES.length);
    expect(html).toMatch(/data-character-shape="cup"[^>]*aria-pressed="true"/);
    expect(count(html, 'aria-pressed="true"')).toBe(2); // the cup, and its colour
    expect(html).not.toContain("data-mascot-add-open");
    expect(html).toContain("mp-grid");
  });

  it("draws the eight characters under Characters, never the shapes entry, a locked one with its padlock and what unlocks it", () => {
    resetAchievementsForTests({ unlocks: LOCKED_UNTIL_LOADED });
    const html = render({ character: "frog" });
    expect(html).not.toContain('data-character-option="shape"');
    expect(html).toMatch(/data-character-option="frog"[^>]*aria-pressed="true"/);
    expect(html).toMatch(/data-character-option="bunbu"[^>]*data-locked=""/);
    expect(html).toContain("unlock-lock");
    // Trombi is out until found
    expect(html).not.toContain('data-character-option="trombi"');
    expect(render({ character: "trombi" })).toContain('data-character-option="trombi"');
  });

  it("gives a shape labeled materials and Skins, mood as icons [D-20261130-044]", () => {
    const html = render({ character: "shape", shape: "cup", material: "glass", mood: "happy" });
    for (const name of ["Flat", "Fluffy", "Glass", "Neutral", "Happy", "Skins"]) expect(html).toContain(`aria-label="${name}"`);
    expect(html).toMatch(/aria-checked="true" aria-label="Glass"/);
    expect(html).toMatch(/aria-checked="false" aria-label="Flat"/);
    expect(html).toMatch(/aria-checked="true" aria-label="Happy"/);
    // materials and Skins show their names; mood stays icon-only
    expect(html).toContain('<span class="mp-seg-label">Flat</span>');
    expect(html).toContain('<span class="mp-seg-label">Fluffy</span>');
    expect(html).toContain('<span class="mp-seg-label">Glass</span>');
    expect(html).toContain('<span class="mp-seg-label">Skins</span>');
    expect(html).toContain("data-mascot-picker-gear");
  });

  it("hides what a character does not take, never greys it", () => {
    const frog = render({ character: "frog" });
    expect(frog).not.toContain("data-option=");
    expect(frog).not.toContain("data-mascot-mood");
    expect(frog).not.toContain("data-mascot-picker-gear");
    expect(frog).toContain("data-mascot-skins-open");
    expect(frog).toContain("data-mascot-picker-colors");
    expect(render({ character: "trombi" })).not.toContain("data-mascot-picker-colors");
    // a device that cannot paint a material: no material segment at all
    resetMaterialSupport(false);
    const flatOnly = render({ character: "shape", shape: "cup" });
    expect(flatOnly).not.toContain('data-option="fluffy"');
    expect(flatOnly).toContain("data-mascot-skins-open");
    expect(flatOnly).not.toContain("aria-disabled");
    // at rest: Reset is disabled (nothing changed yet)
    expect(flatOnly).toMatch(/data-mascot-picker-reset=""[^>]*disabled/);
  });

  it("offers twelve quick colours, the free colour, and Reset of the opened look [D-20261130-044]", () => {
    const html = render({ character: "shape", shape: "cup" });
    expect(count(html, "data-mascot-color=")).toBe(12);
    expect(html).toMatch(/data-mascot-color="green"[^>]*aria-pressed="true"/);
    expect(html).toContain('type="color"');
    expect(html).toContain("data-mascot-picker-reset");
    expect(html).not.toContain("data-mascot-color-reset");
    expect(html).not.toContain("data-mascot-picker-title");
    expect(html).not.toContain("data-mascot-picker-use");
    const legacy = render({ character: "shape", shape: "cup" }, {}, "lavender");
    expect(legacy).not.toMatch(/data-mascot-color="[a-z]+"[^>]*aria-pressed="true"/);
    expect(legacy).toMatch(/data-on="" data-mascot-color-custom=""/);
    expect(legacy.toLowerCase()).toContain("#c3aaee");
  });

  it("says it all in French too", async () => {
    await loadLocale("fr");
    const html = render({ character: "shape", shape: "cup" });
    for (const text of ["Bot", "Personnages", "Importer", "Réinitialiser", 'aria-label="Peluche"', 'aria-label="Verre"', 'aria-label="Unie"', 'aria-label="Joyeuse"', 'aria-label="Couleur libre"', 'aria-label="Réglages"']) expect(html).toContain(text);
    expect(html).toContain('aria-label="Sarcelle"');
    expect(html).not.toContain("Apparence");
    expect(html).not.toContain("Utiliser");
    expect(html).not.toMatch(/[–—]/);
    const generate = render({ character: "shape", shape: "cup" }, { initialTab: "generate", onGenerate: async () => "" });
    expect(generate).toContain("Générer");
    expect(generate).not.toContain("Garder");
  });

  it("the gear's panel and the Upload tab open on what Sagax offers today", () => {
    const gear = render({ character: "shape", shape: "cup" }, { initialLayer: "gear" });
    expect(gear).toContain("Eyes follow the pointer");
    expect(gear).toContain("Follows your device");
    for (const option of ["system", "reduced", "full"]) expect(gear).toContain(`data-mascot-motion-option="${option}"`);
    const upload = render({ character: "shape", shape: "cup" }, { initialTab: "upload" });
    expect(upload).toContain("data-mascot-add-import");
    expect(upload).not.toContain("data-mascot-add-generate");
    expect(render({ character: "shape", shape: "cup" }, { initialTab: "generate", onGenerate: async () => "" })).toContain("data-mascot-add-generate");
  });

  it("lists a shape's skins by rarity, a locked one with its padlock and the line that names its achievement", () => {
    resetAchievementsForTests({ unlocks: LOCKED_UNTIL_LOADED });
    const html = render({ character: "shape", shape: "cup" }, { initialLayer: "skins" });
    for (const tier of ["common", "rare", "epic", "legendary"]) expect(html).toContain(`data-skin-tier-group="${tier}"`);
    expect(html).toMatch(/aria-checked="true"[^>]*data-skin-option="plain"/);
    expect(html).toMatch(/data-skin-option="gold"[^>]*data-locked=""/);
    expect(html).toContain("data-skin-unlock-hint");
  });
});
