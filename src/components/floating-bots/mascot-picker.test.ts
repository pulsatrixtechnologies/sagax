// The mascot picker's rules (#5369, layout [D-20261130-044]/[D-20261130-045]):
// the reference tabs, twelve quick colours, five tiles a row, Reset of the
// opened look, which pills a character gets, and what a pick saves.
import { describe, expect, it } from "vitest";

import { MAUS_COLORS } from "@/lib/mascot";
import { completeMascotLook, type MascotLook } from "../../../shared/mascot-look";
import { appearanceChanged, appearanceSnapshot, bodyColorOf, characterPatch, colorPatch, definitionJson, materialPatch, nearestColorName, pickerColor, pickerControls, pickerTabs, PICKER_GRID_COLS, PICKER_PANEL_WIDTH, PICKER_TABS, QUICK_COLORS, resetPatch, shapePatch, skinPatch, tabOf, tabsChromeFits } from "./mascot-picker";

const shape = (extra: Partial<MascotLook> = {}) => completeMascotLook({ character: "shape", shape: "cup", skins: { shape: "gold" }, ...extra });

describe("the picker's tabs", () => {
  it("are Bot, Characters, Generate and Upload; Generate hides without a generator [D-20261130-044]", () => {
    expect(PICKER_TABS).toEqual(["bot", "characters", "generate", "upload"]);
    expect(pickerTabs({ generate: true })).toEqual(["bot", "characters", "generate", "upload"]);
    expect(pickerTabs({ generate: false })).toEqual(["bot", "characters", "upload"]);
    expect(tabOf("shape")).toBe("bot");
    for (const id of ["owl", "trombi", "bunbu", "shiba", "grump", "ogre", "frog", "crab"] as const) expect(tabOf(id)).toBe("characters");
  });

  it("fits four tabs and Reset on one row in English and French at the panel width [D-20261130-044]", () => {
    expect(PICKER_PANEL_WIDTH).toBe(400);
    expect(tabsChromeFits(["Bot", "Characters", "Generate", "Upload"], "Reset")).toBe(true);
    expect(tabsChromeFits(["Bot", "Personnages", "Générer", "Importer"], "Remettre")).toBe(true);
    // the old 360px panel with the long French Reset wrapped
    expect(tabsChromeFits(["Bot", "Personnages", "Générer", "Importer"], "Réinitialiser", 360)).toBe(false);
  });
});

describe("the picker's grid", () => {
  it("lays five tiles on a row [D-20261130-044]", () => {
    expect(PICKER_GRID_COLS).toBe(5);
  });
});

describe("Reset of the opened look", () => {
  it("puts colour, skin, crop and look back whole [D-20261130-045]", () => {
    const opened = appearanceSnapshot({ color: "teal", mascotSkin: "none", mascotLook: { character: "owl" }, avatarCrop: "circle" });
    const next = { color: "red" as const, mascotSkin: "gold" as const, mascotLook: shape(), avatarCrop: "mascot" as const };
    expect(appearanceChanged(next, opened)).toBe(true);
    expect(resetPatch(opened)).toEqual({ color: "teal", mascotSkin: "none", mascotLook: { character: "owl" }, avatarCrop: "circle" });
    expect(appearanceChanged({ color: "teal", mascotSkin: "none", mascotLook: { character: "owl" }, avatarCrop: "circle" }, opened)).toBe(false);
  });

  it("sends completeMascotLook(null) when the bot opened with no stored look (server refuses null)", () => {
    const opened = appearanceSnapshot({ color: "green", mascotSkin: null, mascotLook: null });
    const patch = resetPatch(opened);
    expect(patch.mascotLook).toEqual(completeMascotLook(null));
    expect(patch).not.toHaveProperty("mascotLook", null);
    expect(patch.avatarCrop).toBe("mascot");
  });
});

