// How Mermaid draws a diagram of the conversation (ChatMarkdown.tsx
// MermaidDiagram): in the skin's own colours, and laid out for the column it
// lands in, so a phone shows the whole drawing at a size that reads (#10173).
import { fitSequence, MERMAID_FONT, NARROW_SEQUENCE, roomForWords } from "./diagram-words";
import { contrastRatio, mixColors, parseColor, skinChartColors, skinPieColors, skinReader, toHex, type Rgb } from "./skin-colors";

/** A column under this width is a phone's: the drawing is laid out narrow. */
export const NARROW_DIAGRAM_PX = 440;

/** What a diagram's words keep over the shape they sit on. Mermaid's own light
 * theme writes the darkest of its coloured shapes at 9.5 to 1. */
export const DIAGRAM_TEXT_CONTRAST = 9.5;

/** Mermaid's variables; a packet diagram has its own set inside. */
export type DiagramColors = Record<string, string | boolean | Record<string, string>>;

/** A colour laid over the ground as strongly as `share`, or as strongly as
 * lets the ink read on it. */
function shade(color: Rgb, ground: Rgb, ink: Rgb, share: number): Rgb {
  const floor = Math.min(DIAGRAM_TEXT_CONTRAST, contrastRatio(ink, ground) * 0.85);
  let shaded = mixColors(color, ground, share);
  for (let part = share; part > 0.02 && contrastRatio(ink, shaded) < floor; part -= 0.02) shaded = mixColors(color, ground, part);
  return shaded;
}

/** The colours of the skin around an element, as Mermaid's own variables.
 * Empty when the skin cannot be read: Mermaid's theme then keeps its own. */
export function diagramColors(element: Element | null, scheme: "light" | "dark"): DiagramColors {
  if (!element || typeof window === "undefined" || typeof window.getComputedStyle !== "function") return {};
  let colors: Record<string, Rgb>;
  let series: string[];
  try {
    const read = skinReader(element);
    const ground = read("--color-inset");
    const ink = ground && read("--color-ink", ground);
    if (!ground || !ink) return {};
    const accent = read("--color-unread", ground) ?? ink;
    const over = (color: Rgb | null, share: number) => shade(color ?? ink, ground, ink, share);
    colors = {
      ground, ink,
      quiet: read("--color-ink-secondary", ground) ?? mixColors(ink, ground, 0.7),
      box: over(accent, 0.1),
      edge: mixColors(accent, ground, 0.55),
      group: over(ink, 0.04),
      groupEdge: mixColors(ink, ground, 0.25),
      note: over(read("--color-warning", ground), 0.16),
      noteEdge: mixColors(read("--color-warning", ground) ?? ink, ground, 0.55),
      alert: over(read("--color-danger", ground), 0.25),
      alertEdge: read("--color-danger", ground) ?? ink,
      done: over(ink, 0.12),
    };
    series = skinChartColors(read, scheme);
  } catch {
    return {};
  }
  const c = Object.fromEntries(Object.entries(colors).map(([name, color]) => [name, toHex(color)]));
  const tint = (at: number, share: number) => toHex(shade(hexRgb(series[at % series.length]!), colors.ground!, colors.ink!, share));
  const soft = series.map((_hex, at) => tint(at, 0.3));
  const each = (name: string, count: number, pick: (at: number) => string, from = 0) =>
    Object.fromEntries(Array.from({ length: count }, (_, at) => [`${name}${at + from}`, pick(at)]));
  return {
    darkMode: scheme === "dark", useGradient: false, dropShadow: "none",
    background: c.ground!, textColor: c.ink!, titleColor: c.ink!, lineColor: c.quiet!, arrowheadColor: c.quiet!,
    primaryColor: c.box!, primaryTextColor: c.ink!, primaryBorderColor: c.edge!,
    secondaryColor: soft[1]!, secondaryTextColor: c.ink!, secondaryBorderColor: series[1]!,
    tertiaryColor: c.group!, tertiaryTextColor: c.ink!, tertiaryBorderColor: c.groupEdge!,
    edgeLabelBackground: c.ground!, activationBkgColor: c.done!, activationBorderColor: c.edge!, sequenceNumberColor: c.ground!,
    noteBkgColor: c.note!, noteTextColor: c.ink!, noteBorderColor: c.noteEdge!,
    sectionBkgColor: c.group!, altSectionBkgColor: c.ground!, sectionBkgColor2: c.group!, excludeBkgColor: c.done!, gridColor: c.groupEdge!,
    taskBkgColor: soft[0]!, taskBorderColor: series[0]!, activeTaskBkgColor: soft[1]!, activeTaskBorderColor: series[1]!,
    doneTaskBkgColor: c.done!, doneTaskBorderColor: c.groupEdge!, critBkgColor: c.alert!, critBorderColor: c.alertEdge!,
    todayLineColor: c.alertEdge!, vertLineColor: c.edge!, taskTextClickableColor: c.ink!,
    rowOdd: c.ground!, rowEven: c.group!, quadrant1Fill: c.box!, quadrant2Fill: c.group!, quadrant3Fill: c.ground!, quadrant4Fill: c.group!,
    pieStrokeColor: c.ground!, pieOuterStrokeColor: c.groupEdge!, pieOuterStrokeWidth: "1px", pieOpacity: "1", pieSectionTextColor: c.ink!,
    // a pie's own slices are coloured by pieLook, once its source says how many
    ...each("pie", 12, (at) => tint(at, at < series.length ? 0.45 : 0.18), 1),
    ...each("cScale", 12, (at) => soft[at % soft.length]!),
    ...each("cScalePeer", 12, (at) => series[at % series.length]!),
    ...each("cScaleInv", 12, (at) => series[at % series.length]!),
    ...each("cScaleLabel", 12, () => c.ink!),
    ...each("fillType", 8, (at) => soft[at % soft.length]!),
    ...each("git", 8, (at) => series[at % series.length]!),
    ...each("gitBranchLabel", 8, () => c.ink!),
    // a highlighted commit, over its branch
    ...each("gitInv", 8, () => c.ink!),
    commitLabelColor: c.ink!, commitLabelBackground: c.ground!, tagLabelColor: c.ink!, tagLabelBackground: c.box!, tagLabelBorder: c.edge!,
    // black in Mermaid whatever the theme
    packet: { startByteColor: c.ink!, endByteColor: c.ink!, labelColor: c.ink!, titleColor: c.ink!, blockStrokeColor: c.edge!, blockFillColor: c.box! },
  };
}

