import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { APP_ICON_CHOICES, DEFAULT_APP_ICON_ID } from "../src/lib/app-icon-choices";
import {
  ASSET_DIR, CATALOG_SWIFT, DEFAULT_ID, PROJECT_SPEC, STRINGS_TABLE,
  iconName, previewName, projectSpec, stringTable, swiftCatalog,
} from "./ios-app-icons.mjs";

// The iPhone and iPad offer the desktop's app icons: a desktop choice added,
// renamed or removed without `node scripts/generate-ios-app-icons.mjs` fails here.
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative: string) => readFileSync(join(root, relative), "utf8");
const words = (name: string) => JSON.parse(read(`src/locales/${name}.json`)) as Record<string, string>;
const choices = APP_ICON_CHOICES.map(({ id, labelKey, art }) => ({ id, labelKey, art }));

describe("iPhone and iPad app icons", () => {
  it("keeps the desktop's default as the app's own icon", () => {
    expect(DEFAULT_ID).toBe(DEFAULT_APP_ICON_ID);
    expect(iconName(DEFAULT_APP_ICON_ID)).toBeNull();
  });

  it("has the Swift list, the names and the build setting of the desktop's choices", () => {
    expect(read(CATALOG_SWIFT)).toBe(swiftCatalog(choices));
    expect(read(STRINGS_TABLE)).toBe(stringTable(choices, { en: words("en"), fr: words("fr"), "pt-BR": words("pt-br") }));
    const spec = read(PROJECT_SPEC);
    expect(spec).toBe(projectSpec(spec, choices));
  });

  it("ships an opaque icon and a thumbnail for every choice, and nothing else", () => {
    const expected = APP_ICON_CHOICES.flatMap(({ id }) => [
      `${previewName(id)}.imageset`,
      ...(iconName(id) ? [`${iconName(id)}.appiconset`] : []),
    ]);
    expect(readdirSync(join(root, ASSET_DIR)).filter((name) => name !== "Contents.json").sort()).toEqual(expected.sort());
    for (const name of expected) {
      const icon = name.endsWith(".appiconset");
      const file = join(root, ASSET_DIR, name, icon ? "icon.png" : "preview.png");
      expect(existsSync(file), file).toBe(true);
      const png = readFileSync(file);
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual(icon ? [1024, 1024] : [192, 192]);
      // colour type 2: RGB, no alpha channel, as App Store Connect asks
      expect(png[25]).toBe(2);
    }
  });
});
