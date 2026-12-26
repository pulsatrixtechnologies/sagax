// @vitest-environment happy-dom
// The colours of a chart's series and of a diagram, on the real tokens of
// every built-in skin and tint (#10173).
import { beforeAll, describe, expect, it } from "vitest";

// @ts-expect-error a plain script module
import { skinIds, skinTokens } from "../../scripts/check-skin-contrast.mjs";
import { skinStylesheets } from "../../scripts/skin-stylesheets.mjs";
import { CHART_PALETTE } from "./chart-palette";
import { DIAGRAM_TEXT_CONTRAST, diagramColors, mermaidConfig } from "./diagram-theme";
import { colorDistance, contrastRatio, parseColor, SERIES_MIN_CONTRAST, skinChartColors, VISION_NAMES, type Rgb } from "./skin-colors";
import { SKIN_SCHEMES } from "./skin-families";

interface SkinUnderTest { id: string; tokens: Record<string, string>; ground: Rgb; scheme: "light" | "dark"; read: (name: string) => Rgb | null }
const css = String(skinStylesheets());
const rgb = (hex: string): Rgb => parseColor(hex)!.slice(0, 3) as unknown as Rgb;
const skins: SkinUnderTest[] = (skinIds(css) as string[]).map((id) => {
  const tokens = skinTokens(css, id) as Record<string, string>;
  const scheme = (SKIN_SCHEMES as Record<string, "light" | "dark">)[id.split("+")[0]!]!;
  return { id, tokens, ground: rgb(tokens["--color-inset"]!), scheme, read: (name: string) => (tokens[name] ? rgb(tokens[name]) : null) };
});
const base = skins.filter(({ id }) => !id.includes("+"));

const COUNTS = [2, 4, 8] as const;
/** What each skin draws a chart of so many series with, worked out once. */
const palettes = new Map<string, string[]>();
const palette = ({ id }: SkinUnderTest, count: number) => palettes.get(`${id} ${count}`)!;
beforeAll(() => {
  for (const { id, read, scheme } of skins) for (const count of COUNTS) palettes.set(`${id} ${count}`, skinChartColors(read, scheme, count));
}, 180_000);

/** Every pair of neighbours that is harder to tell apart than main's, which drew the shared palette. */
function closer(colors: readonly string[], scheme: "light" | "dark"): string[] {
  const shared = CHART_PALETTE[scheme];
  return colors.slice(1).flatMap((color, at) => VISION_NAMES.flatMap((vision) => {
    const now = colorDistance(rgb(colors[at]!), rgb(color), vision);
    const before = colorDistance(rgb(shared[at]!), rgb(shared[at + 1]!), vision);
    return now < before ? [`${at + 1}-${at + 2} ${vision} ${now.toFixed(2)} < ${before.toFixed(2)}`] : [];
  }));
}

