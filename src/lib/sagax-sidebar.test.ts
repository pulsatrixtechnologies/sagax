// The sidebar of the Sagax theme (D-20261221-220, -221, -222): the tone the
// console wears too, darker than the page, with every text in it at 4.5:1 at
// rest, hovered and on the lit row, and the unread dot at 3:1.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { contrastHex, parseHex } from "./switch-colors";

const css = readFileSync(join(__dirname, "..", "styles.css"), "utf8");

function block(selector: string): Record<string, string> {
  const at = css.indexOf(`\n${selector} {`);
  if (at < 0) return {};
  const body = css.slice(at, css.indexOf("\n}", at)).replace(/\/\*[\s\S]*?\*\//g, "");
  return Object.fromEntries([...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
}

const hex = (channels: number[]) => `#${channels.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;

/** `top` laid at `alpha` over the opaque `under`. */
function over(top: string, alpha: number, under: string): string {
  const [a, b] = [parseHex(top)!, parseHex(under)!];
  return hex(a.map((channel, i) => channel * alpha + b[i]! * (1 - alpha)));
}

/** A declared colour: a hex, a var() of the maps, or an sRGB color-mix of two. */
function colour(value: string, tokens: Record<string, string>): string {
  const ref = /^var\((--[\w-]+)\)$/.exec(value);
  if (ref) return colour(tokens[ref[1]!]!, tokens);
  const mix = /^color-mix\(in srgb, (\S+) (\d+)%, (\S+)\)$/.exec(value);
  if (mix) return over(colour(mix[1]!, tokens), Number(mix[2]) / 100, colour(mix[3]!, tokens));
  return value;
}

const EXPECTED = {
  "sagax-light": { side: "#d9cfbb", edge: "#bfb39a" },
  "sagax-dark": { side: "#100f0d", edge: "#34302a" },
};

describe("the Sagax sidebar", () => {
  for (const [skin, want] of Object.entries(EXPECTED)) {
    const root = block(`[data-skin="${skin}"]`);
    
    it(`${skin}: wears the chosen tone and its line`, () => {
      expect(root["--color-sidebar"]).toBe(want.side);
      expect(root["--color-sidebar-pane-edge"]).toBe(want.edge);
      // the lit row is 13% of the ink, as in the console
      expect(root["--color-sidebar-selected"]).toBe(`${root["--color-sidebar-ink"]}21`);
    });

    for (const tint of ["", "red", "pink", "blue", "green"]) {
      it(`${skin} ${tint || "amber"}: texts at 4.5:1 and dots at 3:1 in every row state`, () => {
        // the deep steps are computed on the root (skin and tint), then the scope reads them
        const onRoot: Record<string, string> = { ...root, ...(tint ? block(`[data-skin="${skin}"][data-skin-tint="${tint}"]`) : {}) };
        const tokens = { ...onRoot };
        for (const [name, value] of Object.entries(block(`[data-skin="${skin}"] :is([data-sidebar-surface], [data-icon-rail])`))) {
          const ref = /^var\((--[\w-]+)\)$/.exec(value);
          tokens[name] = ref ? colour(onRoot[ref[1]!]!, onRoot) : value;
        }
        // at rest, hovered (6%) and lit (13% of the ink, or the picked colour's wash)
        const wash = (value: string) => over(value.slice(0, 7), parseInt(value.slice(7), 16) / 255, want.side);
        const rows = [want.side, wash(tokens["--color-sidebar-hover"]!), wash(tokens["--color-sidebar-selected"]!)];
        const texts = ["--color-sidebar-ink", "--color-sidebar-ink-secondary", "--color-ink-secondary", "--color-ink-tertiary", "--color-accent-text", "--color-accent", "--color-danger", "--color-success", "--color-warning"];
        // the counts and notices: the word on its own 15% tint, on a resting or hovered row
        for (const row of rows.slice(0, 2)) {
          for (const name of ["--color-accent", "--color-warning", "--color-danger"]) {
            const fg = colour(tokens[name]!, tokens);
            expect(contrastHex(fg, over(fg, 0.15, row)), `${skin} ${tint} ${name} badge on ${row}`).toBeGreaterThanOrEqual(4.5);
          }
        }
        for (const row of rows) {
          for (const name of texts) {
            const fg = colour(tokens[name]!, tokens);
            expect(contrastHex(fg, row), `${skin} ${tint} ${name} ${fg} on ${row}`).toBeGreaterThanOrEqual(4.5);
          }
          const dot = tokens["--color-unread"] === "var(--color-accent)" ? tokens["--color-accent"]! : tokens["--color-unread"]!;
          expect(contrastHex(colour(dot, tokens), row), `${skin} ${tint} unread on ${row}`).toBeGreaterThanOrEqual(3);
        }
      });
    }
  }
});
