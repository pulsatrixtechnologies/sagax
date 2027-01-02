// Script-free charts from a ```chart fence (JSON spec or CSV). The chart is
// our own SVG built from parsed numbers, so model output never becomes
// markup. Bar, line, area and donut; categorical colors from the skin, kept
// apart for color-vision deficiency (skin-colors.ts); a legend for two or
// more series; a hover and keyboard tooltip; and a table view of the same
// numbers for screen readers and copying.
import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChartColumn, Code, Table2 } from "lucide-react";

import { cn } from "@/lib/cn";
import { textWidth } from "@/lib/diagram-words";
import { t } from "@/lib/i18n";
import { draftChartSpec, formatTick, niceTicks, parseChartSpec, type ChartSpec } from "@/lib/rich-blocks";
import { BlockFrame, BlockHeader, ToolButton, skinScheme, useSkinScheme } from "./rich-ui";
import { RichTable, type TableModel } from "./RichTable";
import { TechnicalDetails } from "./ApprovalParts";
import { CHART_PALETTE } from "@/lib/chart-palette";
import { skinChartColors, skinReader } from "@/lib/skin-colors";

// Categorical slots, light and dark steps of the same eight hues.
export { CHART_PALETTE };

const W = 640;
const H = 280;
/** A drawing narrower than its 640 units would shrink its words with it: under
 * this many pixels tall the plot keeps its height, and its box is drawn pixel
 * for pixel so the words stay 11 px (#10173). */
const MIN_H = 200;
const LABEL_PX = 6.2;
const LABEL_MAX = 14;

interface PlotSize { width: number; height: number }
const FULL: PlotSize = { width: W, height: H };

/** The drawing's units for a column of this width: one per pixel on a phone. */
export function plotSize(width: number): PlotSize {
  if (!(width > 0) || width >= W) return FULL;
  return { width, height: Math.max(MIN_H, Math.round((width * H) / W)) };
}

const shortLabel = (label: string) => (label.length > LABEL_MAX ? `${label.slice(0, LABEL_MAX - 1)}…` : label);

/** Which words of the axis are drawn: all on one line, all on two lines turn
 * about, or one in n. A wide plot keeps its one in n. */
export function axisLabels(labels: readonly string[], plotWidth: number, narrow: boolean): { every: number; rows: 1 | 2 } {
  const count = labels.length;
  if (!narrow) return { every: Math.max(1, Math.ceil(count / Math.floor(plotWidth / 56))), rows: 1 };
  const longest = Math.max(1, ...labels.map((label) => shortLabel(label).length)) * LABEL_PX + 8;
  const every = Math.max(1, Math.ceil(longest / (plotWidth / count)));
  return every === 2 ? { every: 1, rows: 2 } : { every, rows: 1 };
}

/** Balance two lines at a word boundary. If even that cannot fit, keep
 * the full title available on the SVG and in the chart source. */
function titleLines(label: string | undefined, room: number): string[] {
  if (!label) return [];
  const width = (text: string) => textWidth(text, 11);
  if (width(label) <= room) return [label];
  let best = Infinity;
  let lines: string[] = [];
  for (const match of label.matchAll(/\s+/g)) {
    const pair = [label.slice(0, match.index), label.slice(match.index + match[0].length)];
    const longest = Math.max(...pair.map(width));
    if (longest < best) {
      best = longest;
      lines = pair;
    }
  }
  if (best <= room) return lines;
  const chars = Array.from(label);
  let low = 0;
  let high = chars.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (width(chars.slice(0, mid).join("") + "…") <= room) low = mid;
    else high = mid - 1;
  }
  return [chars.slice(0, low).join("").trimEnd() + "…"];
}

function AxisTitle({ label, lines, transform }: { label: string; lines: string[]; transform: string }) {
  return (
    <text transform={transform} textAnchor="middle" fontSize={11} fill="currentColor" fillOpacity={0.6} aria-label={label}>
      <title>{label}</title>
      {lines.map((line, index) => <tspan key={index} x={0} y={index * 13}>{line}</tspan>)}
    </text>
  );
}