describe("the colours of a chart's series (#10173)", () => {
  it("measures the palette the way a colour blind person sees it", () => {
    // blue and orange stay apart; the first two series of Claude's skin once did not
    expect(colorDistance(rgb("#2a78d6"), rgb("#eb6834"), "deuteranopia")).toBeCloseTo(0.32, 2);
    expect(colorDistance(rgb("#ba5b3c"), rgb("#1b8c5f"), "deuteranopia")).toBeCloseTo(0.06, 2);
    expect(closer(["#ba5b3c", "#1b8c5f"], "light")).not.toEqual([]);
  });

  it("knows the skins of the four layouts, light and dark", () => {
    expect(base.map(({ id }) => id)).toEqual(expect.arrayContaining(["sagax-light", "sagax-dark", "daylight", "pulsatrix", "claude-light", "claude-dark", "reference-light", "reference-dark", "dots-light", "dots-dark"]));
    expect(skins.length).toBeGreaterThan(base.length);
  });

  it.each(COUNTS)("keeps %i series at least as far apart as the shared palette, in every skin and every vision", (count) => {
    const wrong = skins.flatMap((skin) => closer(palette(skin, count), skin.scheme).map((pair) => `${skin.id}: ${pair}`));
    expect(wrong).toEqual([]);
  });

  it("keeps any two of a chart's series as far apart as the closest two of the shared palette", () => {
    const closest = (colors: readonly string[], vision: (typeof VISION_NAMES)[number]) =>
      Math.min(...colors.flatMap((color, at) => colors.slice(0, at).map((other) => colorDistance(rgb(color), rgb(other), vision))));
    for (const skin of skins) for (const vision of VISION_NAMES) {
      expect(closest(palette(skin, 8), vision), `${skin.id} ${vision}`).toBeGreaterThanOrEqual(closest(CHART_PALETTE[skin.scheme], vision));
    }
  });

  it("draws every series at 3 to 1 or more on the chart's ground", () => {
    const faint = skins.flatMap((skin) => COUNTS.flatMap((count) => palette(skin, count)
      .filter((color) => contrastRatio(rgb(color), skin.ground) < SERIES_MIN_CONTRAST).map((color) => `${skin.id} ${color}`)));
    expect(faint).toEqual([]);
  });

  it("starts with the skin's own colour, not the shared one", () => {
    const first = (id: string) => palette(skins.find((skin) => skin.id === id)!, 4)[0];
    expect(first("claude-light")).toBe("#ba5b3c");
    expect(first("reference-dark")).toBe("#1884fc");
    expect(first("dots-light")).not.toBe(CHART_PALETTE.light[0]);
  });

  it("keeps the contrast on a ground no palette fits", () => {
    const read = (name: string): Rgb | null => ({ "--color-inset": [128, 128, 128], "--color-unread": [130, 120, 125] } as Record<string, Rgb>)[name] ?? null;
    for (const color of skinChartColors(read, "dark")) expect(contrastRatio(rgb(color), [128, 128, 128])).toBeGreaterThanOrEqual(SERIES_MIN_CONTRAST);
  });
});

describe("the words of a diagram (#10173)", () => {
  /** The fills Mermaid writes on, by the variable that sets each. */
  const written = ["background", "primaryColor", "secondaryColor", "tertiaryColor", "edgeLabelBackground", "activationBkgColor", "noteBkgColor",
    "sectionBkgColor", "altSectionBkgColor", "taskBkgColor", "activeTaskBkgColor", "doneTaskBkgColor", "critBkgColor", "rowOdd", "rowEven",
    "quadrant1Fill", "quadrant2Fill", "quadrant3Fill", "quadrant4Fill",
    ...Array.from({ length: 12 }, (_, at) => `cScale${at}`), ...Array.from({ length: 12 }, (_, at) => `pie${at + 1}`), ...Array.from({ length: 8 }, (_, at) => `fillType${at}`)];

  it.each(base.map((skin) => [skin.id, skin] as const))("read on every shape in %s", (_id, { tokens, scheme }) => {
    const element = document.createElement("div");
    for (const name of ["--color-inset", "--color-ink", "--color-ink-secondary", "--color-unread", "--color-warning", "--color-success", "--color-danger", "--identity-purple"]) element.style.setProperty(name, tokens[name]!);
    document.body.append(element);
    const colors = diagramColors(element, scheme) as Record<string, string>;
    element.remove();
    const low = written.filter((name) => contrastRatio(rgb(colors.primaryTextColor!), rgb(colors[name]!)) < DIAGRAM_TEXT_CONTRAST);
    expect(low).toEqual([]);
    // the middle of a mindmap and a branch's name: a full series colour in Mermaid's own sheet
    const sheet = mermaidConfig(scheme, 14, colors).themeCSS!;
    const root = /\.section-root circle[^{]*\{ fill: (#\w{6})/.exec(sheet)![1]!;
    expect(contrastRatio(rgb(colors.gitBranchLabel0!), rgb(root))).toBeGreaterThanOrEqual(DIAGRAM_TEXT_CONTRAST);
    for (let at = 0; at < 8; at += 1) {
      const label = new RegExp(`\\.branchLabelBkg\\.label${at} \\{ fill: (#\\w{6})`).exec(sheet)![1]!;
      expect(contrastRatio(rgb(colors[`gitBranchLabel${at}`]!), rgb(label)), `branch ${at}`).toBeGreaterThanOrEqual(DIAGRAM_TEXT_CONTRAST);
    }
  });
});
