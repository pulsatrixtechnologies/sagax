import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { MASCOT_COLOR_NAMES } from "../../shared/mascot-colors";
import { loadLocale, t } from "@/lib/i18n";
import { mascotPresetGroups, SKIN_COLOUR_PRESETS } from "./colour-presets";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

/** The dark-ground block whose --skin-swatch the preset copies. Blue has no Pulsatrix block; candy is light-only. */
const SKIN_SWATCH_TOKEN: Record<string, { file: string; selector: string }> = {
  pulsatrix: { file: "src/styles.css", selector: '[data-skin="pulsatrix"]' },
  atelier: { file: "src/styles.css", selector: '[data-skin="atelier"]' },
  red: { file: "src/styles.css", selector: '[data-skin="pulsatrix"][data-skin-tint="red"]' },
  pink: { file: "src/styles.css", selector: '[data-skin="pulsatrix"][data-skin-tint="pink"]' },
  blue: { file: "src/styles.css", selector: '[data-skin="midnight"][data-skin-tint="blue"]' },
  green: { file: "src/styles.css", selector: '[data-skin="pulsatrix"][data-skin-tint="green"]' },
  yellow: { file: "src/styles.css", selector: '[data-skin="pulsatrix"][data-skin-tint="yellow"]' },
  aurore: { file: "src/styles/skin-duo.css", selector: '[data-skin="pulsatrix"][data-skin-tint="aurore"]' },
  ocean: { file: "src/styles/skin-duo.css", selector: '[data-skin="pulsatrix"][data-skin-tint="ocean"]' },
  neon: { file: "src/styles/skin-duo.css", selector: '[data-skin="pulsatrix"][data-skin-tint="neon"]' },
  foret: { file: "src/styles/skin-duo.css", selector: '[data-skin="pulsatrix"][data-skin-tint="foret"]' },
  cyberpunk: { file: "src/styles/skin-ambiance.css", selector: '[data-skin="pulsatrix"][data-skin-tint="cyberpunk"]' },
  sunset: { file: "src/styles/skin-ambiance.css", selector: '[data-skin="pulsatrix"][data-skin-tint="sunset"]' },
  nordic: { file: "src/styles/skin-ambiance.css", selector: '[data-skin="pulsatrix"][data-skin-tint="nordic"]' },
  candy: { file: "src/styles/skin-ambiance.css", selector: '[data-skin="pulsatrix-light"][data-skin-tint="candy"]' },
};

function swatchOf(file: string, selector: string): string {
  const css = readFileSync(join(root, file), "utf8");
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const body = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`))?.[1];
  const value = body?.match(/--skin-swatch:\s*(#[0-9a-fA-F]{6})/)?.[1];
  if (!value) throw new Error(`no --skin-swatch for ${selector} in ${file}`);
  return value.toLowerCase();
}

describe("colour presets", () => {
  it("ties each skin swatch to its --skin-swatch token", () => {
    expect(SKIN_COLOUR_PRESETS.map((preset) => preset.id).sort()).toEqual(Object.keys(SKIN_SWATCH_TOKEN).sort());
    for (const preset of SKIN_COLOUR_PRESETS) {
      const token = SKIN_SWATCH_TOKEN[preset.id]!;
      expect(preset.hex).toBe(swatchOf(token.file, token.selector));
    }
  });

  it("gives every mascot swatch a catalog name, never the raw id", async () => {
    const swatches = mascotPresetGroups().flatMap((group) => group.swatches);
    expect(new Set(swatches.map((swatch) => swatch.name))).toEqual(new Set(MASCOT_COLOR_NAMES));
    await loadLocale("en");
    for (const swatch of swatches) {
      const label = t(swatch.label);
      expect(label).not.toBe(swatch.name);
      expect(label.startsWith("mascotPicker.")).toBe(false);
    }
    await loadLocale("fr");
    for (const swatch of swatches) {
      const label = t(swatch.label);
      expect(label).not.toBe(swatch.name);
      expect(label.startsWith("mascotPicker.")).toBe(false);
    }
  });
});
