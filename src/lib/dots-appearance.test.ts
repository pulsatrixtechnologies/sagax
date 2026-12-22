// #8718: the Dots theme follows its app's published appearance controls: a
// contrast apart from light and dark (System, Medium, Increased), one colour
// choice for the bubbles and the buttons together (a custom value included),
// and a text size moved by minus, plus and Reset with its chords. The
// contrast is proven by measure: every pair of running text in the Increased
// look reads at 4.5:1 or more, in light and in dark. Nothing here reaches
// another theme: the last block holds that.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error a plain script module
import { skinTokens } from "../../scripts/check-skin-contrast.mjs";
import { skinBlockSheets } from "../../scripts/skin-stylesheets.mjs";
import { applyAccessibility, contrastChoice, CONTRAST_CHOICES, standardContrast, standardTextSize, TEXT_SIZE_CHOICES, TEXT_SIZE_ZOOM, textSizeChoice } from "./accessibility-preferences";
import { contrastRatio } from "./color-contrast";
import { customSheet, customTokens } from "./custom-colours";
import { DOTS_CONTRAST_CHOICES, DOTS_TEXT_SIZES, dotsContrastHigh, dotsTextSizeKey, dotsWorn, stepDotsTextSize } from "./dots-appearance";
import { shortcutGroupsFor, SHORTCUT_GROUPS } from "./keyboard-shortcuts";
import { shortcutGroupsForChords } from "./layout-chords";
import { findFamily, normalizeWorn, placeOfSkin, SKIN_COLOR_TINTS, SKIN_FAMILIES } from "./skin-families";

const sheet = readFileSync(join(__dirname, "..", "styles", "skins", "dots.css"), "utf8");
const bubbles = readFileSync(join(__dirname, "..", "styles", "skin-bubble.css"), "utf8");
const SKINS = ["dots-light", "dots-dark"] as const;
const TEXT = 4.5;

