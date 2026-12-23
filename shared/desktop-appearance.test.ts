import { describe, expect, it } from "vitest";
import { SKIN_IDS } from "../src/lib/skins.ts";
import { FONT_IDS } from "../src/lib/fonts.ts";
import { SKIN_TEXTURES, SKIN_TINT_IDS } from "../src/lib/skin-families.ts";
import { APPEARANCE_FONT_IDS, APPEARANCE_SKIN_IDS, APPEARANCE_TEXTURE_IDS, APPEARANCE_TINT_IDS, DESKTOP_APPEARANCE_KEYS, cleanDesktopAppearance, sameAppearance } from "./desktop-appearance.ts";
import { USER_PREFERENCE_KEYS } from "./user-preferences.ts";

describe("desktop appearance keys", () => {
  it("lists the renderer's skins and fonts, and travels as user preferences do", () => {
    expect([...APPEARANCE_SKIN_IDS]).toEqual([...SKIN_IDS]);
    expect([...APPEARANCE_TINT_IDS]).toEqual([...SKIN_TINT_IDS]);
    expect([...APPEARANCE_TEXTURE_IDS]).toEqual(SKIN_TEXTURES.filter((texture) => texture !== "none"));
    expect([...APPEARANCE_FONT_IDS]).toEqual([...FONT_IDS]);
    for (const key of DESKTOP_APPEARANCE_KEYS) expect(USER_PREFERENCE_KEYS).toContain(key);
  });

  // M-20261119-073: a custom colour, duo-tone or mood travels with its colours; a malformed one does not.
  it("keeps a custom tint in its written form", () => {
    expect(cleanDesktopAppearance({ "omb-skin": "midnight", "omb-skin-tint": "custom-duo:#f472b6,#22d3ee,90", "omb-skin-texture": "paper" })).toEqual({
      "omb-skin": "midnight",
      "omb-skin-tint": "custom-duo:#f472b6,#22d3ee,90",
      "omb-skin-texture": "paper",
    });
    expect(cleanDesktopAppearance({ "omb-skin": "midnight", "omb-skin-tint": "custom-duo:#f472b6" })).toEqual({ "omb-skin": "midnight" });
  });

  it("keeps valid values of the four keys only", () => {
    expect(cleanDesktopAppearance({
      "omb-skin": "lagoon", "omb-font": "serif", "omb.retro98.on": "1", "omb.retro98.unlocked": "1",
      "omb-language": "fr", "omb-drafts": "{}",
    })).toEqual({ "omb-skin": "lagoon", "omb-font": "serif", "omb.retro98.on": "1", "omb.retro98.unlocked": "1" });
    expect(cleanDesktopAppearance({ "omb-skin": "black", "omb-font": "comic", "omb.retro98.on": "yes", "omb.retro98.unlocked": 1 })).toEqual({});
    expect(cleanDesktopAppearance(["omb-skin"])).toEqual({});
    expect(cleanDesktopAppearance(null)).toEqual({});
    expect(sameAppearance({ "omb-skin": "dusk" }, { "omb-skin": "dusk" })).toBe(true);
    expect(sameAppearance({ "omb-skin": "dusk" }, {})).toBe(false);
  });

  // #10208: the phone calls on the voice provider chosen on this computer
  it("carries the voice preference as a JSON object, nothing else under that key", () => {
    const voice = JSON.stringify({ voice: "", speed: 1, language: "auto", tts: "computer" });
    expect(cleanDesktopAppearance({ "omb.voiceMode.v1": voice })).toEqual({ "omb.voiceMode.v1": voice });
    for (const bad of ["computer", "[]", "null", "{", `{"a":"${"x".repeat(9_000)}"}`]) expect(cleanDesktopAppearance({ "omb.voiceMode.v1": bad })).toEqual({});
  });

  it("carries the HD mascots switch, on or off only", () => {
    expect(cleanDesktopAppearance({ "omb-skin": "midnight", "sagax.hdMascots.v1": "off" })).toEqual({ "omb-skin": "midnight", "sagax.hdMascots.v1": "off" });
    expect(cleanDesktopAppearance({ "sagax.hdMascots.v1": "on" })).toEqual({ "sagax.hdMascots.v1": "on" });
    expect(cleanDesktopAppearance({ "sagax.hdMascots.v1": "1" })).toEqual({});
  });

  it("carries the colour or Windows edition laid over the skin, and drops an unknown one", () => {
    expect(cleanDesktopAppearance({ "omb-skin": "midnight", "omb-skin-tint": "red" })).toEqual({ "omb-skin": "midnight", "omb-skin-tint": "red" });
    expect(cleanDesktopAppearance({ "omb-skin": "retro98", "omb-skin-tint": "win11" })).toEqual({ "omb-skin": "retro98", "omb-skin-tint": "win11" });
    expect(cleanDesktopAppearance({ "omb-skin": "midnight", "omb-skin-tint": "purple" })).toEqual({ "omb-skin": "midnight" });
    expect(cleanDesktopAppearance({ "omb-skin": "midnight", "omb-skin-tint": "aurore", "omb-skin-depth": "full", "omb-skin-texture": "grain" })).toEqual({
      "omb-skin": "midnight",
      "omb-skin-tint": "aurore",
      "omb-skin-depth": "full",
      "omb-skin-texture": "grain",
    });
    expect(cleanDesktopAppearance({ "omb-skin": "midnight", "omb-skin-depth": "accent", "omb-skin-texture": "none" })).toEqual({ "omb-skin": "midnight" });
  });
});
