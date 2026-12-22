// The Sagax theme's code, mentions and trophy, measured from the stylesheet's
// own shares: text at 4.5:1 (WCAG 1.4.3), glyphs at 3:1 (WCAG 1.4.11).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import githubLight from "shiki/themes/github-light-default.mjs";
import { readableLightTheme } from "../components/chat-code-highlight";
import { userBubble } from "./bubble-colors";
import { contrastRatio, mixSrgb } from "./color-contrast";
import { MAUS_COLORS } from "./mascot";

const css = readFileSync(join(__dirname, "..", "styles.css"), "utf8");
const bubbles = readFileSync(join(__dirname, "..", "styles", "skin-bubble.css"), "utf8");

function block(selector: string, sheet = css): Record<string, string> {
  const at = sheet.indexOf(`\n${selector} {`);
  if (at < 0) return {};
  const body = sheet.slice(at, sheet.indexOf("}", at)).replace(/\/\*[\s\S]*?\*\//g, "");
  return Object.fromEntries([...body.matchAll(/([\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
}

/** The shares of a declaration's color-mix()es, outermost first. */
const shares = (value: string | undefined) => [...(value ?? "").matchAll(/(\d+(?:\.\d+)?)%/g)].map((m) => Number(m[1]) / 100);

const TINTS = ["", "red", "pink", "blue", "green"];
const PAIR = ':is([data-skin="sagax-light"], [data-skin="sagax-dark"])';
const base = (skin: string) => block(`[data-skin="${skin}"]`);
const worn = (skin: string, tint: string) => ({ ...base(skin), ...(tint ? block(`[data-skin="${skin}"][data-skin-tint="${tint}"]`) : {}) });

describe("a light code block on Sagax", () => {
  it("keeps every token, the line numbers and a marked line's number at 4.5:1", () => {
    const light = base("sagax-light");
    const ground = block('[data-skin="sagax-light"] [data-code-block]')["--color-inset"] ?? light["--color-inset"]!;
    const colors = (readableLightTheme(githubLight).tokenColors ?? []).map((rule) => rule.settings?.foreground).filter((c): c is string => /^#[0-9a-f]{6}$/i.test(c ?? ""));
    expect(colors.length).toBeGreaterThan(5);
    for (const color of colors) expect(contrastRatio(color, ground), `${color} on ${ground}`).toBeGreaterThanOrEqual(4.5);
    const opacity = Number(block('[data-skin="sagax-light"] .code-fence .code-gutter').opacity ?? block(".code-fence .code-gutter").opacity);
    expect(contrastRatio(mixSrgb(light["--color-ink-secondary"]!, ground, opacity), ground), "line number").toBeGreaterThanOrEqual(4.5);
    // a marked line: its words and its number, on the raised band or the accent's 13% wash
    const raised = block('[data-skin="sagax-light"] .code-fence .line.hl .code-gutter').background === "var(--color-raised)";
    for (const tint of TINTS) {
      const tokens = worn("sagax-light", tint);
      const marked = raised ? tokens["--color-raised"]! : mixSrgb(tokens["--color-accent"]!, ground, 0.13);
      for (const color of [tokens["--color-accent-text"]!, ...colors]) expect(contrastRatio(color, marked), `${tint} ${color} on a marked line`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("mentions on Sagax", () => {
  it("read at 4.5:1 in the person's own bubble, for every bot, person, theme colour and room colour", () => {
    const rule = block(`${PAIR} .bg-bubble-user .mention-highlight`);
    const inherited = block(".mention-highlight");
    const inset = shares(block(".bg-bubble-user")["--color-inset"])[0]!;
    const own = [...bubbles.matchAll(/data-skin="sagax[^{]*\{[^}]*?brand-bubble-user, (#\w+)[^}]*?user-ink, (#\w+)[^}]*?well, (#\w+)/g)].map((m) => ({ user: m[1]!, userInk: m[2]!, userWell: m[3]! }));
    expect(own).toHaveLength(10);
    const fills = [...own, ...Object.values(MAUS_COLORS).map((color) => userBubble(color)), ...["#ffffff", "#999999", "#555555"].map((color) => userBubble(color))];
    for (const { user, userInk, userWell } of fills) {
      // the pole opposite the ink, as `rgb(from ink calc(255 - r) ...)` draws it
      const pole = `#${[1, 3, 5].map((i) => (255 - parseInt(userInk.slice(i, i + 2), 16)).toString(16).padStart(2, "0")).join("")}`;
      for (const mention of [...Object.values(MAUS_COLORS), userInk]) {
        const [tint, depth] = shares(rule.background);
        const chip = rule.background
          ? mixSrgb(mention, mixSrgb(pole, user, depth!), tint!)
          : mixSrgb(mention, mixSrgb(userWell, user, inset), shares(inherited.background)[0]!);
        const ink = rule.color ? userInk : mixSrgb(mention, userInk, shares(inherited.color)[0]!);
        expect(contrastRatio(ink, chip), `${mention} in ${user}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("read at 4.5:1 on the page's own surfaces, the viewer's own included", () => {
    const inherited = block(".mention-highlight");
    const person = shares(block(".mention-person").background)[0]!;
    for (const skin of ["sagax-light", "sagax-dark"]) {
      const self = shares(block(`[data-skin="${skin}"] .mention-person.mention-me`).background ?? block(".mention-person.mention-me").background)[0]!;
      for (const tint of TINTS) {
        const tokens = worn(skin, tint);
        const [ink, inset, accent] = [tokens["--color-ink"]!, tokens["--color-inset"]!, tokens["--color-accent"]!];
        const pair = (color: string, wash: number) => contrastRatio(mixSrgb(color, ink, shares(inherited.color)[0]!), mixSrgb(color, inset, wash));
        for (const color of Object.values(MAUS_COLORS)) expect(pair(color, shares(inherited.background)[0]!), `${skin} ${tint} ${color}`).toBeGreaterThanOrEqual(4.5);
        expect(pair(accent, person), `${skin} ${tint} person`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(ink, mixSrgb(accent, inset, self)), `${skin} ${tint} me`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe("the trophy on Sagax", () => {
  it("holds 3:1 on the page, the cards and every row of the sidebar", () => {
    for (const skin of ["sagax-light", "sagax-dark"]) {
      const tokens = base(skin);
      const ink = tokens["--color-ink"]!;
      const value = tokens["--trophy-gold"] ?? block(":root")["--trophy-gold"] ?? "#e0a82e";
      const mix = /^color-mix\(in srgb, (#\w+) (\d+)%, var\(--color-ink\)\)$/.exec(value);
      const gold = mix ? mixSrgb(mix[1]!, ink, Number(mix[2]) / 100) : value;
      const side = tokens["--color-sidebar"]!;
      const hovered = mixSrgb(ink, side, 0.06);
      const grounds = [side, hovered, mixSrgb(ink, hovered, 0.06), mixSrgb(ink, side, 0.13), ...["app", "panel", "card", "inset"].map((name) => tokens[`--color-${name}`]!)];
      for (const ground of grounds) expect(contrastRatio(gold, ground), `${skin} ${gold} on ${ground}`).toBeGreaterThanOrEqual(3);
    }
    for (const file of ["achievements.css", "AchievementsPage.tsx", "AchievementsPanel.tsx", "AchievementsScreen.tsx"]) {
      const source = readFileSync(join(__dirname, "..", "components", "achievements", file), "utf8");
      expect(source, file).not.toMatch(/(?:color: |text-\[|"--tier" as string\]: ")#e0a82e/);
    }
  });
});

describe("the theme's tile in the picker", () => {
  it("draws the sidebar in the theme's own tone, darker than the page", () => {
    expect(block(`${PAIR} > [data-mini-sidebar]`)["background-color"]).toBe("var(--color-sidebar)");
    for (const file of ["SkinPicker.tsx", "settings/InterfacePresets.tsx"]) {
      expect(readFileSync(join(__dirname, "..", "components", file), "utf8"), file).toContain('data-mini-sidebar=""');
    }
  });
});