const declarations = (body: string): Record<string, string> => Object.fromEntries([...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [name!, value!.trim()]));
const block = (css: string, selector: string): Record<string, string> => {
  const at = css.indexOf(`\n${selector} {`);
  expect(at, selector).toBeGreaterThan(-1);
  return declarations(css.slice(at, css.indexOf("}", at)));
};
/** The generated bubble of a skin (and a colour): `var(--brand-…, #hex)` read as its hex. */
const bubbleOf = (skin: string, tint?: string): Record<string, string> => {
  const raw = block(bubbles, `[data-skin="${skin}"][data-skin="${skin}"]${tint ? `[data-skin-tint="${tint}"]` : ""}`);
  return Object.fromEntries(Object.entries(raw).map(([name, value]) => [name, /#[0-9a-f]{6}/i.exec(value)?.[0] ?? value]));
};
/** The tokens as worn with Increased contrast: the skin, its colour, the app-wide rule (secondary text becomes the ink), then this sheet's block. */
const increased = (skin: string, tint?: string): Record<string, string> => {
  const base: Record<string, string> = { ...skinTokens(skinBlockSheets(), tint ? `${skin}+${tint}` : skin), ...bubbleOf(skin, tint) };
  const high = block(sheet, `[data-skin="${skin}"][data-contrast="high"]:not(#a11y)`);
  const ink = high["--color-ink"] ?? base["--color-ink"]!;
  return { ...base, "--color-ink-secondary": ink, "--color-ink-tertiary": ink, "--color-sidebar-ink-secondary": high["--color-sidebar-ink"] ?? base["--color-sidebar-ink"]!, ...high };
};

describe("Dots: contrast apart from light and dark", () => {
  it("offers System, Medium and Increased, System following the device", () => {
    expect(DOTS_CONTRAST_CHOICES).toEqual(["system", "medium", "high"]);
    expect([dotsContrastHigh("high", false), dotsContrastHigh("medium", true), dotsContrastHigh("system", true), dotsContrastHigh("system", false)]).toEqual([true, false, true, false]);
  });

  it("reads running text at 4.5:1 or more with Increased contrast, in light and in dark", () => {
    for (const skin of SKINS) {
      const t = increased(skin);
      const pairs: Array<[string, string, string]> = [
        ["ink on the page", t["--color-ink"]!, t["--color-app"]!],
        ["ink on the panel", t["--color-ink"]!, t["--color-panel"]!],
        ["ink on a card", t["--color-ink"]!, t["--color-card"]!],
        ["ink in the message box", t["--color-ink"]!, t["--color-composer"]!],
        ["ink on the dot's bubble", t["--color-ink"]!, t["--color-bubble-bot"]!],
        ["secondary text on the page", t["--color-ink-secondary"]!, t["--color-app"]!],
        ["secondary text on the dot's bubble", t["--color-ink-secondary"]!, t["--color-bubble-bot"]!],
        ["the sidebar's text", t["--color-sidebar-ink"]!, t["--color-sidebar"]!],
        ["the sidebar's secondary text", t["--color-sidebar-ink-secondary"]!, t["--color-sidebar"]!],
        ["your bubble's text", t["--color-bubble-user-ink"]!, t["--color-bubble-user"]!],
        ["a button's label", t["--color-accent-ink"]!, t["--color-accent"]!],
        ["a link on the page", t["--color-accent-text"]!, t["--color-app"]!],
        ["a link on the dot's bubble", t["--color-accent-text"]!, t["--color-bubble-bot"]!],
        ["success text", t["--color-success"]!, t["--color-app"]!],
        ["danger text", t["--color-danger"]!, t["--color-app"]!],
        ["warning text", t["--color-warning"]!, t["--color-app"]!],
      ];
      for (const [what, fore, back] of pairs) expect(contrastRatio(fore, back), `${skin}: ${what} (${fore} on ${back})`).toBeGreaterThanOrEqual(TEXT);
      // the body text itself goes past AAA (7:1) on the page and on a bubble
      expect(contrastRatio(t["--color-ink"]!, t["--color-bubble-bot"]!), `${skin}: ink on the bubble`).toBeGreaterThanOrEqual(7);
    }
  });

  it("raises what Medium draws: the bubble stands further from the page, links and states read stronger", () => {
    for (const skin of SKINS) {
      const medium: Record<string, string> = { ...skinTokens(skinBlockSheets(), skin), ...bubbleOf(skin) };
      const high = increased(skin);
      expect(contrastRatio(high["--color-bubble-bot"]!, high["--color-app"]!), `${skin}: bubble against the page`).toBeGreaterThan(contrastRatio(medium["--color-bubble-bot"]!, medium["--color-app"]!));
      for (const name of ["--color-accent-text", "--color-success", "--color-danger", "--color-warning"]) {
        expect(contrastRatio(high[name]!, high["--color-app"]!), `${skin}: ${name}`).toBeGreaterThan(contrastRatio(medium[name]!, medium["--color-app"]!));
      }
    }
    expect(sheet).toContain(':is([data-skin="dots-light"], [data-skin="dots-dark"])[data-contrast="high"] [data-chat-bubble] {');
  });

  it("keeps every colour's bubble and button readable with Increased contrast too", () => {
    for (const skin of SKINS) for (const tint of SKIN_COLOR_TINTS) {
      const t = increased(skin, tint);
      expect(contrastRatio(t["--color-bubble-user-ink"]!, t["--color-bubble-user"]!), `${skin}+${tint}: your bubble`).toBeGreaterThanOrEqual(TEXT);
      expect(contrastRatio(t["--color-accent-ink"]!, t["--color-accent"]!), `${skin}+${tint}: a button`).toBeGreaterThanOrEqual(TEXT);
      expect(contrastRatio(t["--color-accent-text"]!, t["--color-app"]!), `${skin}+${tint}: a link`).toBeGreaterThanOrEqual(TEXT);
    }
  });
});

describe("Dots: one colour for the bubbles and the buttons", () => {
  it("has the family's own look, five colours and a custom value, and nothing else", () => {
    const dots = findFamily("dots")!;
    expect(dots.variants.map((variant) => variant.id)).toEqual(["basic", ...SKIN_COLOR_TINTS, "custom"]);
    expect(dots.variants.every((variant) => variant.group === "color" && variant.light === "dots-light" && variant.dark === "dots-dark")).toBe(true);
    expect(dots.accentOnly).toBe(true);
    expect(placeOfSkin("dots-dark", "green").variant.id).toBe("green");
    expect(placeOfSkin("dots-light", "custom:#7c5cff").variant.id).toBe("custom");
    // a duo-tone or a mood is not a colour of this family: the tint is dropped
    expect(normalizeWorn("dots-light", "aurore")).toEqual({ skin: "dots-light", tint: null });
  });

  it("recolours your bubble, Send and the buttons together, and stops your bot's colour repainting them", () => {
    for (const skin of SKINS) for (const tint of SKIN_COLOR_TINTS) {
      const tokens = skinTokens(skinBlockSheets(), `${skin}+${tint}`) as Record<string, string>;
      const base = skinTokens(skinBlockSheets(), skin) as Record<string, string>;
      expect(tokens["--color-accent"], `${skin}+${tint}: the buttons`).not.toBe(base["--color-accent"]);
      // the bubble is cut from that same accent (gen-bubble-tokens.mjs): one hue, never a bubble-only colour
      expect(bubbleOf(skin, tint)["--color-bubble-user"], `${skin}+${tint}: the bubble`).not.toBe(bubbleOf(skin)["--color-bubble-user"]);
      // the dot's own bubble stays the family's grey
      expect(bubbleOf(skin, tint)["--color-bubble-bot"]).toBe(bubbleOf(skin)["--color-bubble-bot"]);
    }
    expect(block(sheet, ':is([data-skin="dots-light"], [data-skin="dots-dark"])[data-skin-tint]')).toEqual({ "--skin-user-bubble": "own" });
  });

  it("takes a custom value on both skins, with no Full intensity", () => {
    const css = customSheet("custom:#7c5cff");
    for (const skin of SKINS) {
      expect(css).toContain(`[data-skin="${skin}"][data-skin="${skin}"][data-skin-tint="custom"] {`);
      expect(css).not.toContain(`[data-skin="${skin}"][data-skin="${skin}"][data-skin-tint="custom"][data-skin-depth="full"]`);
    }
    // the dot's bubble stays the family's grey under a custom value too
    expect(customTokens("dots-dark", { kind: "custom", color: "#7c5cff" })["--color-bubble-bot"]).toBeUndefined();
    expect(customTokens("midnight", { kind: "custom", color: "#7c5cff" })["--color-bubble-bot"]).toMatch(/^#/);
    // the colour families keep theirs
    expect(css).toContain('[data-skin="midnight"][data-skin="midnight"][data-skin-tint="custom"][data-skin-depth="full"]');
  });
});

describe("Dots: text size by minus, plus and Reset", () => {
  it("walks the steps and holds at the ends", () => {
    expect(DOTS_TEXT_SIZES).toEqual(["small", "default", "large", "xlarge"]);
    expect([stepDotsTextSize("default", -1), stepDotsTextSize("small", -1), stepDotsTextSize("default", 1), stepDotsTextSize("xlarge", 1), stepDotsTextSize("nope", 1)]).toEqual(["small", "small", "large", "xlarge", "large"]);
    expect(TEXT_SIZE_ZOOM.small).toBeLessThan(1);
    expect(sheet).toMatch(/\[data-text-size="small"\]:not\(\[data-zoom-native\]\) \{\s*zoom: 0\.9;/);
  });

  it("reads Command (Ctrl elsewhere) with plus, minus and 0", () => {
    const press = (key: string, more: Partial<KeyboardEvent> = {}) => ({ key, metaKey: false, ctrlKey: false, altKey: false, isComposing: false, defaultPrevented: false, ...more });
    expect(dotsTextSizeKey(press("0", { metaKey: true }), true)).toBe("reset");
    expect(dotsTextSizeKey(press("=", { metaKey: true }), true)).toBe("larger");
    expect(dotsTextSizeKey(press("+", { metaKey: true }), true)).toBe("larger");
    expect(dotsTextSizeKey(press("-", { metaKey: true }), true)).toBe("smaller");
    expect(dotsTextSizeKey(press("0", { ctrlKey: true }), false)).toBe("reset");
    expect(dotsTextSizeKey(press("0", { ctrlKey: true }), true), "Ctrl is not the Mac's chord").toBeNull();
    expect(dotsTextSizeKey(press("0"), true)).toBeNull();
    expect(dotsTextSizeKey(press("0", { metaKey: true, altKey: true }), true)).toBeNull();
  });

  it("lists the reset chord in the shortcuts sheet while Dots is worn", () => {
    const ids = (dots: boolean) => shortcutGroupsFor("enter", dots).find((group) => group.id === "window")!.items.map((item) => item.id);
    expect(ids(true)).toEqual(["zoom", "full-screen", "reset-text-size"]);
    const reset = shortcutGroupsFor("mod-enter", true).flatMap((group) => group.items).find((item) => item.id === "reset-text-size")!;
    expect([reset.macKeys, reset.winKeys]).toEqual([["⌘", "0"], ["Ctrl", "0"]]);
    // the sheet reads the catalog through the layout's chords (#8697): the row rides both lists, and only under Dots
    const sheetIds = (chords: "sagax" | "grok", dots?: boolean) => shortcutGroupsForChords("enter", chords, dots).flatMap((group) => group.items).map((item) => item.id);
    for (const chords of ["sagax", "grok"] as const) {
      expect(sheetIds(chords, true), chords).toContain("reset-text-size");
      expect(sheetIds(chords, true).filter((id) => id !== "reset-text-size"), chords).toEqual(sheetIds(chords));
    }
  });
});

describe("only in Dots: every other theme and the default layout keep their own", () => {
  const rootOf = (skin: string) => {
    const attributes = new Map<string, string>([["data-skin", skin]]);
    return { attributes, root: { getAttribute: (name: string) => attributes.get(name) ?? null, setAttribute: (name: string, value: string) => attributes.set(name, value), removeAttribute: (name: string) => attributes.delete(name) } as unknown as HTMLElement };
  };
  beforeEach(() => {
    const data = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value), removeItem: (key: string) => data.delete(key), clear: () => data.clear(), key: () => null, length: 0 });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("knows Dots by its two skins", () => {
    expect(["dots-light", "dots-dark", "pulsatrix", "claude-light", "duet-dark", "reference-light"].map((skin) => dotsWorn(rootOf(skin).root))).toEqual([true, true, false, false, false, false]);
  });

  it("applies Medium and the smaller step under Dots, and reads them as the defaults elsewhere", () => {
    contrastChoice.set("medium");
    textSizeChoice.set("small");
    const dots = rootOf("dots-light");
    applyAccessibility(dots.root);
    expect([dots.attributes.get("data-contrast"), dots.attributes.get("data-text-size")]).toEqual([undefined, "small"]);
    for (const skin of ["pulsatrix", "pulsatrix-light", "claude-light", "reference-dark", "duet-light"]) {
      const other = rootOf(skin);
      applyAccessibility(other.root);
      expect([...other.attributes.keys()], skin).toEqual(["data-skin"]);
    }
    contrastChoice.set("high");
    textSizeChoice.set("large");
    for (const skin of ["dots-dark", "pulsatrix"]) {
      const worn = rootOf(skin);
      applyAccessibility(worn.root);
      expect([worn.attributes.get("data-contrast"), worn.attributes.get("data-text-size")], skin).toEqual(["high", "large"]);
    }
  });

  it("keeps the other themes' rows at their two and three choices", () => {
    expect(CONTRAST_CHOICES).toEqual(["system", "high"]);
    expect(TEXT_SIZE_CHOICES).toEqual(["default", "large", "xlarge"]);
    expect([standardContrast("medium"), standardContrast("high"), standardTextSize("small"), standardTextSize("xlarge")]).toEqual(["system", "high", "default", "xlarge"]);
  });

  it("keeps the shortcuts catalog and the other preset themes as they were", () => {
    expect(shortcutGroupsFor("enter")).toBe(SHORTCUT_GROUPS);
    expect(SHORTCUT_GROUPS.flatMap((group) => group.items).some((item) => item.id === "reset-text-size")).toBe(false);
    for (const id of ["claude", "reference", "duet"] as const) expect(findFamily(id)!.variants.map((variant) => variant.id), id).toEqual(["basic"]);
    expect(SKIN_FAMILIES.filter((family) => family.accentOnly).map((family) => family.id)).toEqual(["sagax", "dots"]);
    // the sheet's colour, contrast and text size rules all name a Dots skin
    const added = sheet.slice(sheet.indexOf("The colour choice (#8718)"));
    for (const selector of added.match(/^[^\s/*}][^{]*\{/gm) ?? []) expect(selector, selector).toMatch(/data-skin="dots-(light|dark)"/);
  });
});
