import { readFileSync } from "node:fs";
// #8695: the accent of a 1:1 conversation on the reference design's theme of
// the interface presets. The person's messages take the bot's own colour (the
// default) or stay black, in light and in dark; the text on
// either fill reads at 4.5:1 for every colour a bot can wear; and no other
// skin, so no other preset and not the default layout, changes.
import { describe, expect, it } from "vitest";
// @ts-expect-error a plain script module
import { skinIds, skinTokens } from "../../scripts/check-skin-contrast.mjs";
import { skinBlockSheets } from "../../scripts/skin-stylesheets.mjs";
import { MASCOT_COLOR_HEX } from "../../shared/mascot-colors";
import { USER_PREFERENCE_KEYS } from "../../shared/user-preferences";
import { BUBBLE_MIN_CONTRAST, botBubbleVars } from "./bubble-colors";
import { CHAT_ACCENT_KEY, CHAT_ACCENTS, chatAccent, chatAccentVars } from "./chat-accent";
import { contrastRatio } from "./color-contrast";
import { INTERFACE_PRESETS } from "./interface-presets";
import { findFamily } from "./skin-families";

const css = skinBlockSheets();
const tokens = (id: string): Record<string, string> => skinTokens(css, id) ?? {};
const BLACK = { light: tokens("reference-light")["--skin-accent-black"]!, dark: tokens("reference-dark")["--skin-accent-black"]! };
const pair = (vars: Record<string, string>): [string, string] => [vars["--color-bubble-user"]!, vars["--color-bubble-user-ink"]!];

