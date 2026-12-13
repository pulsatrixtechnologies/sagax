// The mascot picker as it is drawn (#5369, [D-20261130-044]/[D-20261130-045],
// Generate and Upload removed [#6416]): Bot / Characters tabs, Reset, a
// five-wide grid, twelve colour swatches, materials and eyes kept, no title /
// close / Use.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { resetAchievementsForTests } from "@/lib/achievements";
import { loadLocale } from "@/lib/i18n";
import { resetMaterialSupport } from "@/components/shape-material";
import { LOCKED_UNTIL_LOADED, NOTHING_LOCKED } from "../../../shared/achievements";
import { botMascotLook, MASCOT_SHAPES } from "../../../shared/mascot-look";
import { loadBakedStill } from "@/components/shape-stills";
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
  it("has Bot and Characters, never Generate or Upload, opening on what the bot wears (#6416)", () => {
    const shapes = render({ character: "shape", shape: "cup" });
    expect(count(shapes, 'role="tab"')).toBe(2);
    expect(shapes).toContain('data-mascot-picker-grid="bot"');
    expect(shapes).toMatch(/data-mascot-picker-tab="bot"[^>]*aria-selected="true"/);
    expect(shapes).toContain('data-mascot-picker-tab="characters"');
    expect(shapes).not.toContain('data-mascot-picker-tab="upload"');
    expect(shapes).not.toContain('data-mascot-picker-tab="generate"');
    expect(shapes).not.toContain("data-mascot-add");
    expect(shapes).not.toContain("data-mascot-generate");
    expect(render({ character: "frog" })).toContain('data-mascot-picker-grid="characters"');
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
    // The free colour opens the shared picker instead of the platform colour control,
    // so the input is gone and the ring is a dialog [M-20261119-073] [D-20261206-088].
    expect(html).not.toContain('type="color"');
    expect(html).toContain('aria-haspopup="dialog"');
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
    for (const text of ["Bot", "Personnages", "Remettre", 'aria-label="Peluche"', 'aria-label="Verre"', 'aria-label="Unie"', 'aria-label="Joyeuse"', 'aria-label="Couleur libre"', 'aria-label="Réglages"']) expect(html).toContain(text);
    expect(html).toContain('aria-label="Sarcelle"');
    expect(html).not.toContain("Générer");
    expect(html).not.toContain("Importer");
    expect(html).not.toContain("Apparence");
    expect(html).not.toContain("Utiliser");
    expect(html).not.toMatch(/[–—]/);
  });

  it("the gear's panel opens on what the picker offers today", () => {
    const gear = render({ character: "shape", shape: "cup" }, { initialLayer: "gear" });
    expect(gear).toContain("Eyes follow the pointer");
    expect(gear).toContain("Follows your device");
    for (const option of ["system", "reduced", "full"]) expect(gear).toContain(`data-mascot-motion-option="${option}"`);
    expect(gear).not.toContain("data-mascot-add");
    expect(gear).not.toContain('data-mascot-picker-tab="generate"');
    expect(gear).not.toContain('data-mascot-picker-tab="upload"');
  });

  it("lists a shape's skins by rarity, a locked one with its padlock and the line that names its achievement", () => {
    resetAchievementsForTests({ unlocks: LOCKED_UNTIL_LOADED });
    const html = render({ character: "shape", shape: "cup" }, { initialLayer: "skins" });
    for (const tier of ["common", "rare", "epic", "legendary"]) expect(html).toContain(`data-skin-tier-group="${tier}"`);
    expect(html).toMatch(/aria-checked="true"[^>]*data-skin-option="plain"/);
    expect(html).toMatch(/data-skin-option="gold"[^>]*data-locked=""/);
    expect(html).toContain("data-skin-unlock-hint");
  });

  it("previews the worn character in the free colour, not a fixed owl", async () => {
    // The free-colour preview always drew an owl, so a cup (or any other colourable character) showed the wrong mascot.
    // The shape's still is loaded first: until then the body is an empty box and the colour is not in the markup.
    await loadBakedStill("cup");
    const html = render({ character: "shape", shape: "cup", bodyColor: "#eab308" }, { initialLayer: "colour" });
    const at = html.indexOf("data-colour-preview");
    expect(at).toBeGreaterThan(-1);
    const preview = html.slice(at);
    expect(preview).toContain('data-shape="cup"');
    expect(preview).not.toContain("data-owl");
    expect(preview.toLowerCase()).toMatch(/#eab308|%23eab308/);
  });
});
