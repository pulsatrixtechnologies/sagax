// The Claude family of the interface presets (M-20261217-036, lot S1): the
// Claude Mac app's neutral greys in light and dark, never its ivory paper
// (D-20261217-025), the replies in a sans as in the app, and the person's
// bubble in the skin's own grey, never the accent's nor a bot's colour.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error a plain script module
import { skinTokens } from "../../scripts/check-skin-contrast.mjs";
import { skinBlockSheets } from "../../scripts/skin-stylesheets.mjs";
import { botBubbleVars, keepsOwnUserBubble } from "./bubble-colors";
import { autoPairs, findFamily, placeOfSkin, SKIN_SCHEMES } from "./skin-families";

const ROOT = join(__dirname, "..", "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const tokens = (id: string): Record<string, string> => skinTokens(skinBlockSheets(), id) ?? {};
const block = (css: string, selector: string) => css.slice(css.indexOf(`${selector} {`), css.indexOf("\n}", css.indexOf(`${selector} {`)));

describe("the Claude family", () => {
  it("is a family of its own, a light and a dark skin with Auto between them", () => {
    const family = findFamily("claude");
    expect(family?.name).toBe("Claude");
    expect(family?.variants).toEqual([{ id: "basic", light: "claude-light", dark: "claude-dark", group: "color" }]);
    expect([SKIN_SCHEMES["claude-light"], SKIN_SCHEMES["claude-dark"]]).toEqual(["light", "dark"]);
    expect(autoPairs()["claude-dark"]).toEqual(["claude-light", "claude-dark"]);
    expect(placeOfSkin("claude-light").family.id).toBe("claude");
  });

  it("wears the greys measured on the app, neutral in light and dark (D-20261217-025)", () => {
    const pick = (id: string) => Object.fromEntries(["app", "panel", "sidebar", "card", "composer", "ink", "ink-secondary"].map((name) => [name, tokens(id)[`--color-${name}`]]));
    // two steps nudged for the contrast gate: the dark pane (#171717 is 1.02:1 on the conversation) and
    // the light secondary ink (#5e5e5e is 4.2:1 on a selected row)
    expect(pick("claude-dark")).toEqual({ app: "#191919", panel: "#151515", sidebar: "#262626", card: "#202020", composer: "#303030", ink: "#f0f0f0", "ink-secondary": "#a1a1a1" });
    expect(pick("claude-light")).toEqual({ app: "#ffffff", panel: "#f9f9f9", sidebar: "#fafafa", card: "#f3f3f3", composer: "#ffffff", ink: "#0b0b0b", "ink-secondary": "#595959" });
    // no ivory: every ground, ink and bubble is a grey (r = g = b)
    for (const id of ["claude-light", "claude-dark"]) {
      for (const name of ["app", "panel", "raised", "raised-hover", "card", "menu", "inset", "control", "sidebar", "sidebar-ink", "ink", "ink-secondary", "ink-tertiary", "composer", "bubble-user", "bubble-user-ink", "hairline"]) {
        const hex = tokens(id)[`--color-${name}`] ?? "";
        expect(hex.slice(1, 3) === hex.slice(3, 5) && hex.slice(3, 5) === hex.slice(5, 7), `${id} ${name} ${hex}`).toBe(true);
      }
    }
  });

  it("keeps the reply size and optional serif while streaming and in rooms", () => {
    const sheet = read("src/styles/skins/claude.css");
    const prose = ':is([data-live-reply], [data-room-view]) [data-chat-bubble] .chat-md';
    const skins = ':is([data-skin="claude-light"], [data-skin="claude-dark"])';
    const size = block(sheet, `${skins} ${prose}`);
    expect(size).toContain("font-size: 16px;");
    expect(size).toContain("line-height: 22px;");
    expect(block(sheet, `:root[data-response-font="serif"]${skins} ${prose}`)).toContain("var(--font-serif-stack)");
  });

  it("draws the replies in a sans, the closest free face, never a serif", () => {
    const sheet = read("src/styles/skins/claude.css");
    for (const id of ["claude-light", "claude-dark"]) {
      const stack = /--font-sans:\s*([^;]+);/.exec(block(sheet, `[data-skin="${id}"]`))?.[1] ?? "";
      expect(stack.startsWith('"Schibsted Grotesk"'), id).toBe(true);
      expect(stack, id).not.toMatch(/(?<!sans-)serif|Georgia|Literata/i);
    }
    expect(sheet).toMatch(/:is\(\[data-skin="claude-light"\], \[data-skin="claude-dark"\]\) \[data-retro-role="bot"\] :is\(\.chat-md, \.chat-text\),[^{]*\{[^}]*font-size: 16px;/);
  });

  it("keeps the person's bubble in the skin's grey: the generated sheet, a room, never a bot's colour", () => {
    const sheet = read("src/styles/skins/claude.css");
    for (const id of ["claude-light", "claude-dark"]) expect(block(sheet, `[data-skin="${id}"]`), id).toMatch(/--skin-user-bubble: own;/);
    const bubbles = read("src/styles/skin-bubble.css");
    expect(block(bubbles, '[data-skin="claude-light"][data-skin="claude-light"]')).toMatch(/--color-bubble-user: var\(--brand-bubble-user, #f3f3f3\);[\s\S]*--color-bubble-user-ink: var\(--brand-bubble-user-ink, #0b0b0b\);/);
    expect(block(bubbles, '[data-skin="claude-dark"][data-skin="claude-dark"]')).toMatch(/--color-bubble-user: var\(--brand-bubble-user, #303030\);[\s\S]*--color-bubble-user-ink: var\(--brand-bubble-user-ink, #f0f0f0\);/);
    // a neutral accent sends a room's bubble to the brand's colour; this one keeps its grey there too
    expect(bubbles).not.toContain('[data-skin="claude-light"][data-skin="claude-light"] [data-room-bubble]');
    expect(keepsOwnUserBubble(" own ")).toBe(true);
    expect(keepsOwnUserBubble("")).toBe(false);
    expect(botBubbleVars("#3c76f4", true)).toEqual({});
    expect(botBubbleVars("#3c76f4")["--color-bubble-user"]).toMatch(/^#/);
  });

});
