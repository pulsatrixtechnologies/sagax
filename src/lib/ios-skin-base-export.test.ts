// The iPad's base skin tokens (DesktopSkins.table) are generated from
// src/styles.css by scripts/ios-skin-base-export.mjs, never typed by hand.
// This fails when the generated Swift file is out of date; the repair is
// `node scripts/ios-skin-base-export.mjs`. (M-20261209-044: the iPad is
// identical to the Mac, skins included.)
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error a plain .mjs script with no declaration file
import { BASE_SKINS, CSS_PATH, KEYS, render, SWIFT_PATH } from "../../scripts/ios-skin-base-export.mjs";

describe("iPad base skin tokens", () => {
  it("DesktopSkinsData.swift is what the generator writes from src/styles.css", () => {
    const next: string = render(readFileSync(CSS_PATH, "utf8"));
    expect(readFileSync(SWIFT_PATH, "utf8")).toBe(next);
  });

  it("covers every base skin and every token key", () => {
    const text = readFileSync(SWIFT_PATH, "utf8");
    for (const id of BASE_SKINS as string[]) expect(text, id).toContain(`"${id}": [`);
    for (const key of KEYS as string[]) expect(text.split(`"${key}": "`).length - 1, key).toBe((BASE_SKINS as string[]).length);
  });
});