/** The plot's inner box, its words' room taken off. */
function plotFrame(spec: ChartSpec, size: PlotSize) {
  const narrow = size.width < W;
  const yTitle = titleLines(spec.yLabel, size.height - 16);
  const left = narrow && !spec.yLabel ? 40 : yTitle.length === 2 ? 65 : 52;
  const right = narrow ? 8 : 16;
  const width = size.width - left - right;
  const axis = axisLabels(spec.labels, width, narrow);
  const xTitle = titleLines(spec.xLabel, width);
  const bottom = (xTitle.length === 2 ? 13 : 0) + (narrow && !spec.xLabel ? 24 : 44) + (axis.rows - 1) * 13;
  return { left, right, top: 14, bottom, width, height: size.height - 14 - bottom, axis, xTitle, yTitle };
}

export function chartTableModel(spec: ChartSpec): TableModel {
  const header = [spec.xLabel ?? "", ...spec.series.map((series) => series.name)];
  return {
    header: header.map((text) => ({ content: text, text })),
    rows: spec.labels.map((label, index) => {
      const text = [label, ...spec.series.map((series) => (series.values[index] === null ? "" : String(series.values[index])))];
      return { cells: text, text };
    }),
    align: header.map((_unused, index) => (index === 0 ? null : "right")),
  };
}

function formatValue(value: number | null): string {
  if (value === null) return "";
  return Math.abs(value) >= 1e4 ? value.toLocaleString() : String(Number(value.toPrecision(8)));
}

function CartesianChart({ spec, size, frame: M, colors, active, setActive }: {
  spec: ChartSpec;
  size: PlotSize;
  frame: ReturnType<typeof plotFrame>;
  colors: readonly string[];
  active: number | null;
  setActive: (index: number | null) => void;
}) {
  const { width: PLOT_W, height: PLOT_H, axis } = M;
  const { width: W, height: H } = size;
  const values = spec.series.flatMap((series) => series.values.filter((value): value is number => value !== null));
  const bars = spec.type === "bar";
  const ticks = niceTicks(Math.min(bars || spec.type === "area" ? 0 : Infinity, ...values), Math.max(bars || spec.type === "area" ? 0 : -Infinity, ...values));
  const low = ticks[0]!;
  const high = ticks[ticks.length - 1]!;
  const y = (value: number) => M.top + PLOT_H - ((value - low) / (high - low || 1)) * PLOT_H;
  const count = spec.labels.length;
  const band = PLOT_W / count;
  const x = (index: number) => M.left + band * index + band / 2;
  const zero = y(Math.max(low, Math.min(0, high)));
  const groupWidth = Math.min(band * 0.78, 18 * spec.series.length + 24);
  const barWidth = Math.max(1, (groupWidth - (spec.series.length - 1) * 2) / spec.series.length);

  return (
    <g>
      {ticks.map((tick) => (
        <g key={tick}>
          <line x1={M.left} x2={W - M.right} y1={y(tick)} y2={y(tick)} stroke="currentColor" strokeOpacity={tick === 0 ? 0.35 : 0.12} strokeWidth={1} />
          <text x={M.left - 8} y={y(tick)} dy="0.32em" textAnchor="end" fontSize={11} fill="currentColor" fillOpacity={0.7}>{formatTick(tick)}</text>
        </g>
      ))}
      {spec.labels.map((label, index) => index % axis.every === 0 && (
        <text key={index} x={x(index)} y={H - M.bottom + 16 + (index % axis.rows) * 13} textAnchor="middle" fontSize={11} fill="currentColor" fillOpacity={0.7}>
          {shortLabel(label)}
        </text>
      ))}
      {spec.xLabel && <AxisTitle label={spec.xLabel} lines={M.xTitle} transform={`translate(${M.left + PLOT_W / 2} ${H - 6 - (M.xTitle.length - 1) * 13})`} />}
      {spec.yLabel && <AxisTitle label={spec.yLabel} lines={M.yTitle} transform={`translate(12 ${H / 2}) rotate(-90)`} />}
      {active !== null && !bars && <line x1={x(active)} x2={x(active)} y1={M.top} y2={M.top + PLOT_H} stroke="currentColor" strokeOpacity={0.3} strokeWidth={1} />}
      {spec.series.map((series, seriesIndex) => {
        const color = colors[seriesIndex % colors.length]!;
        if (bars) {
          return (
            <g key={series.name + seriesIndex}>
              {series.values.map((value, index) => {
                if (value === null) return null;
                const left = x(index) - groupWidth / 2 + seriesIndex * (barWidth + 2);
                const top = Math.min(y(value), zero);
                return (
                  <rect key={index} x={left} y={top} width={barWidth} height={Math.max(1, Math.abs(zero - y(value)))} rx={Math.min(3, barWidth / 3)} fill={color} fillOpacity={active === null || active === index ? 1 : 0.45} />
                );
              })}
            </g>
          );
        }
        const points = series.values.map((value, index) => (value === null ? null : `${x(index)},${y(value)}`));
        const segments: string[][] = [[]];
        for (const point of points) {
          if (point) segments[segments.length - 1]!.push(point);
          else if (segments[segments.length - 1]!.length) segments.push([]);
        }
        return (
          <g key={series.name + seriesIndex}>
            {spec.type === "area" && segments.filter((segment) => segment.length > 1).map((segment, index) => {
              const first = segment[0]!.split(",")[0];
              const last = segment[segment.length - 1]!.split(",")[0];
              return <polygon key={index} points={`${first},${zero} ${segment.join(" ")} ${last},${zero}`} fill={color} fillOpacity={0.16} />;
            })}
            {segments.map((segment, index) => <polyline key={index} points={segment.join(" ")} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />)}
            {series.values.map((value, index) => value !== null && (count <= 40 || active === index) && (
              <circle key={index} cx={x(index)} cy={y(value)} r={active === index ? 4.5 : 3} fill={color} stroke="var(--color-inset)" strokeWidth={1.5} />
            ))}
          </g>
        );
      })}
      {spec.labels.map((_label, index) => (
        <rect key={`hit-${index}`} x={M.left + band * index} y={M.top} width={band} height={PLOT_H} fill="transparent" onMouseEnter={() => setActive(index)} />
      ))}
    </g>
  );
}