function hexRgb(hex: string): Rgb {
  return [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as unknown as Rgb;
}

const TYPES = ["flowchart", "sequence", "gantt", "class", "state", "er", "journey", "pie", "mindmap", "timeline", "gitGraph",
  "quadrantChart", "requirement", "sankey", "xyChart", "block", "packet", "architecture", "c4"] as const;

/** A pie is 450 units tall whatever its words: this many read at 11 px or more in a phone's column. */
const PIE_TEXT = 32;
/** The step between two legend lines, which Mermaid fixes for words of 17. */
const PIE_LEGEND_STEP = 22;

/** A narrow pie's legend with room for its larger words, around the same
 * middle. A long legend takes the pie's height and no more. */
export function spacePieLegend(svg: string): string {
  const line = /(<g\b[^>]*\bclass="legend"[^>]*\btransform="translate\([^,)]+,\s*)(-?[\d.]+)(\)")/g;
  const count = svg.match(line)?.length ?? 0;
  if (count < 2) return svg;
  const step = Math.max(PIE_LEGEND_STEP, Math.min(PIE_TEXT * 1.25, 430 / count));
  return svg.replace(line, (_whole, before: string, _y: string, after: string, at: number) => {
    const index = svg.slice(0, at).match(line)?.length ?? 0;
    return `${before}${Math.round((index - count / 2) * step)}${after}`;
  });
}

/** What Mermaid writes on that no variable sets. The middle of a mindmap and
 * the name of a git branch are filled with a full series colour: they take the
 * soft step, with the colour around it. A commit's name lets the branch through
 * a half clear ground, and a timeline's events are lit up with their words. */
function labelShapes(colors: DiagramColors): string {
  const worn = (at: number) => `fill: ${colors[`cScale${at}`]}; stroke: ${colors[`git${at}`]};`;
  const root = ["rect", "path", "circle", "polygon"].map((shape) => `.section-root ${shape}`).join(", ");
  return [".commit-label-bkg { opacity: 1; }", ".eventWrapper { filter: none; }",
    // the links of a C4 diagram are one dark grey in every theme
    `text[fill="#444444"] { fill: ${colors.textColor}; }`, `line[stroke="#444444"], path[stroke="#444444"] { stroke: ${colors.lineColor}; }`, `${root} { ${worn(0)} stroke-width: 2px; }`, ...Array.from({ length: 8 }, (_, at) => `.branchLabelBkg.label${at} { ${worn(at)} }`)].join(" ");
}

/** Whether the source chooses its own colours, in a directive or its front
 * matter: they are then drawn as Mermaid means them, with nothing of the
 * skin mixed in. */
export function namesOwnTheme(code: string): boolean {
  const theme = /(?:^|[\s{,"'])theme(?:Variables|CSS)?["']?\s*:/;
  const front = /^\s*---\r?\n([\s\S]*?)\r?\n---/.exec(code)?.[1];
  const directives = code.match(/%%\{\s*(?:init|initialize)\b[\s\S]*?\}%%/g) ?? [];
  return [front ?? "", ...directives].some((part) => theme.test(part));
}

/** A shape the source fills itself without saying the colour of its words: they
 * take black or white, whichever reads on that fill. */
export function readableFills(code: string): string {
  return code.replace(/^([ \t]*(?:style|classDef)[ \t]+\S+[ \t]+)([^\n;]*)/gm, (whole, head: string, styles: string) => {
    if (/(?:^|,)\s*color\s*:/.test(styles)) return whole;
    const fill = parseColor(/(?:^|,)\s*fill\s*:\s*([^,\s]+)/.exec(styles)?.[1] ?? "");
    if (!fill || fill[3] < 1) return whole;
    const ground: Rgb = [fill[0], fill[1], fill[2]];
    const ink = contrastRatio([0, 0, 0], ground) >= contrastRatio([255, 255, 255], ground) ? "#000" : "#fff";
    return `${head}${styles.trimEnd()},color:${ink}`;
  });
}

/** Every diagram type scales to its container (useMaxWidth); the inline frame
 * then sets the exact size (inlineDiagramSize) so nothing overflows the column.
 * `narrow` closes up what a phone has no room for. */
export function mermaidConfig(scheme: "dark" | "light", fontSize: number, colors: DiagramColors = {}, narrow = false) {
  const fit: Partial<Record<(typeof TYPES)[number], Record<string, unknown>>> = {};
  for (const type of TYPES) fit[type] = { useMaxWidth: true };
  if (narrow) {
    fit.gantt = { ...fit.gantt, useWidth: 960 };
    // its texts are broken between words by fitSequence; without a padding
    // Mermaid draws their lines on one another
    fit.sequence = { ...fit.sequence, ...NARROW_SEQUENCE, diagramMarginX: 4, boxMargin: 6, messageMargin: 30 };
    fit.flowchart = { ...fit.flowchart, nodeSpacing: 24, rankSpacing: 34, diagramPadding: 4 };
  }
  const themed = Object.keys(colors).length > 0;
  return {
    startOnLoad: false,
    securityLevel: "strict" as const,
    suppressErrorRendering: true,
    theme: themed ? "base" as const : scheme === "light" ? "default" as const : "dark" as const,
    fontFamily: MERMAID_FONT,
    // a sequence diagram's boxes carry a shadow no variable turns off
    // and, side by side on a phone, a message's words cross a lifeline: they stay on their own ground
    ...(themed ? { themeCSS: `[filter] { filter: none; } ${labelShapes(colors)}${narrow ? ` .messageText { paint-order: stroke; stroke: ${colors.background}; stroke-width: 5px; stroke-linejoin: round; }` : ""}` } : {}),
    themeVariables: { ...colors, ...(narrow ? { pieLegendTextSize: `${PIE_TEXT}px`, pieSectionTextSize: `${PIE_TEXT}px`, pieTitleTextSize: `${PIE_TEXT}px` } : {}), fontSize: `${fontSize}px` },
    ...fit,
  };
}

/** The source as a narrow column draws it: a flowchart that reads from side to
 * side is turned to read from top to bottom, where a phone has the room. */
export function narrowDiagramSource(code: string): string {
  return code.replace(/^([ \t]*(?:flowchart|graph)[ \t]+)(LR|RL)\b/m, (_whole, head: string, way: string) => `${head}${way === "LR" ? "TB" : "BT"}`);
}

/** The text of a phone's diagram is never drawn under this size to fit a
 * height: a tall diagram is read by scrolling the conversation. */
export const NARROW_TEXT_PX = 11;

function diagramBody(code: string): string {
  return code.replace(/^\s*---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, "").replace(/%%\{[\s\S]*?\}%%/g, "").replace(/^[ \t]*%%.*$/gm, "");
}

function wideFlowchart(body: string): boolean {
  if (!/^\s*(?:flowchart|graph)\b/.test(body)) return false;
  // A single horizontal link already turns to fit. Branches can still
  // spread beyond the column after the turn.
  return !/^\s*(?:flowchart|graph)\s+(?:LR|RL)\b/.test(body) || body.includes("&") || (body.match(/--|==|\.\./g)?.length ?? 0) > 1;
}

/** Keep readable words on drawings that may still be wide after reflow. */
export function movesSideways(code: string): boolean {
  const body = diagramBody(code);
  return wideFlowchart(body) || /^\s*(?:mindmap|gitGraph|gantt|timeline|journey)\b/.test(body);
}

/** What a diagram is drawn with where it sits. */
export interface DiagramStyle {
  scheme: "dark" | "light";
  fontSize: number;
  colors: DiagramColors;
  narrow: boolean;
  /** The skin's colours for a pie's drawn slices (skinPieColors). */
  pie?: (drawn: readonly number[]) => string[] | null;
}

/** The skin's pie colours where an element sits. */
export function pieColors(element: Element | null, scheme: "light" | "dark"): DiagramStyle["pie"] {
  return (drawn) => {
    if (!element || typeof window === "undefined" || typeof window.getComputedStyle !== "function") return null;
    try {
      return skinPieColors(skinReader(element), scheme, drawn);
    } catch {
      return null;
    }
  };
}

/** What a pie wears: a full colour for each slice, held apart from the two it
 * touches, and its share in black or white, whichever reads on it. */
function pieLook(code: string, pie: DiagramStyle["pie"]): { variables: DiagramColors; css: string } | null {
  if (!pie || !/^[ \t]*pie\b/m.test(code)) return null;
  const values = [...code.matchAll(/^[ \t]*"[^"\n]*"[ \t]*:[ \t]*([\d.]+)/gm)].map(([, value]) => Number(value));
  const total = values.reduce((sum, value) => sum + value, 0);
  // Mermaid draws no slice under 1 %, and starts its twelve colours over
  const drawn = values.flatMap((value, at) => (total > 0 && value / total >= 0.01 ? [at] : []));
  const colors = pie(drawn);
  if (!colors?.length) return null;
  const variables = Object.fromEntries(drawn.map((slice, at) => [`pie${(slice % 12) + 1}`, colors[at % colors.length]!] as const).reverse());
  const ink = (hex: string) => (contrastRatio([0, 0, 0], hexRgb(hex)) >= contrastRatio([255, 255, 255], hexRgb(hex)) ? "#000" : "#fff");
  return {
    variables,
    css: drawn.map((slice, at) => `text.slice:nth-of-type(${at + 1}) { fill: ${ink(variables[`pie${(slice % 12) + 1}`]!)}; }`).join(" "),
  };
}

/** The source and the settings Mermaid draws, for this look. */
export function diagramDrawing(code: string, { scheme, fontSize, colors, narrow, pie }: DiagramStyle): { source: string; config: ReturnType<typeof mermaidConfig> } {
  const own = namesOwnTheme(code);
  const laidOut = narrow ? narrowDiagramSource(code) : code;
  const config = {
    ...mermaidConfig(scheme, fontSize, own ? {} : colors, narrow),
    // HTML labels can put a row of branches outside the SVG viewBox (#10754).
    ...(narrow && wideFlowchart(diagramBody(code)) ? { htmlLabels: false } : {}),
  };
  const sequence = fitSequence(laidOut, narrow);
  if (sequence) return { source: sequence.source, config: { ...config, sequence: { ...config.sequence, ...sequence.sequence } } };
  const slices = own || !Object.keys(colors).length ? null : pieLook(laidOut, pie);
  if (slices) {
    return { source: laidOut, config: { ...config, themeCSS: `${config.themeCSS ?? ""} ${slices.css}`, themeVariables: { ...config.themeVariables, ...slices.variables } } };
  }
  return { source: own ? laidOut : readableFills(laidOut), config: { ...config, ...roomForWords(laidOut) } };
}
