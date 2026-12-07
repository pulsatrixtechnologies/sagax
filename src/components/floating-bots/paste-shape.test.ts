// A shape the bot already wears that is not a catalog shape stays a tile of
// the Bot grid (#4160). Generate and Upload, which used to add one, are gone
// (#6416).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadAllBakedStills } from "../shape-stills";
import { NOTHING_LOCKED } from "../../../shared/achievements";
import { resetAchievementsForTests } from "@/lib/achievements";
import { botMascotLook } from "../../../shared/mascot-look";
import { setLocale } from "@/lib/i18n";
import MascotPicker from "./MascotPicker";

beforeAll(() => loadAllBakedStills());
beforeEach(() => resetAchievementsForTests({ unlocks: NOTHING_LOCKED }));
afterEach(() => setLocale("en"));

const kite = {
  version: 1,
  id: "kite",
  name: "Kite",
  body: { path: "M50 10L86 50L50 90L14 50Z" },
  eyes: { x: 50, y: 48, spacing: 14, scale: 1 },
};

const shapeTab = (mascotLook: unknown) =>
  renderToStaticMarkup(
    createElement(MascotPicker, {
      bot: { color: "blue" as never, mascotSkin: "none" as never, mascotLook: botMascotLook(mascotLook) },
      onPatch: () => undefined,
    }),
  );

describe("a shape the bot already wears", () => {
  it("keeps the Bot grid free of Generate and Upload (#6416)", () => {
    const html = shapeTab({ character: "shape", shape: "star" });
    expect(html).not.toContain("data-shape-paste");
    expect(html).not.toContain("data-mascot-add");
    expect(html).not.toContain("data-mascot-generate");
    expect(html).not.toContain("data-mascot-import");
    expect(html).not.toContain('data-mascot-picker-tab="generate"');
    expect(html).not.toContain('data-mascot-picker-tab="upload"');
    expect(html).not.toContain("data-own-shape");
    expect(html).toMatch(/data-character-shape="star"[^>]*aria-pressed="true"/);
  });

  it("shows the bot's own shape as the chosen one, by its name, and no catalog shape as chosen", () => {
    const html = shapeTab({ character: "shape", shape: "star", avatarDef: kite });
    expect(html).toContain("data-own-shape=\"\"");
    expect(html).toMatch(/data-own-shape=""[^>]*aria-pressed="true"/);
    expect(html).not.toMatch(/data-character-shape="[a-z-]+"[^>]*aria-pressed="true"/);
    // [M-20261125-064] no text in the grid: the name is the tile's accessible name and its tooltip (it was a caption)
    expect(html).toMatch(/data-own-shape=""[^>]*aria-label="Kite, your own shape"[^>]*title="Kite"/);
    // it sits after the catalog shapes
    expect(html.indexOf("data-own-shape")).toBeGreaterThan(html.lastIndexOf("data-character-shape="));
    expect(html).not.toContain("data-mascot-add");
    expect(html).not.toContain('data-mascot-picker-tab="upload"');
  });
});