function DonutChart({ spec, size: { width: W, height: H }, colors, active, setActive }: {
  spec: ChartSpec;
  size: PlotSize;
  colors: readonly string[];
  active: number | null;
  setActive: (index: number | null) => void;
}) {
  const values = spec.series[0]!.values.map((value) => Math.max(0, value ?? 0));
  const total = values.reduce((sum, value) => sum + value, 0) || 1;
  const cx = W / 2;
  const cy = H / 2;
  const outer = Math.min(W, H) / 2 - 16;
  const inner = outer * 0.58;
  let angle = -Math.PI / 2;
  return (
    <g>
      {values.map((value, index) => {
        if (value <= 0) return null;
        const sweep = (value / total) * Math.PI * 2;
        const start = angle;
        const end = angle + Math.min(sweep, Math.PI * 2 - 0.0001);
        angle += sweep;
        const large = end - start > Math.PI ? 1 : 0;
        const point = (radius: number, theta: number) => `${cx + radius * Math.cos(theta)} ${cy + radius * Math.sin(theta)}`;
        const d = `M ${point(outer, start)} A ${outer} ${outer} 0 ${large} 1 ${point(outer, end)} L ${point(inner, end)} A ${inner} ${inner} 0 ${large} 0 ${point(inner, start)} Z`;
        return (
          <path key={index} d={d} fill={colors[index % colors.length]} stroke="var(--color-inset)" strokeWidth={2} fillOpacity={active === null || active === index ? 1 : 0.45} onMouseEnter={() => setActive(index)} />
        );
      })}
      <text x={cx} y={cy} dy="0.32em" textAnchor="middle" fontSize={14} fontWeight={600} fill="currentColor">{formatTick(total)}</text>
    </g>
  );
}

function ChartSourceLine({ spec, held }: { spec: ChartSpec; held?: boolean }) {
  const pieces = (spec.sources ?? []).map((source) => source.asOf ? `${source.piece} (${source.asOf})` : source.piece);
  if (!pieces.length && !spec.asOf) return null;
  const text = pieces.length && spec.asOf
    ? t("rich.chart.cited", { pieces: pieces.join(", "), asOf: spec.asOf })
    : spec.asOf ? t("rich.chart.citedDate", { asOf: spec.asOf }) : pieces.join(", ");
  return <p aria-hidden={held} className={cn("px-2 pb-1.5 text-[11.5px] text-ink-tertiary", held && "invisible")} data-chart-sources="">{text}</p>;
}

/** The chart itself: the plot, its hover and keyboard tooltip, its legend and
 * its sources. The chart block draws it, and a record window's figures too
 * (a board's tickets opened and closed by week, M-20261127-140). */
