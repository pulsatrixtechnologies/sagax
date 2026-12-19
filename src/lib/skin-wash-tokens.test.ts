// The hover and selected washes (#8473): the presets' families (Grok, Claude,
// Dots, Duet) set `--wash-hover` and `--wash-selected`, the fills `bg-hover`,
// `bg-selected` and the secondary and icon buttons read, as a translucent wash
// of the skin's own ink, the way they set their sidebar row fills. Before the
// fix no sheet set them and every mode hovered and selected in Midnight's
// shared grey.
import { describe, expect, it } from "vitest";
// @ts-expect-error a plain script module
import { skinTokens } from "../../scripts/check-skin-contrast.mjs";
import { skinBlockSheets } from "../../scripts/skin-stylesheets.mjs";

const tokens = (id: string): Record<string, string> => skinTokens(skinBlockSheets(), id) ?? {};

describe("the hover and selected washes (#8473)", () => {
  for (const family of ["reference", "claude", "dots", "duet"]) {
    for (const mode of ["light", "dark"]) {
      const id = `${family}-${mode}`;
      it(`${id} washes its hover and selected with a translucent wash of its own ink`, () => {
        const tokensOf = tokens(id);
        const ink = tokensOf["--color-ink"];
        const hover = tokensOf["--wash-hover"];
        const selected = tokensOf["--wash-selected"];
        expect(hover, `${id} --wash-hover`).toMatch(/^#[0-9a-f]{8}$/);
        expect(selected, `${id} --wash-selected`).toMatch(/^#[0-9a-f]{8}$/);
        // the same RGB as the mode's ink, below fully opaque: a wash, not a fill
        expect(hover.slice(0, 7)).toBe(ink.slice(0, 7));
        expect(selected.slice(0, 7)).toBe(ink.slice(0, 7));
        expect(Number.parseInt(hover.slice(7), 16)).toBeGreaterThan(0);
        expect(Number.parseInt(selected.slice(7), 16)).toBeLessThan(255);
      });
    }
  }
});