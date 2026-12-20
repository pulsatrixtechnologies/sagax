// The Dots family of the interface presets (M-20261217-036, lot S4): the look
// of ChatGPT with Dots in the published captures, a white page, round grey
// bubbles, the system font and a two-line message box, pure black in dark.
// Your bubble and Send take your bot's colour, as Dots gives them the dot's:
// through the rule Sagax already has, never a second one.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error a plain script module
import { skinTokens } from "../../scripts/check-skin-contrast.mjs";
import { skinBlockSheets } from "../../scripts/skin-stylesheets.mjs";
import { botBubbleVars, keepsOwnUserBubble } from "./bubble-colors";
import { autoPairs, findFamily, placeOfSkin, SKIN_SCHEMES } from "./skin-families";
import { botCtaColors, ctaStyle } from "./voice-cta";

const sheet = readFileSync(join(__dirname, "..", "styles", "skins", "dots.css"), "utf8");
const bubbles = readFileSync(join(__dirname, "..", "styles", "skin-bubble.css"), "utf8");
/** The bot's bubble the conversation paints (bg-bubble-bot), as the generated skin-bubble.css gives it. */
const botBubbleOf = (id: string) => new RegExp(`\\n\\[data-skin="${id}"\\]\\[data-skin="${id}"\\] \\{[^}]*--color-bubble-bot: ([^;]+);`).exec(bubbles)?.[1];
const tokens = (id: string): Record<string, string> => skinTokens(skinBlockSheets(), id) ?? {};
const pick = (id: string, names: string[]) => Object.fromEntries(names.map((name) => [name, tokens(id)[`--color-${name}`]]));
const BOTH = ':is([data-skin="dots-light"], [data-skin="dots-dark"])';
const rule = (selector: string) => sheet.slice(sheet.indexOf(`${selector} {`), sheet.indexOf("}", sheet.indexOf(`${selector} {`)));

describe("the Dots family", () => {
  it("is a family of its own, a light and a dark skin with Auto between them", () => {
    expect(findFamily("dots")?.name).toBe("Dots");
    // reason (D-20261206-089): #8718 gave the family its app's colour choice, so the
    // family's own look is now its first variant, not its only one (dots-appearance.test.ts holds the rest)
    expect(findFamily("dots")?.variants[0]).toEqual({ id: "basic", light: "dots-light", dark: "dots-dark", group: "color" });
    expect([SKIN_SCHEMES["dots-light"], SKIN_SCHEMES["dots-dark"]]).toEqual(["light", "dark"]);
    expect(autoPairs()["dots-light"]).toEqual(["dots-light", "dots-dark"]);
    expect(placeOfSkin("dots-dark").family.id).toBe("dots");
  });

  it("wears a white page and grey bubbles, pure black in dark", () => {
    expect(pick("dots-light", ["app", "card", "composer", "ink"])).toEqual({ app: "#ffffff", card: "#f3f3f3", composer: "#ffffff", ink: "#0d0d0d" });
    expect(pick("dots-dark", ["app", "sidebar", "card", "ink"])).toEqual({ app: "#000000", sidebar: "#000000", card: "#212121", ink: "#ffffff" });
    // the bubble is painted by --color-bubble-bot, not --color-card (review of #8337: #131313, barely seen on black)
    expect([botBubbleOf("dots-light"), botBubbleOf("dots-dark")]).toEqual(["#f3f3f3", "#212121"]);
  });

  it("gives your bubble and Send your bot's colour through the rule Sagax has", () => {
    // no bubble of its own: botBubbleVars fills the person's bubble from the bot's colour on the conversation
    // reason (D-20261206-089): the read stops at the end of the skin's own block; #8718 added, further down
    // the sheet, the flag a chosen colour sets (the family's own look still sets none)
    for (const id of ["dots-light", "dots-dark"]) expect(keepsOwnUserBubble(/--skin-user-bubble:\s*([^;]+);/.exec(rule(`[data-skin="${id}"]`))?.[1]), id).toBe(false);
    expect(botBubbleVars("#3c76f4")["--color-bubble-user"]).toMatch(/^#/);
    // the composer's call to action, toned for the bot by an inline --cta-fill
    // (voice-cta.ts ctaStyle), takes that same fill, so Send and the bubble match
    expect(Object.keys(ctaStyle(botCtaColors("blue")) ?? {})).toContain("--cta-fill");
    const cta = `${BOTH} :is([data-composer-send], [data-composer-voice])[style*="--cta-fill"]`;
    expect(rule(cta)).toMatch(/background: var\(--color-bubble-user\);[\s\S]*color: var\(--color-bubble-user-ink\);/);
    expect(rule(`${cta}:hover`)).toMatch(/background: color-mix\(in srgb, var\(--color-bubble-user\) \d+%, #000\);/);
  });

  it("draws round bubbles, the two-line message box and the bot's round pill", () => {
    expect(rule(`${BOTH} [data-chat-bubble]`)).toMatch(/font-size: 16px;[\s\S]*border-radius: 22px;/);
    expect(rule(`${BOTH} [data-composer-box]`)).toMatch(/border-radius: 24px;[\s\S]*box-shadow: 0 0 0 1px var\(--color-composer-ring\)/);
    expect(rule(`${BOTH} [data-chat-header-center] > *`)).toMatch(/border-radius: 9999px;/);
  });

  it("draws the app's lighter line icons", () => {
    expect(rule(`${BOTH} svg.lucide`)).toMatch(/stroke-width: 1\.75;/);
  });
});
