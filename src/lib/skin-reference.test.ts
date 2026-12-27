// The reference design's family of the interface presets (M-20261217-036,
// lot S2): the "Sand" greys of the reference design's installed app in light
// and dark, the system font, black and white primary buttons, and its blue
// kept for the unread dot, the focus ring and the links. Sagax's shapes
// already follow the reference design (docs/design, section 8), so the theme
// is tokens and the face only: its sheet holds no structural rule. The app's
// name shows only as the family's label (SKINS, skin-families.ts).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error a plain script module
import { skinTokens } from "../../scripts/check-skin-contrast.mjs";
import { skinBlockSheets } from "../../scripts/skin-stylesheets.mjs";
import { autoPairs, findFamily, placeOfSkin, SKIN_SCHEMES } from "./skin-families";
import { SKINS } from "./skins";

const sheet = readFileSync(join(__dirname, "..", "styles", "skins", "reference.css"), "utf8");
const bubbles = readFileSync(join(__dirname, "..", "styles", "skin-bubble.css"), "utf8");
/** The bot's bubble the conversation paints (bg-bubble-bot), as the generated skin-bubble.css gives it. */
const botBubbleOf = (id: string) => new RegExp(`\\n\\[data-skin="${id}"\\]\\[data-skin="${id}"\\] \\{[^}]*--color-bubble-bot: ([^;]+);`).exec(bubbles)?.[1];
/** The person's bubble the conversation paints (bg-bubble-user), as the generated skin-bubble.css gives it. */
const userBubbleOf = (id: string) => new RegExp(`\\n\\[data-skin="${id}"\\]\\[data-skin="${id}"\\] \\{[^}]*--color-bubble-user: var\\(--brand-bubble-user, ([^;]+)\\);[^}]*--color-bubble-user-ink: var\\(--brand-bubble-user-ink, ([^;]+)\\);`).exec(bubbles)?.slice(1);
const tokens = (id: string): Record<string, string> => skinTokens(skinBlockSheets(), id) ?? {};
const pick = (id: string, names: string[]) => Object.fromEntries(names.map((name) => [name, tokens(id)[`--color-${name}`]]));

describe("the reference design's family", () => {
  it("is a family of its own, a light and a dark skin with Auto between them, named as its skins", () => {
    const family = findFamily("reference");
    expect(family?.name).toBe(SKINS.find((skin) => skin.id === "reference-light")?.name);
    expect(family?.variants).toEqual([{ id: "basic", light: "reference-light", dark: "reference-dark", group: "color" }]);
    expect([SKIN_SCHEMES["reference-light"], SKIN_SCHEMES["reference-dark"]]).toEqual(["light", "dark"]);
    expect(autoPairs()["reference-light"]).toEqual(["reference-light", "reference-dark"]);
    expect(placeOfSkin("reference-dark").family.id).toBe("reference");
  });

  it("wears the Sand greys of the app, its monochrome buttons and its blue for the unread and the focus", () => {
    expect(pick("reference-light", ["app", "panel", "raised", "sidebar", "ink", "accent", "unread", "focus"])).toEqual({
      app: "#fcfcfc", panel: "#f5f5f5", raised: "#ffffff", sidebar: "#f5f5f5", ink: "#1c1c1c", accent: "#1c1c1c", unread: "#1680f3", focus: "#1680f3",
    });
    expect(pick("reference-dark", ["app", "panel", "raised", "sidebar", "ink", "accent", "unread", "focus"])).toEqual({
      app: "#121212", panel: "#161616", raised: "#1f1f1f", sidebar: "#0e0e0e", ink: "#f5f5f5", accent: "#f5f5f5", unread: "#1884fc", focus: "#1884fc",
    });
  });

  // Review of #8334: the bubble was cut from the page (#ebebeb, #252525), not the app's own grey.
  it("paints the bot's bubble in the app's grey, set by its sheet (--skin-bot-bubble), not cut from the page", () => {
    expect([botBubbleOf("reference-light"), botBubbleOf("reference-dark")]).toEqual(["#eeeeee", "#1f1f1f"]);
  });

  // #8470: the dark skin's neutral accent made the generator cut the person's
  // bubble from the button colours (near white on dark ink); the sheet keeps
  // its own grey (--skin-user-bubble: own), so the theme's grey is what draws.
  it("keeps the person's bubble in the theme's own grey, dark in its grey and light in its accent", () => {
    expect(userBubbleOf("reference-dark")).toEqual(["#3b3b3b", "#f5f5f5"]);
    expect(userBubbleOf("reference-light")).toEqual(["#1c1c1c", "#ffffff"]);
  });

  // #8695: the reference colours a 1:1's messages and cards in the bot's
  // colour or keeps them black; the theme offers that choice by naming its
  // black, the grey above staying the dark skin's own bubble (a room).
  it("offers the accent choice of a 1:1 by naming its black, light and dark", () => {
    expect([tokens("reference-light")["--skin-accent-black"], tokens("reference-dark")["--skin-accent-black"]]).toEqual(["#1c1c1c", "#3b3b3b"]);
  });

  it("draws in the system font and holds tokens only, no structural rule", () => {
    for (const id of ["reference-light", "reference-dark"]) {
      const block = sheet.slice(sheet.indexOf(`[data-skin="${id}"] {`));
      expect(/--font-sans:\s*([^;]+);/.exec(block)?.[1], id).toMatch(/^-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif$/);
    }
    const selectors = [...sheet.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(^|\})\s*([^{}]+)\{/g)].map(([, , selector]) => selector.trim());
    expect(selectors).toEqual(['[data-skin="reference-light"]', '[data-skin="reference-dark"]']);
  });
});

// #9901: the Settings window's groups stand clear of its
// ground, and the secondary text on them keeps its contrast.
describe("the reference skins' settings groups", () => {
  const styles = readFileSync(join(__dirname, "..", "styles.css"), "utf8");
  const rgb = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  const mix = (top: string, ground: string, share: number) => rgb(top).map((value, i) => value * share + rgb(ground)[i]! * (1 - share));
  const luminance = (channels: number[]) => {
    const [r, g, b] = channels.map((value) => value / 255).map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const ratio = (a: number[], b: number[]) => {
    const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (high! + 0.05) / (low! + 0.05);
  };

  it.each(["reference-light", "reference-dark"])("%s: a group is 1.18:1 or more from the window, its secondary text 4.5:1 or more", (id) => {
    const block = /\[data-skin="reference-light"\]:root,\s*\[data-skin="reference-dark"\]:root\s*\{([^}]*)\}/.exec(styles)?.[1] ?? "";
    const share = Number(/--settings-card:\s*color-mix\(in srgb, var\(--color-ink\) ([\d.]+)%, var\(--color-app\)\)/.exec(block)?.[1]) / 100;
    const { "--color-app": app, "--color-ink": ink, "--color-ink-secondary": secondary } = tokens(id) as Record<string, string>;
    const card = mix(ink!, app!, share);
    expect(ratio(card, rgb(app!))).toBeGreaterThanOrEqual(1.18);
    const alpha = secondary!.length === 9 ? parseInt(secondary!.slice(7), 16) / 255 : 1;
    const text = rgb(secondary!.slice(0, 7)).map((value, i) => value * alpha + card[i]! * (1 - alpha));
    expect(ratio(text, card)).toBeGreaterThanOrEqual(4.5);
  });
});