describe("the colour row", () => {
  it("offers twelve quick colours in the reference order plus the free ring [D-20261130-044]", () => {
    expect(QUICK_COLORS).toEqual([
      "white", "brown", "red", "orange", "amber", "yellow",
      "green", "teal", "blue", "violet", "pink", "grey",
    ]);
    expect(QUICK_COLORS).toHaveLength(12);
    for (const name of QUICK_COLORS) expect(MAUS_COLORS[name]).toMatch(/^#[0-9A-Fa-f]{6}$/);
  });

  it("shows a quick colour as chosen, and any other colour a bot wears on the free colour ring", () => {
    expect(pickerColor({ color: "green", mascotLook: null })).toEqual({ hex: MAUS_COLORS.green.toLowerCase(), quick: "green", custom: false });
    // one of the older palettes: kept and shown, on the ring
    expect(pickerColor({ color: "lavender", mascotLook: null })).toEqual({ hex: MAUS_COLORS.lavender.toLowerCase(), quick: null, custom: true });
    expect(pickerColor({ color: "blue", mascotLook: { character: "shape", bodyColor: "#123456" } })).toEqual({ hex: "#123456", quick: null, custom: true });
  });

  it("a free colour is drawn as it is, and the bot's named colour becomes the nearest name", () => {
    const patch = colorPatch(shape(), "#3a80e5");
    expect(patch.color).toBe("blue");
    expect(patch.mascotLook).toMatchObject({ character: "shape", shape: "cup", bodyColor: "#3a80e5", skins: { shape: "gold" } });
    expect(bodyColorOf({ color: "blue", mascotLook: patch.mascotLook })).toBe("#3a80e5");
    expect(nearestColorName("#0a0a0c")).toBe("ink");
    // a free colour that is exactly a named one is that name, nothing more
    expect(colorPatch(shape(), MAUS_COLORS.teal)).toEqual({ color: "teal" });
  });

  it("a quick colour removes the free one and leaves an untouched look alone", () => {
    expect(colorPatch(shape(), "red")).toEqual({ color: "red" });
    const free = completeMascotLook({ character: "shape", shape: "cup", bodyColor: "#123456", mood: "happy" });
    const patch = colorPatch(free, "red");
    expect(patch.color).toBe("red");
    expect(patch.mascotLook).not.toHaveProperty("bodyColor");
    expect(patch.mascotLook).toMatchObject({ character: "shape", shape: "cup", mood: "happy" });
    expect(bodyColorOf({ color: "red", mascotLook: patch.mascotLook })).toBe("red");
  });

  it("a colour snapshot (free or named) comes back whole through colorPatch", () => {
    expect(colorPatch(shape(), { color: "lavender", bodyColor: null })).toEqual({ color: "lavender" });
    const back = colorPatch(shape(), { color: "blue", bodyColor: "#123456" });
    expect(back.color).toBe("blue");
    expect(back.mascotLook).toMatchObject({ bodyColor: "#123456" });
  });
});

describe("what a character gets under the grid", () => {
  it("a shape: the three materials, the skins segment, the mood and the gear", () => {
    expect(pickerControls("shape", { materials: true })).toEqual({ materials: ["flat", "fluffy", "glass"], skins: true, mood: true, gear: true, colors: true });
  });

  it("a shape where this device cannot paint a material: no material segment at all, never a greyed one", () => {
    expect(pickerControls("shape", { materials: false })).toMatchObject({ materials: [], skins: true, mood: true });
  });

  it("another character: its skins only; Trombi takes no colour", () => {
    expect(pickerControls("frog", { materials: true })).toEqual({ materials: [], skins: true, mood: false, gear: false, colors: true });
    expect(pickerControls("owl", { materials: true })).toMatchObject({ materials: [], skins: true, mood: false, colors: true });
    expect(pickerControls("trombi", { materials: true })).toMatchObject({ skins: true, colors: false });
  });
});

describe("what a pick saves", () => {
  it("a shape: the shape, on the shape character, a person's own drawing dropped", () => {
    const frog = completeMascotLook({ character: "frog", skins: { frog: "leaf", shape: "gold" }, material: "glass" });
    expect(shapePatch(frog, "star", "green").mascotLook).toMatchObject({ character: "shape", shape: "star", material: "glass", skins: { frog: "leaf", shape: "gold" } });
    const own = shape({ avatarDef: { version: 1, id: "mine", name: "Mine", body: { path: "M10 10H90V90H10Z" }, eyes: { x: 50, y: 46, spacing: 20, scale: 1 } } as never });
    expect(shapePatch(own, "cup", "green").mascotLook).not.toHaveProperty("avatarDef");
  });

  it("a pumpkin takes orange where the skin wears the bot's colour, as before", () => {
    expect(shapePatch(completeMascotLook({ character: "shape", shape: "cup" }), "pumpkin", "green").color).toBe("orange");
    expect(shapePatch(shape(), "pumpkin", "green").color).toBeUndefined();
  });

  it("a character: only the character changes, every skin stays", () => {
    expect(characterPatch(shape({ mood: "happy" }), "frog").mascotLook).toEqual({ ...shape({ mood: "happy" }), character: "frog" });
  });

  it("a material stands in place of the skin; a skin brings Flat back", () => {
    expect(materialPatch(shape(), "glass").mascotLook).toMatchObject({ material: "glass", skins: { shape: "gold" } });
    expect(materialPatch(shape({ material: "glass" }), "flat").mascotLook).toEqual(shape());
    const picked = skinPatch(shape({ material: "fluffy" }), "shape", "neon");
    expect(picked.mascotLook).toMatchObject({ skins: { shape: "neon" } });
    expect(picked.mascotLook).not.toHaveProperty("material");
    expect(skinPatch(completeMascotLook({ character: "frog" }), "frog", "leaf").mascotLook).toMatchObject({ character: "frog", skins: { frog: "leaf" } });
    expect(skinPatch(completeMascotLook({ character: "owl" }), "owl", "gold")).toEqual({ mascotSkin: "gold" });
  });

  it("the settings that left the screen stay on the look through every pick", () => {
    const kept = shape({ eyeColor: "#ff0000", depth: 3 });
    for (const patch of [shapePatch(kept, "star", "green"), characterPatch(kept, "frog"), materialPatch(kept, "fluffy"), skinPatch(kept, "shape", "neon"), colorPatch(kept, "#123456")]) {
      expect(patch.mascotLook).toMatchObject({ eyeColor: "#ff0000", depth: 3 });
    }
  });
});

describe("a definition out of a pasted text or a model's reply", () => {
  it("reads the inside of a code fence, or the object inside the words around it", () => {
    expect(definitionJson('Here it is:\n```json\n{ "version": 1 }\n```\nEnjoy.')).toBe('{ "version": 1 }');
    expect(definitionJson('Sure! { "version": 1, "body": { "path": "M0 0Z" } } Let me know.')).toBe('{ "version": 1, "body": { "path": "M0 0Z" } }');
    expect(definitionJson('  { "version": 1 }  ')).toBe('{ "version": 1 }');
    expect(definitionJson("not json")).toBe("not json");
  });
});
