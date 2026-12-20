// #4152: the message bar as the reference draws it: the placeholder in the
// skin's measured ink or the 4.5:1 default (#8472), on one line cut with an ellipsis, and the
// + and mic circles on a faint fill with a faint hairline (no visible ring)
// and a 16 px glyph, 8 px apart.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SKIN_SCHEMES } from "../lib/skin-families";
// @ts-expect-error a plain script module
import { skinTokens } from "../../scripts/check-skin-contrast.mjs";
import { skinBlockSheets } from "../../scripts/skin-stylesheets.mjs";
import { SECONDARY_CIRCLE, SECONDARY_GLYPH } from "./ComposerControls";

const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const actionBar = readFileSync(new URL("./Composer.tsx-parts/ComposerActionBar.tsx", import.meta.url), "utf8");
const editor = readFileSync(new URL("./Composer.tsx-parts/ComposerEditor.tsx", import.meta.url), "utf8");

/** The declarations of the first rule whose selector ends with `selector`. */
function rule(selector: RegExp): string {
  return css.match(new RegExp(`${selector.source}\\s*\\{([^}]*)\\}`))?.[1] ?? "";
}

describe("the message bar's look (#4152)", () => {
  it("paints the visible placeholder, the mirror's hint, in the bar's own ink on one line with an ellipsis", () => {
    // the textarea's own placeholder is transparent under the mirror: the
    // span MentionTextarea draws is the one a person sees
    const mirror = readFileSync(new URL("./MentionTextarea.tsx", import.meta.url), "utf8");
    expect(mirror).toMatch(/className="mention-editor-placeholder"/);
    // The editable field is nested below the sizing probe so both resizes
    // can be delivered in a single observer cycle.
    expect(rule(/\.mention-editor textarea:placeholder-shown::placeholder/)).toMatch(/color:\s*transparent/);
    const hint = rule(/\n\.mention-editor-placeholder/);
    expect(hint).toMatch(/color:\s*var\(--skin-composer-placeholder, var\(--composer-placeholder\)\)/);
    expect(hint).toMatch(/white-space:\s*nowrap/);
    expect(hint).toMatch(/text-overflow:\s*ellipsis/);
    // one rule says it: no second placeholder colour on the native field
    expect(css).not.toMatch(/\.chat-input-text::placeholder/);
    expect(editor).not.toMatch(/placeholder:text-ink/);
  });

  it("mixes the reference's alphas from the skin's ink, light skins at the light values", () => {
    // one selector list since #4198, so no line reads as the [data-skin] block
    const dark = rule(/:is\(:root, \[data-skin\]\)/);
    expect(dark).toMatch(/--composer-control-fill:\s*color-mix\(in srgb, var\(--color-ink\) 4%, transparent\)/);
    expect(dark).toMatch(/--composer-control-ring:\s*color-mix\(in srgb, var\(--color-ink\) 6%, transparent\)/);
    const lightSelector = css.match(/(:is\((?:\[data-skin="[a-z0-9-]+"\],\s*)+\[data-skin="[a-z0-9-]+"\]\))\s*\{\s*--composer-placeholder:/)?.[1] ?? "";
    const listed = [...lightSelector.matchAll(/data-skin="([a-z0-9-]+)"/g)].map((match) => match[1]).sort();
    // every skin SKIN_SCHEMES tags light, and only those: the one list, which
    // skins.test.ts keeps in step with the --code-color-scheme declarations of
    // styles.css and of the families' own sheets (src/styles/skins/*.css), so
    // a skin block in a family sheet cannot slip past this selector
    const light = Object.entries(SKIN_SCHEMES)
      .filter(([, scheme]) => scheme === "light")
      .map(([id]) => id)
      .sort();
    expect(light.length).toBeGreaterThan(0);
    expect(listed).toEqual(light);
    const lightRule = css.slice(css.indexOf(lightSelector) + lightSelector.length).match(/\{([^}]*)\}/)?.[1] ?? "";
    expect(lightRule).toMatch(/--composer-control-fill:\s*color-mix\(in srgb, var\(--color-ink\) 6%, transparent\)/);
    expect(lightRule).toMatch(/--composer-control-ring:\s*color-mix\(in srgb, var\(--color-ink\) 8%, transparent\)/);
  });

  it("keeps the Sagax placeholder and checks 4.5:1 outside the measured reference (#8472)", () => {
    const alpha = (body: string): number => {
      const found = /--composer-placeholder:\s*color-mix\(in srgb, var\(--color-ink\) (\d+)%, transparent\)/.exec(body);
      expect(found, `no --composer-placeholder mix in: ${body.slice(0, 120)}`).toBeTruthy();
      return Number(found?.[1]);
    };
    const darkPct = alpha(rule(/:is\(:root, \[data-skin\]\)/));
    const lightSelector = css.match(/(:is\((?:\[data-skin="[a-z0-9-]+"\],\s*)+\[data-skin="[a-z0-9-]+"\]\))\s*\{\s*--composer-placeholder:/)?.[1] ?? "";
    const lightPct = alpha(css.slice(css.indexOf(lightSelector) + lightSelector.length).match(/\{([^}]*)\}/)?.[1] ?? "");
    expect([lightPct, darkPct]).toEqual([63, 55]);
    const sheets = skinBlockSheets();
    const channel = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : (((v / 255) + 0.055) / 1.055) ** 2.4);
    const luminance = ([r, g, b]: number[]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    for (const [id, scheme] of Object.entries(SKIN_SCHEMES)) {
      const block = sheets.split(`[data-skin="${id}"] {`)[1]?.split("}")[0] ?? "";
      const override = /--skin-composer-placeholder:\s*([^;]+)/.exec(block)?.[1];
      // Reference parity (M-20261219-003): only the reference skin has measured
      // quaternary prompt ink in both modes (docs/design, #4152).
      if (id === "reference-light" || id === "reference-dark") {
        const pct = scheme === "light" ? 40 : 38;
        expect(override, id).toBe(`color-mix(in srgb, var(--color-ink) ${pct}%, transparent)`);
        continue;
      }
      expect(override, id).toBeUndefined();
      const tokens = skinTokens(sheets, id);
      const ink = /^#(..)(..)(..)/.exec(tokens["--color-ink"] ?? "")?.slice(1).map((part) => parseInt(part, 16));
      const ground = /^#(..)(..)(..)/.exec(tokens["--color-composer"] ?? "")?.slice(1).map((part) => parseInt(part, 16));
      expect(ink && ground, `${id}: no opaque ink or composer fill`).toBeTruthy();
      const pct = (scheme === "light" ? lightPct : darkPct) / 100;
      // color-mix(ink N%, transparent) composited on the opaque fill, as the
      // browser paints it, then the WCAG 2.x text ratio
      const flat = ink!.map((v, i) => v * pct + ground![i] * (1 - pct));
      const [hi, lo] = [luminance(flat), luminance(ground!)].sort((a, b) => b - a);
      expect((hi + 0.05) / (lo + 0.05), `${id}: placeholder under 4.5:1`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("draws the quiet circles without the field border's ring, glyphs at 16 px", () => {
    expect(SECONDARY_CIRCLE).toContain("shadow-[inset_0_0_0_0.5px_var(--composer-control-ring)]");
    expect(SECONDARY_CIRCLE).not.toContain("var(--color-border)");
    expect(SECONDARY_CIRCLE).toContain("bg-[var(--composer-control-fill)]");
    expect(SECONDARY_CIRCLE).toContain("size-7");
    expect(SECONDARY_GLYPH).toBe(16);
  });

  it("keeps the trailing controls 8 px apart", () => {
    expect(actionBar).toMatch(/data-composer-actions className="composer-band flex items-center gap-2\b/);
  });

  it("keeps one line of the bar at the reference's 44 px: 32 px band, 5 px above and below", () => {
    expect(editor).toMatch(/min-h-11 rounded-\[22px\] menu-edge[^"]*\bpx-2 py-\[5px\]/);
  });
});