export function ChartPlot({ spec, colors, title }: { spec: ChartSpec; colors: readonly string[]; title: string }) {
  const [active, setActive] = useState<number | null>(null);
  const pie = spec.type === "pie";
  const count = spec.labels.length;
  const svg = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState(FULL);
  useLayoutEffect(() => {
    const element = svg.current;
    if (!element) return;
    const measure = () => {
      const next = plotSize(Math.round(element.clientWidth));
      setSize((current) => (current.width === next.width && current.height === next.height ? current : next));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const plot = useMemo(() => plotFrame(spec, size), [spec, size]);
  // where the tooltip stands, in hundredths of the chart: the same share of its
  // own width goes to the left of that point, so it never leaves the chart (#11817)
  const at = pie || active === null ? 50 : ((plot.left + (plot.width / count) * (active + 0.5)) / size.width) * 100;

  const move = (key: string) => {
    if (!count) return false;
    if (key === "ArrowRight" || key === "ArrowDown") setActive((value) => (value === null ? 0 : Math.min(count - 1, value + 1)));
    else if (key === "ArrowLeft" || key === "ArrowUp") setActive((value) => (value === null ? count - 1 : Math.max(0, value - 1)));
    else if (key === "Home") setActive(0);
    else if (key === "End") setActive(count - 1);
    else if (key === "Escape") setActive(null);
    else return false;
    return true;
  };

  return (
    <div className="relative px-2 pt-2 pb-1 text-ink" onMouseLeave={() => setActive(null)}>
      <svg
        ref={svg}
        viewBox={`0 0 ${size.width} ${size.height}`}
        role="img"
        tabIndex={0}
        aria-label={t("rich.chart.aria", { title, count })}
        onKeyDown={(event) => { if (move(event.key)) event.preventDefault(); }}
        onBlur={() => setActive(null)}
        className="block h-auto min-h-[200px] w-full rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
      >
        {pie
          ? <DonutChart spec={spec} size={size} colors={colors} active={active} setActive={setActive} />
          : <CartesianChart frame={plot} spec={spec} size={size} colors={colors} active={active} setActive={setActive} />}
      </svg>
      {active !== null && spec.labels[active] !== undefined && (
        <div
          role="status"
          className="pointer-events-none absolute top-2 z-[2] w-max min-w-32 max-w-[min(15rem,100%)] rounded-lg border border-hairline/50 popover-surface bg-menu px-2.5 py-1.5 text-[11.5px] shadow-lg"
          style={{ left: `${at}%`, transform: `translateX(-${at}%)` }}
        >
          <div className="mb-0.5 font-medium text-ink">{spec.labels[active]}</div>
          {pie ? (
            <div className="flex items-center gap-1.5 text-ink-secondary">
              <span className="size-2 shrink-0 rounded-sm" style={{ background: colors[active % colors.length] }} />
              <span className="ms-auto shrink-0 whitespace-nowrap tabular-nums text-ink">{formatValue(spec.series[0]!.values[active] ?? null)}</span>
            </div>
          ) : spec.series.map((series, index) => (
            <div key={index} className="flex items-center gap-1.5 text-ink-secondary">
              <span className="size-2 shrink-0 rounded-sm" style={{ background: colors[index % colors.length] }} />
              <span className="min-w-0 truncate">{series.name}</span>
              <span className="ms-auto shrink-0 whitespace-nowrap ps-2 tabular-nums text-ink">{formatValue(series.values[active] ?? null)}</span>
            </div>
          ))}
        </div>
      )}
      <ChartNotes spec={spec} colors={colors} />
    </div>
  );
}

/** What stands under the plot: its legend, what was left out and its sources.
 * `held` keeps their room only, as the plot's own siblings there too: a layout
 * spaces a list by its place (layout-claude.css). */
function ChartNotes({ spec, colors, held }: { spec: ChartSpec; colors: readonly string[]; held?: boolean }) {
  const pie = spec.type === "pie";
  const legend = pie ? spec.labels : spec.series.map((series) => series.name);
  return (
    <>
      {(legend.length > 1) && (
        <ul aria-hidden={held} className={cn("flex flex-wrap gap-x-3 gap-y-1 px-2 pb-1.5 text-[11.5px] text-ink-secondary", held && "invisible")} aria-label={t("rich.chart.legend")}>
          {legend.slice(0, pie ? 24 : 8).map((name, index) => (
            <li key={index} className="flex min-w-0 items-center gap-1.5 [overflow-wrap:anywhere]">
              <span className="size-2.5 shrink-0 rounded-sm" style={{ background: colors[index % colors.length] }} aria-hidden="true" />
              {name}
            </li>
          ))}
        </ul>
      )}
      {spec.truncatedSeries > 0 && <p aria-hidden={held} className={cn("px-2 pb-1.5 text-[11px] text-ink-secondary", held && "invisible")}>{t("rich.chart.truncated", { count: spec.truncatedSeries })}</p>}
      <ChartSourceLine spec={spec} held={held} />
    </>
  );
}

/** The slices up to the last one drawn, which closes the ring on the first. */
export function ringSlices(spec: ChartSpec): number {
  return (spec.series[0]?.values.findLastIndex((value) => (value ?? 0) > 0) ?? -1) + 1;
}

/** The series' colours, from the skin the chart sits in and following it. The
 * shared hues stand in until it is read (static markup, no canvas). */
function useChartColors(ref: { current: Element | null }, scheme: "light" | "dark", count: number, ring: boolean): readonly string[] {
  const [colors, setColors] = useState<readonly string[]>(CHART_PALETTE[scheme]);
  useLayoutEffect(() => {
    const read = () => {
      if (!ref.current || !count) return;
      const next = skinChartColors(skinReader(ref.current), skinScheme(ref.current), count, ring);
      setColors((current) => (current.join() === next.join() ? current : next));
    };
    read();
    if (typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(read);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-skin", "data-skin-tint", "data-contrast"] });
    return () => observer.disconnect();
  }, [ref, scheme, count, ring]);
  return colors;
}

function ChartBlockComponent({ code, pending = false }: { code: string; pending?: boolean }) {
  const frameRef = useRef<HTMLDivElement>(null);
  const scheme = useSkinScheme(frameRef);
  const parsed = useMemo(() => (pending ? null : parseChartSpec(code)), [code, pending]);
  const [view, setView] = useState<"chart" | "table" | "source">("chart");
  const spec = parsed && !("error" in parsed) ? parsed : null;
  const colors = useChartColors(frameRef, scheme, spec ? (spec.type === "pie" ? ringSlices(spec) : spec.series.length) : 0, spec?.type === "pie");
  // #10845: what is already written of a chart keeps the room of its title and
  // its legend, so a reply that ends on a chart does not grow when it is done
  const draft = useMemo(() => (pending ? draftChartSpec(code) : null), [code, pending]);
  const title = (spec ?? draft)?.title ?? t("rich.chart.title");

  return (
    <BlockFrame frameRef={frameRef} label={title} className="chat-chart">
      <BlockHeader icon={<ChartColumn size={13} aria-hidden="true" className="text-ink-secondary" />} title={title}>
        <ToolButton onClick={() => setView(view === "table" ? "chart" : "table")} pressed={view === "table"} label={t("rich.chart.table")} disabled={!spec}>
          <Table2 size={12} aria-hidden="true" />
          <span className="hidden sm:inline">{t("rich.chart.table")}</span>
        </ToolButton>
        <ToolButton onClick={() => setView(view === "source" ? "chart" : "source")} pressed={view === "source"} label={view === "source" ? t("rich.hideSource") : t("rich.viewSource")}>
          <Code size={12} aria-hidden="true" />
        </ToolButton>
      </BlockHeader>
      {pending ? (
        // #10178: the plot's place is kept from the fence's first line. The
        // pending block reserves the exact box the finished chart's SVG will
        // take (the same 640x280 aspect at the same width, MIN_H at least), so the chart
        // lands where the placeholder stood: no jump under the reader's eyes.
        <div className="relative px-2 pt-2 pb-1" role="status" aria-label={t("rich.chart.pending")}>
          <div aria-hidden="true" className="aspect-[640/280] min-h-[200px] w-full rounded bg-inset/40" />
          {draft && <ChartNotes spec={draft} colors={colors} held />}
        </div>
      ) : !spec ? (
        <div className="px-3 pt-2 pb-2">
          <p role="alert" className="text-[12px] text-danger">{t("rich.chart.failed")}</p>
          <TechnicalDetails text={parsed && "error" in parsed ? parsed.error : ""} />
        </div>
      ) : view === "table" ? (
        <div className="p-2"><RichTable model={chartTableModel(spec)} caption={title} /><ChartSourceLine spec={spec} /></div>
      ) : view === "chart" ? (
        <ChartPlot spec={spec} colors={colors} title={title} />
      ) : null}
      {(view === "source" || (!spec && !pending)) && (
        <pre className="max-h-80 overflow-auto border-t border-hairline/30 p-3 text-[12px] leading-[18px] text-ink">{code}</pre>
      )}
    </BlockFrame>
  );
}

export const ChartBlock = memo(ChartBlockComponent);
