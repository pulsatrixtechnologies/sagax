// How Mermaid draws a diagram of the conversation (ChatMarkdown.tsx
// MermaidDiagram): in the skin's own colours, and laid out for the column it
// lands in, so a phone shows the whole drawing at a size that reads (#10173).
import { mixColors, skinChartColors, skinReader, toHex, type Rgb } from "./skin-colors";

export const MERMAID_FONT = '"Geist Variable", -apple-system, BlinkMacSystemFont, "SF UI Text", "Segoe UI", system-ui, sans-serif';

/** A column under this width is a phone's: the drawing is laid out narrow. */
export const NARROW_DIAGRAM_PX = 440;

/** The colours of the skin around an element, as Mermaid's own variables.
 * Empty when the skin cannot be read: Mermaid's theme then keeps its own. */
export function diagramColors(element: Element | null, scheme: "light" | "dark"): Record<string, string | boolean> {
  if (!element || typeof window === "undefined" || typeof window.getComputedStyle !== "function") return {};
  let colors: Record<string, Rgb>;
  let series: string[];
  try {
    const read = skinReader(element);
    const ground = read("--color-inset");
    const ink = ground && read("--color-ink", ground);
    if (!ground || !ink) return {};
    const accent = read("--color-unread", ground) ?? ink;
    colors = {
      ground, ink,
      quiet: read("--color-ink-secondary", ground) ?? mixColors(ink, ground, 0.7),
      box: mixColors(accent, ground, 0.1),
      edge: mixColors(accent, ground, 0.55),
      group: mixColors(ink, ground, 0.04),
      groupEdge: mixColors(ink, ground, 0.25),
      note: mixColors(read("--color-warning", ground) ?? ink, ground, 0.16),
      noteEdge: mixColors(read("--color-warning", ground) ?? ink, ground, 0.55),
      alert: mixColors(read("--color-danger", ground) ?? ink, ground, 0.25),
      alertEdge: read("--color-danger", ground) ?? ink,
      done: mixColors(ink, ground, 0.12),
    };
    series = skinChartColors(read, scheme);
  } catch {
    return {};
  }
  const c = Object.fromEntries(Object.entries(colors).map(([name, color]) => [name, toHex(color)]));
  const soft = series.map((hex) => toHex(mixColors(hexRgb(hex), colors.ground!, 0.3)));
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
    rowOdd: c.ground!, rowEven: c.group!,
    pieStrokeColor: c.ground!, pieOuterStrokeColor: c.groupEdge!, pieOuterStrokeWidth: "1px", pieOpacity: "1", pieSectionTextColor: c.ink!,
    // a slice carries its share in the ink, so it takes the soft step
    ...each("pie", 12, (at) => toHex(mixColors(hexRgb(series[at % series.length]!), colors.ground!, 0.45)), 1),
    ...each("cScale", 12, (at) => soft[at % soft.length]!),
    ...each("cScalePeer", 12, (at) => series[at % series.length]!),
    ...each("cScaleInv", 12, (at) => series[at % series.length]!),
    ...each("cScaleLabel", 12, () => c.ink!),
    ...each("fillType", 8, (at) => soft[at % soft.length]!),
    ...each("git", 8, (at) => series[at % series.length]!),
    ...each("gitBranchLabel", 8, () => c.ink!),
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

/** Every diagram type scales to its container (useMaxWidth); the inline frame
 * then sets the exact size (inlineDiagramSize) so nothing overflows the column.
 * `narrow` closes up what a phone has no room for. */
export function mermaidConfig(scheme: "dark" | "light", fontSize: number, colors: Record<string, string | boolean> = {}, narrow = false) {
  const fit: Partial<Record<(typeof TYPES)[number], Record<string, unknown>>> = {};
  for (const type of TYPES) fit[type] = { useMaxWidth: true };
  if (narrow) {
    fit.sequence = { ...fit.sequence, width: 88, actorMargin: 10, diagramMarginX: 4, boxMargin: 6, messageMargin: 30, wrap: true, wrapPadding: 4 };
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
    ...(themed ? { themeCSS: `[filter] { filter: none; }${narrow ? ` .messageText { paint-order: stroke; stroke: ${colors.background}; stroke-width: 5px; stroke-linejoin: round; }` : ""}` } : {}),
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
