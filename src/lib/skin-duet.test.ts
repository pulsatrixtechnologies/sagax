// The Claude Duet family of the interface presets (M-20261217-036, lot S3):
// one airy thread on an off-white ground, grey bubbles with large round
// corners and larger text, round white buttons with a fine ring, the message
// pill and a clay dot for the unread, sampled on the two images the app's
// maker published; the dark skin takes the maker's public dark steps.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error a plain script module
import { skinTokens } from "../../scripts/check-skin-contrast.mjs";
import { skinBlockSheets } from "../../scripts/skin-stylesheets.mjs";
import { autoPairs, findFamily, placeOfSkin, SKIN_SCHEMES } from "./skin-families";
import { contrastRatio } from "./color-contrast";
import { botCtaColors, ctaStyle } from "./voice-cta";

const sheet = readFileSync(join(__dirname, "..", "styles", "skins", "duet.css"), "utf8");
const bubbles = readFileSync(join(__dirname, "..", "styles", "skin-bubble.css"), "utf8");
/** The bot's bubble the conversation paints (bg-bubble-bot), as the generated skin-bubble.css gives it. */
const botBubbleOf = (id: string) => new RegExp(`\\n\\[data-skin="${id}"\\]\\[data-skin="${id}"\\] \\{[^}]*--color-bubble-bot: ([^;]+);`).exec(bubbles)?.[1];
const tokens = (id: string): Record<string, string> => skinTokens(skinBlockSheets(), id) ?? {};
const pick = (id: string, names: string[]) => Object.fromEntries(names.map((name) => [name, tokens(id)[`--color-${name}`]]));
const rule = (selector: string) => sheet.slice(sheet.indexOf(`${selector} {`), sheet.indexOf("}", sheet.indexOf(`${selector} {`)));
const BOTH = ':is([data-skin="duet-light"], [data-skin="duet-dark"])';

describe("the Claude Duet family", () => {
  it("is a family of its own, a light and a dark skin with Auto between them", () => {
    expect(findFamily("duet")?.name).toBe("Claude Duet");
    expect(findFamily("duet")?.variants).toEqual([{ id: "basic", light: "duet-light", dark: "duet-dark", group: "color" }]);
    expect([SKIN_SCHEMES["duet-light"], SKIN_SCHEMES["duet-dark"]]).toEqual(["light", "dark"]);
    expect(autoPairs()["duet-dark"]).toEqual(["duet-light", "duet-dark"]);
    expect(placeOfSkin("duet-light").family.id).toBe("duet");
  });

  it("wears the ground, the bubbles and the clay dot sampled on the published images", () => {
    expect(pick("duet-light", ["app", "card", "composer", "ink", "accent", "unread"])).toEqual({ app: "#f9f9f7", card: "#ededeb", composer: "#fbfbf9", ink: "#0b0b0b", accent: "#0b0b0b", unread: "#d97757" });
    expect(pick("duet-dark", ["app", "card", "ink", "accent", "unread"])).toEqual({ app: "#1f1e1d", card: "#30302e", ink: "#faf9f5", accent: "#faf9f5", unread: "#d97757" });
    // the bubble is painted by --color-bubble-bot, not --color-card (review of #8335: it rendered a cold #e8e8e8)
    expect([botBubbleOf("duet-light"), botBubbleOf("duet-dark")]).toEqual(["#ededeb", "#30302e"]);
  });

  it("separates dark phone surfaces only while the Duet tab layout is mounted", () => {
    const phone = rule(':root[data-skin="duet-dark"]:has([data-layout-tab-panel="chat"])');
    const dark = tokens("duet-dark");
    for (const [role, ground] of Object.entries({
      app: "#0b0b0b", card: "#232323", "bubble-bot": "#232323", waiting: "#20201e",
      draft: "#1a1a18", "draft-body": "#252523", sheet: "#151515", group: "#2c2c2c",
    })) {
      expect(phone).toContain(`--color-${role}: ${ground};`);
      for (const ink of ["ink", "ink-secondary", "ink-tertiary"]) {
        expect(contrastRatio(dark[`--color-${ink}`], ground), `${ink} on ${role}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(phone).not.toContain("--color-bubble-user");
  });

  it("draws an airy thread: large round bubbles, round white buttons, the message pill, the free face", () => {
    expect(rule(`${BOTH} [data-chat-bubble]`)).toMatch(/font-size: 16px;[\s\S]*line-height: 24px;[\s\S]*border-radius: 22px;/);
    expect(rule(`${BOTH} .ui-circle-button`)).toMatch(/background: var\(--circle-fill\);/);
    expect(rule(`${BOTH} [data-chat-header-center] > *`)).toMatch(/border-radius: 9999px;/);
    expect(rule(`${BOTH} [data-composer-box]`)).toMatch(/border-radius: 28px;/);
    for (const id of ["duet-light", "duet-dark"]) expect(/--font-sans:\s*([^;]+);/.exec(sheet.slice(sheet.indexOf(`[data-skin="${id}"] {`)))?.[1], id).toMatch(/^"Schibsted Grotesk", /);
  });

  it("gives the message pill its black Send and voice buttons over the bot's colour, inverted in dark", () => {
    // the composer tones its call to action with the bot's colour through an
    // inline --cta-fill (voice-cta.ts ctaStyle): the sheet paints that one
    // the skin's accent, and leaves a quiet (queued) or ending call alone
    expect(Object.keys(ctaStyle(botCtaColors("green")) ?? {})).toContain("--cta-fill");
    const cta = `${BOTH} :is([data-composer-send], [data-composer-voice])[style*="--cta-fill"]`;
    expect(rule(cta)).toMatch(/background: var\(--color-accent\);[\s\S]*color: var\(--color-accent-ink\);/);
    expect(rule(`${cta}:hover`)).toMatch(/background: var\(--color-accent-border\);/);
    expect(pick("duet-light", ["accent", "accent-ink"])).toEqual({ accent: "#0b0b0b", "accent-ink": "#ffffff" });
    expect(pick("duet-dark", ["accent", "accent-ink"])).toEqual({ accent: "#faf9f5", "accent-ink": "#141413" });
  });
});
