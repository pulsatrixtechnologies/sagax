// The Claude layout's sheets (#10941), read as text: what a DOM without a
// layout engine cannot measure. Screens: docs/screenshots/claude-layout-10941/.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const read = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8");
const sheet = read("./layout-claude.css");
const small = read("./layout-claude-small.css");
const [light, dark] = [sheet.slice(0, sheet.indexOf('[data-skin="claude-dark"]')), sheet.slice(sheet.indexOf('[data-skin="claude-dark"]'))];

const luminance = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
  .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
  .reduce((sum, value, at) => sum + value * [0.2126, 0.7152, 0.0722][at]!, 0);
const contrast = (one: string, two: string) => {
  const [high, low] = [luminance(one), luminance(two)].sort((a, b) => b - a) as [number, number];
  return (high + 0.05) / (low + 0.05);
};

it("keeps the dark tiles for the dark theme, and every tile's drawing readable on its ground", () => {
  for (const [theme, css] of [["light", light], ["dark", dark]] as const) {
    const grounds = [...css.matchAll(/--make-ground(?:, |: )(#[0-9a-f]{6})/g)].map((match) => match[1]!);
    const inks = [...css.matchAll(/--make-ink(?:, |: )(#[0-9a-f]{6})/g)].map((match) => match[1]!);
    expect(grounds).toHaveLength(4);
    grounds.forEach((ground, at) => {
      expect(luminance(ground) > 0.5, `${ground} in ${theme}`).toBe(theme === "light");
      expect(contrast(ground, inks[at]!), `${inks[at]} on ${ground}`).toBeGreaterThan(4.5);
    });
  }
});

it("ends the Plugins page's title and its search row on the content's right edge", () => {
  expect(sheet).toMatch(/\[data-plugins-as-page\] :is\(\[data-plugins-head\], \[data-plugins-search-row\]\) \{\s*padding-right: 32px;/);
});

it("draws a list's arrow inside its field, not against the edge", () => {
  expect(sheet).toMatch(/\[data-dialog-body\] select \{\s*appearance: none;\s*padding-inline-end: 36px;[^}]*background-position: right 12px center;/);
});

it("reads both sheets in this layout alone", () => {
  for (const css of [sheet, small]) {
    const roots = [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/^(?!@|\})(\S.*)\{$/gm)].map((match) => match[1]!);
    expect(roots.length).toBeGreaterThan(0);
    for (const root of roots) expect(root).toMatch(/^:root\[data-interface-layout="claude"\]/);
  }
});
