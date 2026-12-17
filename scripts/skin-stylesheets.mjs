// The stylesheets that hold the skins, listed once (M-20261217-036, lot S0 of
// the interface presets). Every skin tool reads them from here: the contrast
// check (check-skin-contrast.mjs), the switch and bubble generators
// (gen-switch-tokens.mjs, gen-bubble-tokens.mjs) and the tests that look up a
// skin's block. A skin family that brings more than tokens keeps its light and
// dark blocks and its structural rules in src/styles/skins/<family>.css,
// imported last by src/styles.css; it is read here with the others, so its
// skins are measured, generated and tested like a block of styles.css
// (src/lib/skin-family-sheets.test.ts).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The richer variants over the colour tints, each in its own file. */
const VARIANT_SHEETS = ["depth", "duo", "ambiance", "texture"];

const cssFiles = (dir) => (existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith(".css")).sort().map((name) => join(dir, name)) : []);
const read = (file) => readFileSync(file, "utf8");

/** The family sheets, src/styles/skins/<family>.css, by name. */
export function familySheets(root = ROOT) {
  return cssFiles(join(root, "src/styles/skins"));
}

/** Where the base skins' blocks live: src/styles.css, then each family sheet. */
export function skinBlockSheets(root = ROOT) {
  return [join(root, "src/styles.css"), ...familySheets(root)].map(read).join("\n");
}

/**
 * Every stylesheet the contrast check measures, in its order: src/styles.css,
 * the richer variants (full colours, duo-tones, moods, textures), Hibou 98's
 * Windows editions (src/styles/retro-editions/*.css, measured as retro98
 * tints), then the family sheets.
 */
export function skinStylesheets(root = ROOT) {
  return [
    join(root, "src/styles.css"),
    ...VARIANT_SHEETS.map((name) => join(root, `src/styles/skin-${name}.css`)),
    ...cssFiles(join(root, "src/styles/retro-editions")),
    ...familySheets(root),
  ].map(read).join("\n");
}