describe("the accent of a 1:1 conversation", () => {
  it("offers the reference's two values, the bot's colour by default, as one of the person's synced preferences", () => {
    expect(CHAT_ACCENTS).toEqual(["bot", "black"]);
    expect(chatAccent.get()).toBe("bot");
    expect(USER_PREFERENCE_KEYS).toContain(CHAT_ACCENT_KEY);
  });

  it("is offered by the theme of the `grok` preset, light and dark, and by no other skin", () => {
    const family = findFamily(INTERFACE_PRESETS.grok.theme)!;
    const own = family.variants.flatMap((variant) => [variant.light, variant.dark]);
    expect(own).toEqual(["reference-light", "reference-dark"]);
    expect(BLACK).toEqual({ light: "#1c1c1c", dark: "#3b3b3b" });
    const offering = (skinIds(css) as string[]).filter((id) => tokens(id.split("+")[0])["--skin-accent-black"] !== undefined).map((id) => id.split("+")[0]);
    expect([...new Set(offering)].sort()).toEqual(["reference-dark", "reference-light"]);
  });

  it("keeps the text readable at 4.5:1 on every bot colour of the palette, light ink or dark as the fill asks", () => {
    const colours = Object.entries(MASCOT_COLOR_HEX);
    expect(colours.length).toBeGreaterThan(20);
    const inks = new Set<string>();
    for (const [name, hex] of colours) {
      for (const black of [BLACK.light, BLACK.dark]) {
        const vars = chatAccentVars(hex, "bot", black, black === BLACK.dark);
        const [fill, ink] = pair(vars);
        expect(contrastRatio(ink, fill), `${name} ${hex}: ${ink} on ${fill}`).toBeGreaterThanOrEqual(BUBBLE_MIN_CONTRAST);
        // what a card holds (a field, a chip, a pressed button) mixes toward the well: the ink still reads on the deepest
        expect(vars["--color-bubble-user-well"], name).toMatch(/^#[0-9a-f]{6}$/);
        inks.add(ink);
      }
    }
    // a pale colour (white, cream) takes dark ink, the others white
    expect([...inks].sort()).toEqual(["#111111", "#ffffff"]);
  });

  it("follows the bot's colour in light and in dark, where the dark theme held a fixed grey", () => {
    const bot = MASCOT_COLOR_HEX.blue;
    const light = chatAccentVars(bot, "bot", BLACK.light, false);
    const dark = chatAccentVars(bot, "bot", BLACK.dark, true);
    expect(light).toEqual(botBubbleVars(bot));
    expect(dark).toEqual(botBubbleVars(bot));
    expect(pair(dark)[0]).not.toBe("#3b3b3b");
    // two bots, two colours
    expect(pair(chatAccentVars(MASCOT_COLOR_HEX.red, "bot", BLACK.dark, true))[0]).not.toBe(pair(dark)[0]);
  });

  it("keeps the messages black on the other value, whatever the bot, readable at 4.5:1", () => {
    for (const black of [BLACK.light, BLACK.dark]) {
      const a = chatAccentVars(MASCOT_COLOR_HEX.blue, "black", black, false);
      const b = chatAccentVars(MASCOT_COLOR_HEX.red, "black", black, false);
      expect(a).toEqual(b);
      expect(pair(a)).toEqual([black, "#ffffff"]);
      expect(contrastRatio("#ffffff", black)).toBeGreaterThanOrEqual(BUBBLE_MIN_CONTRAST);
    }
    // a bot whose colour cannot be read falls back to the theme's black, never to nothing
    expect(pair(chatAccentVars(undefined, "bot", BLACK.dark, true))).toEqual([BLACK.dark, "#ffffff"]);
  });

  it("changes nothing on a skin that does not offer the choice: the other presets and the default layout keep their bubble", () => {
    const bot = MASCOT_COLOR_HEX.blue;
    for (const accent of CHAT_ACCENTS) {
      // the default skin and every skin that follows the bot's colour
      expect(chatAccentVars(bot, accent, null, false)).toEqual(botBubbleVars(bot));
      // a skin that keeps its own bubble (the Claude family) still takes no bot's colour
      expect(chatAccentVars(bot, accent, null, true)).toEqual({});
    }
    for (const preset of Object.values(INTERFACE_PRESETS)) {
      if (preset.id === "grok") continue;
      for (const variant of findFamily(preset.theme)!.variants) {
        for (const id of [variant.light, variant.dark]) if (id) expect(tokens(id)["--skin-accent-black"], `${preset.id} ${id}`).toBeUndefined();
      }
    }
  });
});

// The accent fills the person's own bubble and the picked choice's key, never
// a card: the thread's cards stay the theme's neutral surface.
describe("the cards of a conversation on a theme that offers the accent", () => {
  const sheet = readFileSync(new URL("../styles.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const accented = [...sheet.matchAll(/([^{}]*\[data-chat-accent\][^{}]*)\{([^}]*)\}/g)];

  const cardRule = "[data-chat-accent] :is([data-chat-card], [data-ask-card], [data-proposal-card], [data-inline-approval], [data-pinned-waiting], [data-approval-fallback]).bg-composer, [data-chat-accent] [data-approval-fallback].approval-float-fill";

  it("are not tinted: the accent only fills the picked choice's key", () => {
    expect(accented.map((rule) => rule[1]!.trim().replace(/\s+/g, " "))).toEqual([cardRule, '[data-chat-accent] [data-sheet-key="on"]', '[data-chat-accent] [data-ask-choice] [class~="text-ink/45"]']);
    expect(accented[2]![2]!.trim()).toBe("color: var(--color-ink-secondary);");
    expect(accented[1]![2]).toContain("background-color: var(--color-bubble-user)");
    expect(accented[1]![2]).toContain("color: var(--color-bubble-user-ink)");
    expect(readFileSync(new URL("../components/QuestionSheet.tsx", import.meta.url), "utf8")).toContain('data-sheet-key={on ? "on" : undefined}');
  });

  it("are the theme's card grey, the one of the bot's bubble, not the composer's white", () => {
    expect(accented[0]![2]).toContain("--color-composer: var(--color-card);");
    expect(accented[0]![2]).toContain("background-color: var(--color-card);");
  });

  it("read at 4.5:1 on the neutral surface, in light and in dark, the risk mark included", () => {
    for (const id of ["reference-light", "reference-dark"]) {
      const theme = tokens(id);
      const card = theme["--color-card"]!;
      for (const ink of ["--color-ink", "--color-warning", "--color-danger"]) {
        expect(contrastRatio(theme[ink]!, card), `${id} ${ink} on ${card}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
