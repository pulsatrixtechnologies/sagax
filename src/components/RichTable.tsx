// One table view for every tabular thing in a message: GFM tables (whose cells
// keep their rendered Markdown: links, mentions, code) and ```csv fences.
// Sticky header, hairline rows, horizontal scroll inside the bubble,
// numeric columns right-aligned with tabular figures, click-to-sort headers,
// a filter box once a table is large, and copy as CSV or Markdown.
//
// File previews (a .csv or .tsv a bot sends) use the virtualized grid below
// (GridTable): search, wrap, copy, download and an expanded dialog.
// RichTable picks one from its props: a `model` is a message table, `columns`
// and `rows` are a file preview.
import { useUiCustomize } from "./ui-customize/UiCustomizeMode";
import { BlockActions } from "./BlockActions";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { Children, cloneElement, isValidElement, useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp, ArrowUpDown, Check, ChevronLeft, ChevronRight, Copy, Download, Expand, Maximize2, Search, SlidersHorizontal, Table2, WrapText, X } from "lucide-react";

import { cn } from "@/lib/cn";
import { activeLocale, t } from "@/lib/i18n";
import { copyText } from "@/lib/copy-text";
import { isTableNumber, tableCsv, tableRowOrder, type TableSort } from "@/lib/table-helpers";
import { columnMinimums, fitsColumns } from "@/lib/table-fit";
import {
  nextSort,
  numericColumns,
  parseDelimited,
  tableToCsv,
  tableToHtml,
  tableToMarkdown,
  visibleRowOrder,
  type ColumnAlign,
  type SortState,
} from "@/lib/rich-blocks";
import { useCopyFeedback } from "./rich-ui";
import { ViewerDialog } from "./ViewerDialog";

/** "1 row" / "N rows" by the active language's plural rule (French: 0 and 1
 * use the singular form). */
export function tableRowLabel(count: number): string {
  let one = count === 1;
  try {
    one = new Intl.PluralRules(activeLocale()).select(count) === "one";
  } catch {
    /* an unknown locale keeps the English rule */
  }
  return one ? t("rich.table.rowsOne", { count }) : t("rich.table.rows", { count });
}

/** Horizontal edge fade while a table scrolls inside a bubble: left once
 * scrolled, right while more columns remain. */
function useTableScrollFade() {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const left = el.scrollLeft > 1;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setEdges((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    // Sorting or filtering can resize the table without resizing its container.
    for (const child of Array.from(el.children)) observer.observe(child);
    return () => observer.disconnect();
  }, [measure]);
  return { ref, onScroll: measure, edges };
}

export interface TableModel {
  header: Array<{ content: ReactNode; text: string }>;
  rows: Array<{ cells: ReactNode[]; text: string[] }>;
  align: ColumnAlign[];
}

/** Tables with more rows than this get a filter box. */
export const FILTER_THRESHOLD = 8;
/** The tools button's width at the end of the title row, in px. */
const TABLE_TOOLS_ROOM = 28;
const LONG_TABLE_ROWS = 80;

interface HastLike {
  type?: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastLike[];
}

/** All text of a hast node, code included (a table cell's code is data). */
export function hastText(node: HastLike | undefined): string {
  if (!node) return "";
  if (node.type === "text") return node.value ?? "";
  if (node.type === "element" && node.tagName === "br") return "\n";
  return (node.children ?? []).map(hastText).join("");
}

function elementChildren(node: ReactNode): ReactElement<{ children?: ReactNode; node?: HastLike; style?: { textAlign?: string } }>[] {
  return Children.toArray(node).filter(isValidElement) as ReactElement<{ children?: ReactNode; node?: HastLike; style?: { textAlign?: string } }>[];
}

function cellAlign(cell: ReactElement<{ node?: HastLike; style?: { textAlign?: string } }>): ColumnAlign {
  const value = cell.props.style?.textAlign ?? cell.props.node?.properties?.align;
  return value === "left" || value === "right" || value === "center" ? value : null;
}

/** Build the model from what react-markdown hands a `table` component:
 * rendered children (thead/tbody > tr > th/td elements) plus, on each cell
 * element, its hast node for the plain text used by sort, filter and copy. */

/** Strip a break's formatting newline so wrapped cells and copy stay faithful. */
function cellContent(node: ReactNode): ReactNode {
  if (Array.isArray(node)) return node.map((child, index) => {
    const previous = node[index - 1];
    return typeof child === "string" && isValidElement(previous) && previous.type === "br" ? child.replace(/^\n/, "") : cellContent(child);
  });
  if (!isValidElement(node)) return node;
  const element = node as ReactElement<{ children?: ReactNode }>;
  return element.props.children === undefined ? element : cloneElement(element, { children: cellContent(element.props.children) });
}

export function tableModelFromMarkdown(children: ReactNode): TableModel | null {
  const sections = elementChildren(children);
  const rowsOf = (section: ReactElement<{ children?: ReactNode }>) => elementChildren(section.props.children);
  const headRow = sections.length ? rowsOf(sections[0]!)[0] : undefined;
  if (!headRow) return null;
  const headCells = elementChildren(headRow.props.children);
  const header = headCells.map((cell) => ({ content: cellContent(cell.props.children), text: hastText(cell.props.node).trim() }));
  const align = headCells.map(cellAlign);
  const rows = sections.slice(1).flatMap(rowsOf).map((row) => {
    const cells = elementChildren(row.props.children);
    return { cells: cells.map((cell) => cellContent(cell.props.children)), text: cells.map((cell) => hastText(cell.props.node).trim()) };
  });
  return { header, rows, align };
}

/** A ```csv / ```tsv fence as a table model (first row is the header). */
export function tableModelFromDelimited(code: string, lang = "csv"): TableModel | null {
  const parsed = parseDelimited(code, lang.trim().toLowerCase() === "tsv" ? "\t" : undefined);
  if (parsed.length < 1) return null;
  const [head, ...body] = parsed as [string[], ...string[][]];
  const width = Math.max(head.length, ...body.map((row) => row.length));
  const pad = (row: string[]) => Array.from({ length: width }, (_unused, index) => row[index] ?? "");
  return {
    header: pad(head).map((text) => ({ content: text, text })),
    rows: body.map((row) => ({ cells: pad(row), text: pad(row) })),
    align: Array.from({ length: width }, () => null),
  };
}

export interface ModelTableProps { model: TableModel; dir?: "ltr" | "rtl"; caption?: string }

/** A cell longer than this, or with more lines than CELL_EXPAND_LINES, is
 * clamped in the table and opens whole in a dialog. */
export const CELL_EXPAND_CHARS = 140;
export const CELL_EXPAND_LINES = 4;

export function cellNeedsExpand(text: string): boolean {
  const value = text.trim();
  return value.length > CELL_EXPAND_CHARS || value.split(/\r?\n/).length > CELL_EXPAND_LINES;
}

/** A long cell: its first lines, and a button that opens the whole value
 * (rendered as in the table: links, code, math) with Copy. */
export function ExpandableCell({ content, text, column }: { content: ReactNode; text: string; column: string }) {
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  const { copied, copy } = useCopyFeedback();
  return (
    <div className="group/cell relative min-w-[10rem] max-w-[20rem]">
      <div className="line-clamp-4 whitespace-pre-wrap break-words [overflow-wrap:break-word] [word-break:normal]">{content}</div>
      <button
        type="button"
        onClick={(event) => setOpener(event.currentTarget)}
        className="mt-0.5 inline-flex items-center gap-1 rounded px-1 py-0.5 text-[11px] text-accent hover:bg-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
        aria-label={t("rich.table.expandCell", { column: column || "" })}
        title={t("rich.table.expandCell", { column: column || "" })}
      >
        <Expand size={11} aria-hidden="true" />
        {t("rich.table.showAll")}
      </button>
      {opener && (
        <ViewerDialog
          size="compact"
          title={column || t("rich.table.cell")}
          returnFocus={opener}
          onClose={() => setOpener(null)}
          bodyClassName="overflow-auto"
          actions={
            <button type="button" className="table-action" onClick={() => void copy("cell", text)} aria-label={copied === "cell" ? t("rich.copied") : t("rich.table.copyCell")} title={t("rich.table.copyCell")}>
              {copied === "cell" ? <Check size={15} className="text-success" /> : <Copy size={15} />}
            </button>
          }
        >
          <div dir="auto" className="whitespace-pre-wrap break-words p-4 text-[13.5px] leading-relaxed [overflow-wrap:break-word] [word-break:normal]">{content}</div>
        </ViewerDialog>
      )}
    </div>
  );
}

/** The name a screen reader announces for the table region: the table's own
 * first column, so each table says what it holds, 80 code points at most. */
function regionName(header: readonly string[]): string | null {
  const first = header[0]?.trim();
  if (!first) return null;
  const points = Array.from(first);
  return points.length > 80 ? points.slice(0, 80).join("") : first;
}

/** A message table (`model`) or a file preview (`columns` and `rows`). */
export function RichTable(props: ModelTableProps | RichTableProps) {
  return "model" in props ? <ModelTable {...props} /> : <GridTable {...props} />;
}

function ModelTable({ model, dir, caption, large = false }: ModelTableProps & { large?: boolean }) {
  const [sort, setSort] = useState<SortState>(null);
  const [fullscreen, setFullscreen] = useState<HTMLElement | null>(null);
  const revealTools = useInterfaceLayout().richBlockTools === "reveal" && !large;
  const [filter, setQuery] = useState("");
  const { draft, active: customizing } = useUiCustomize();
  const query = !large && draft.zones.tableTools.hidden.includes("filter") ? "" : filter;
  const { copied, copy } = useCopyFeedback();
  const scroll = useTableScrollFade();
  // Floating tools, keyboard scrolling and the hidden-column marks need the sticky titles' height.
  const measureHead = revealTools || large || model.rows.length > LONG_TABLE_ROWS || scroll.edges.left || scroll.edges.right;
  const headRow = useRef<HTMLTableRowElement>(null);
  // Keep rows still between pressing a link and releasing it, even though
  // the empty filter loses focus on pointer down (#10175).
  const [toolsPinned, setToolsPinned] = useState(false);
  const [headHeight, setHeadHeight] = useState(0);
  useEffect(() => {
    const row = headRow.current;
    if (!measureHead || !row) return;
    // A newly mounted row gets an initial border-box notification. Reading
    // offsetHeight before it arrives forces layout for every incoming table.
    const borderBox = typeof ResizeObserverEntry !== "undefined" && "borderBoxSize" in ResizeObserverEntry.prototype;
    if (!borderBox || typeof ResizeObserver === "undefined") setHeadHeight(row.offsetHeight);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const height = entry?.borderBoxSize?.[0]?.blockSize;
      setHeadHeight(height === undefined ? row.offsetHeight : Math.round(height));
    });
    observer.observe(row, borderBox ? { box: "border-box" } : undefined);
    return () => observer.disconnect();
  }, [measureHead]);
  const width = model.header.length;
  const texts = useMemo(() => model.rows.map((row) => row.text), [model]);
  const numeric = useMemo(() => numericColumns(texts, width), [texts, width]);
  const order = useMemo(() => visibleRowOrder(texts, { query, sort, numeric }), [texts, query, sort, numeric]);
  const alignOf = (column: number): ColumnAlign => model.align[column] ?? (numeric[column] ? "right" : null);
  const headerText = model.header.map((cell) => cell.text);
  const shownText = order.map((index) => texts[index]!);
  // Both copy buttons put the table structure on the clipboard next to the
  // plain text form, so a document receives real rows and columns and a plain
  // field still gets readable text.
  const richHtml = () => `<meta charset="utf-8">${tableToHtml(headerText, shownText, model.align)}`;
  const filterable = model.rows.length > FILTER_THRESHOLD;
  const minimums = useMemo(() => columnMinimums(model.header.map((cell) => cell.text), texts), [model, texts]);
  const [available, setAvailable] = useState<number | null>(null);
  useEffect(() => {
    const element = scroll.ref.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    // The bounding width, not clientWidth: a classic scrollbar (Windows,
    // Linux) comes and goes with the fit itself, and a fit that chases it
    // jitters the table endlessly at the edge width.
    const observer = new ResizeObserver(() => setAvailable(element.getBoundingClientRect().width || null));
    observer.observe(element);
    return () => observer.disconnect();
  }, [scroll.ref]);
  // A short message table shares the bubble when its columns can sit at their floors. A long one keeps a scroll box.
  const long = order.length > LONG_TABLE_ROWS;
  // A mouse's tools button sits on the last title, which leaves it room (styles.css).
  const toolsRoom = revealTools && window.matchMedia?.("(hover: hover) and (pointer: fine)").matches ? TABLE_TOOLS_ROOM : 0;
  const fit = fitsColumns({ wrap: true, virtual: long, minimums, available: available === null ? null : available - toolsRoom });

  return (
    <>
    <div className="chat-table" hidden={fullscreen ? true : undefined}>
    <div data-testid="rich-table" data-reveal-tools={revealTools ? "table" : undefined}
      data-tools-pinned={revealTools && toolsPinned ? "" : undefined}
      onBlur={revealTools ? (event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setToolsPinned(false);
      } : undefined}
      data-filtered={revealTools && query.trim() ? "" : undefined}
      style={measureHead && headHeight ? { "--table-head-height": `${headHeight}px` } as CSSProperties : undefined}
      className="group/table rich-table my-2 w-fit min-w-[min(100%,var(--chat-prose-max))] max-w-full overflow-hidden rounded-lg border border-hairline/50 bg-panel text-ink">
      <div data-block-tools="" onFocus={revealTools ? (event) => {
        if (!customizing && event.target.matches("input, :focus-visible")) setToolsPinned(true);
      } : undefined} className="flex flex-wrap items-center gap-1.5 border-b border-hairline/40 bg-inset px-2.5 py-1.5 text-[11px] text-ink-secondary">
        <Table2 size={12} aria-hidden="true" data-block-part="" data-block-icon="" className="shrink-0" />
        <span data-block-part="" data-block-label="" className="me-auto tabular-nums text-ink" aria-live="polite" data-testid="rich-table-rows">
          {query && order.length !== model.rows.length
            ? t("rich.table.filtered", { shown: order.length, count: model.rows.length })
            : tableRowLabel(model.rows.length)}
        </span>
        <BlockActions zone={large ? undefined : "tableTools"}>
          {filterable && (
            <label key="filter" data-block-part="" data-block-filter="" className="flex min-w-0 items-center gap-1 rounded border border-hairline/40 bg-panel px-1.5 py-0.5 focus-within:ring-2 focus-within:ring-accent/50">
              <Search size={11} aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t("rich.table.filter")}
                aria-label={t("rich.table.filter")}
                className="w-28 min-w-0 bg-transparent text-[11px] text-ink outline-none placeholder:text-ink-tertiary sm:w-36"
              />
            </label>
          )}
          <button key="csv"
            type="button"
            data-block-part=""
            onClick={() => void copy("csv", tableToCsv(headerText, shownText), richHtml())}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-ink-secondary hover:bg-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
            aria-label={copied === "csv" ? t("rich.copied") : t("rich.table.copyCsv")}
            title={t("rich.table.copyCsv")}
          >
            {copied === "csv" ? <Check size={11} className="text-success" aria-hidden="true" /> : <Copy size={11} aria-hidden="true" />}
            CSV
          </button>
          <button key="markdown"
            type="button"
            data-block-part=""
            onClick={() => void copy("md", tableToMarkdown(headerText, shownText, model.align), richHtml())}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-ink-secondary hover:bg-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
            aria-label={copied === "md" ? t("rich.copied") : t("rich.table.copyMarkdown")}
            title={t("rich.table.copyMarkdown")}
          >
            {copied === "md" ? <Check size={11} className="text-success" aria-hidden="true" /> : <Copy size={11} aria-hidden="true" />}
            Markdown
          </button>
          {!large && (
            <button key="fullscreen"
              type="button"
              data-block-part=""
              onClick={(event) => setFullscreen(event.currentTarget)}
              className="inline-flex min-h-6 min-w-6 items-center justify-center gap-1 rounded px-1.5 py-0.5 text-ink-secondary hover:bg-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
              aria-label={t("rich.table.fullscreen")}
              title={t("rich.table.fullscreen")}
            >
              <Maximize2 size={11} aria-hidden="true" />
            </button>
          )}
        </BlockActions>
      </div>
      {revealTools && <span data-block-reveal="" aria-hidden="true"><SlidersHorizontal size={13} /></span>}
      <div className="relative min-w-0">
        <div
          ref={scroll.ref}
          data-table-scroll=""
          data-fit={fit || undefined}
          data-overflow-left={scroll.edges.left ? "" : undefined}
          data-overflow-right={scroll.edges.right ? "" : undefined}
          onScroll={scroll.onScroll}
          className={cn("overflow-auto overscroll-x-contain", large ? "max-h-[calc(94dvh/var(--page-zoom,1)-10rem)]" : long ? "max-h-[min(70vh,34rem)]" : undefined)}
          tabIndex={0}
          role="region"
          aria-label={caption ?? regionName(headerText) ?? t("rich.table.region")}
        >
        <table dir={dir} className={cn("border-collapse text-[12.5px] text-ink", fit ? "w-full table-auto" : "w-max min-w-full")}>
          {/* The head and each title wear a name so a rule after :has() ends on a named element (#11017, #11005). */}
          <thead data-block-head>
            <tr ref={headRow}>
              {model.header.map((cell, column) => {
                const active = sort?.column === column ? sort.direction : null;
                const align = alignOf(column);
                return (
                  <th
                    key={column}
                    scope="col"
                    aria-sort={active === "asc" ? "ascending" : active === "desc" ? "descending" : undefined}
                    className={cn(
                      "sticky top-0 z-[1] border-b border-hairline bg-raised p-0 font-semibold text-ink",
                      !fit && "whitespace-nowrap",
                      align === "right" ? "text-end" : align === "center" ? "text-center" : "text-start",
                    )}
                    data-block-title=""
                  >
                    <div className={fit ? "break-words [overflow-wrap:anywhere]" : undefined} style={fit ? { minWidth: minimums[column] } : undefined}>
                    <button
                      type="button"
                      data-block-sort=""
                      onClick={() => setSort((current) => nextSort(current, column))}
                      title={t("rich.table.sort", { column: cell.text || String(column + 1) })}
                      className={cn(
                        "group/sort inline-flex min-h-[2rem] w-full items-center gap-1 px-2.5 py-2 hover:bg-raised-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60",
                        align === "right" ? "flex-row-reverse text-end" : align === "center" ? "justify-center" : "text-start",
                      )}
                    >
                      <span className="min-w-0">{cell.content}</span>
                      {active === "asc" ? (
                        <ArrowUp size={11} aria-hidden="true" className="shrink-0 text-accent" />
                      ) : active === "desc" ? (
                        <ArrowDown size={11} aria-hidden="true" className="shrink-0 text-accent" />
                      ) : (
                        <ArrowUpDown size={11} aria-hidden="true" className="shrink-0 opacity-0 transition-opacity group-hover/sort:opacity-50 group-focus-visible/sort:opacity-50 touch:opacity-50 motion-reduce:transition-none" />
                      )}
                    </button>
                    </div>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {order.map((index) => {
              const row = model.rows[index]!;
              return (
                <tr key={index} className="border-b border-hairline/30 last:border-b-0 hover:bg-raised/40">
                  {Array.from({ length: width }, (_unused, column) => {
                    const align = alignOf(column);
                    return (
                      <td
                        key={column}
                        className={cn(
                          "px-2.5 py-2 align-top text-ink",
                          fit
                            ? numeric[column] ? "tabular-nums" : undefined
                            : numeric[column]
                              ? "min-w-[4.5rem] tabular-nums whitespace-nowrap"
                              : "min-w-[7.5rem] max-w-[18rem] break-words [overflow-wrap:break-word] [word-break:normal]",
                          align === "right" ? "text-end" : align === "center" ? "text-center" : "text-start",
                        )}
                      >
                        <div dir="auto" className={fit ? "break-words [overflow-wrap:anywhere]" : undefined}>
                          {cellNeedsExpand(row.text[column] ?? "")
                            ? <ExpandableCell content={row.cells[column] ?? ""} text={row.text[column] ?? ""} column={headerText[column] ?? ""} />
                            : row.cells[column] ?? ""}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
            {order.length === 0 && (
              <tr>
                <td colSpan={Math.max(1, width)} className="py-3 text-center text-[12px] text-ink-secondary">
                  <span className="sticky left-0 block max-w-full px-2.5" style={{ width: available ?? undefined }}>
                    {t("rich.table.noMatch")}
                  </span>
                </td>
              </tr>
            )}
          </tbody>
        </table>
        </div>
        {(["left", "right"] as const).map((side) => scroll.edges[side] && (
          <div
            key={side}
            aria-hidden="true"
            data-table-fade={side}
            className={cn(
              "pointer-events-none absolute inset-y-0 w-8 from-panel to-transparent",
              side === "left" ? "left-0 bg-gradient-to-r" : "right-0 bg-gradient-to-l",
            )}
          />
        ))}
        {/* The mark sits on the titles: over the rows it could hide a digit of a value. */}
        {(["left", "right"] as const).map((side) => scroll.edges[side] && (
          <div
            key={side}
            aria-hidden="true"
            data-table-more={side}
            className={cn(
              "pointer-events-none absolute top-0 z-[2] flex h-(--table-head-height) items-center bg-raised text-ink",
              side === "left" ? "left-0" : "right-0",
            )}
          >
            {side === "left" ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
          </div>
        ))}
      </div>
    </div>
    </div>
    {fullscreen && (
      <TableDialog title={caption ?? t("rich.table.region")} returnFocus={fullscreen} onClose={() => setFullscreen(null)}>
        <ModelTable model={model} dir={dir} caption={caption} large />
      </TableDialog>
    )}
    </>
  );
}

/** A cell may set its own alignment over its column's (a chat widget's cells do). */
export interface TableCell { text: string; content?: ReactNode; align?: TableAlign; vAlign?: "top" | "middle" | "bottom" }
export type TableAlign = "left" | "center" | "right" | "start" | "end";
/** `width` fixes a column's px width instead of reading it from the text. */
export interface TableColumn extends TableCell { width?: number }
export interface RichTableProps {
  columns: TableColumn[];
  rows: TableCell[][];
  name?: string;
  expanded?: boolean;
  direction?: "rtl" | "ltr";
  /** The columns have no names: the heading row is left out, and so is sorting. */
  headless?: boolean;
}

/** Native modal supplies focus containment, Escape, inert background and focus restoration. */
export function TableDialog({ title, onClose, children, returnFocus }: { title: string; onClose: () => void; children: ReactNode; returnFocus: HTMLElement | null }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => { dialog.close(); if (returnFocus?.isConnected) returnFocus.focus(); };
  }, [returnFocus]);
  return createPortal(
    <dialog ref={ref} aria-labelledby={id} onCancel={onClose} onClose={onClose}
      onKeyDown={(event) => { if (event.key === "Escape") event.stopPropagation(); }}
      className="m-auto flex max-h-[calc(94dvh/var(--page-zoom,1))] w-[min(96vw/var(--page-zoom,1),1400px)] max-w-none flex-col overflow-hidden rounded-2xl border border-hairline bg-panel p-0 text-ink shadow-2xl backdrop:bg-black/55">
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-hairline/40 px-4 py-3">
        <h2 id={id} className="min-w-0 truncate text-sm font-medium">{title}</h2>
        <button type="button" autoFocus onClick={onClose} className="table-action" aria-label={t("table.close")}><X size={16} /></button>
      </header>
      <div className="min-h-0 overflow-auto p-3 sm:p-5">{children}</div>
    </dialog>, document.body,
  );
}

function GridTable({ columns, rows, name = t("table.title"), expanded = false, direction = "ltr", headless = false }: RichTableProps) {
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [sort, setSort] = useState<TableSort>(null);
  const [wrap, setWrap] = useState(true);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const values = useMemo(() => rows.map((row) => row.map((cell) => cell.text)), [rows]);
  const order = useMemo(() => tableRowOrder(values, deferredQuery, sort), [values, deferredQuery, sort]);
  useEffect(() => {
    if (copyState === "idle") return;
    const timer = setTimeout(() => setCopyState("idle"), 2500);
    return () => clearTimeout(timer);
  }, [copyState]);
  const csv = () => tableCsv(columns.map((column) => column.text), order.map((index) => values[index]!));
  const copy = async () => {
    const result = await copyText(csv());
    if (result !== "empty") setCopyState(result);
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob(["\uFEFF", csv()], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${name.replace(/\.(csv|tsv)$/i, "").replace(/[\\/:*?"<>|]/g, "_").slice(0, 150) || "table"}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const surface = (large: boolean) => (
    <div className="rich-table w-fit min-w-[min(100%,var(--chat-prose-max))] max-w-full overflow-hidden rounded-xl border border-hairline/50 bg-panel text-ink" dir="ltr">
      <div className="flex flex-wrap items-center gap-1 border-b border-hairline/40 px-2 py-1.5">
        {/* wide enough for its placeholder: with less room it takes a line of its own (#10171) */}
        <label className="flex min-w-[min(100%,15.5rem)] flex-1 items-center gap-2 px-1 text-ink-secondary">
          <Search size={13} aria-hidden="true" />
          <input value={query} onChange={(event) => setQuery(event.target.value)} aria-label={t("table.search")}
            placeholder={t("table.search")} className="w-full min-w-0 bg-transparent py-1 text-xs text-ink outline-none placeholder:text-ink-tertiary focus-visible:ring-1 focus-visible:ring-accent" />
        </label>
        <div className="ms-auto flex shrink-0 items-center gap-1">
        <button type="button" className="table-action" aria-label={t("table.wrap")} title={t("table.wrap")} aria-pressed={wrap} onClick={() => setWrap(!wrap)}><WrapText size={14} /></button>
        <button type="button" className="table-action" aria-label={t("table.copy")} title={t("table.copy")} onClick={() => void copy()}>{copyState === "copied" ? <Check size={14} /> : <Copy size={14} />}</button>
        <button type="button" className="table-action" aria-label={t("table.download")} title={t("table.download")} onClick={download}><Download size={14} /></button>
        {!large && <button type="button" className="table-action" aria-label={t("table.expand")} title={t("table.expand")} onClick={(event) => { trigger.current = event.currentTarget; setOpen(true); }}><Maximize2 size={14} /></button>}
        </div>
      </div>
      <TableViewport columns={columns} rows={rows} order={order} name={name} wrap={wrap} large={large} sort={sort} direction={direction} headless={headless}
        onSort={(column) => setSort(sort?.column !== column ? { column, descending: false } : !sort.descending ? { column, descending: true } : null)} />
      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline/40 px-3 py-2 text-[11px] text-ink-secondary">
        <span role="status">{t("table.count", { shown: order.length.toLocaleString(), total: rows.length.toLocaleString(), columns: columns.length })}</span>
        {copyState !== "idle" && <span role={copyState === "failed" ? "alert" : "status"}>{t(copyState === "failed" ? "table.copyFailed" : "table.copied")}</span>}
      </footer>
    </div>
  );
  return <><div hidden={open} className="chat-table">{surface(expanded)}</div>{open && <TableDialog title={name} returnFocus={trigger.current} onClose={() => setOpen(false)}>{surface(true)}</TableDialog>}</>;
}

function TableViewport({ columns, rows, order, name, wrap, large, sort, onSort, direction, headless = false }: RichTableProps & {
  order: number[]; wrap: boolean; large: boolean; sort: TableSort; onSort: (column: number) => void;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLTableSectionElement>(null);
  const [headingHeight, setHeadingHeight] = useState(40);
  useEffect(() => {
    if (!heading.current) return;
    const observer = new ResizeObserver(([entry]) => { if (entry) setHeadingHeight(entry.target.getBoundingClientRect().height); });
    observer.observe(heading.current);
    return () => observer.disconnect();
  }, []);
  const virtual = order.length > LONG_TABLE_ROWS;
  const minimums = useMemo(() => columnMinimums(columns.map((column) => column.text), rows.map((row) => row.map((cell) => cell.text))), [columns, rows]);
  const [available, setAvailable] = useState<number | null>(null);
  useEffect(() => {
    const element = scroll.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    // The bounding width, not clientWidth: a classic scrollbar (Windows,
    // Linux) comes and goes with the fit itself, and a fit that chases it
    // jitters the table endlessly at the edge width.
    const observer = new ResizeObserver(() => setAvailable(element.getBoundingClientRect().width || null));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const fit = fitsColumns({ wrap, virtual, minimums, available });
  const widths = useMemo(() => columns.map((column, index) => column.width ?? Math.min(320, Math.max(140,
    Math.max(column.text.length, ...rows.slice(0, 100).map((row) => Math.min(40, row[index]?.text.length ?? 0))) * 7 + 40,
  ))), [columns, rows]);
  const numeric = useMemo(() => columns.map((_, index) => {
    const nonempty = rows.slice(0, 200).map((row) => row[index]?.text.trim() ?? "").filter(Boolean);
    return nonempty.length > 0 && nonempty.every(isTableNumber);
  }), [columns, rows]);
  const virtualizer = useVirtualizer({ count: order.length, getScrollElement: () => scroll.current, estimateSize: () => 42,
    getItemKey: (index) => order[index]!, overscan: 6, enabled: virtual, initialRect: { width: 800, height: 400 }, scrollMargin: headingHeight });
  useEffect(() => { if (scroll.current) scroll.current.scrollTop = 0; }, [order]);
  useEffect(() => { virtualizer.measure(); }, [wrap, widths, virtualizer]);
  const items = virtual ? virtualizer.getVirtualItems() : order.map((id, index) => ({ key: id, index, start: 0, end: 0 }));
  const before = virtual && items.length ? Math.max(0, items[0]!.start - headingHeight) : 0;
  const after = virtual && items.length ? Math.max(0, virtualizer.getTotalSize() - items.at(-1)!.end + headingHeight) : 0;
  const alignment = (column: TableColumn, index: number) => column.align ?? (numeric[index] || direction === "rtl" ? "right" : "left");
  return <div ref={scroll} tabIndex={0} role="region" aria-label={name} className="overflow-auto overscroll-x-contain focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60"
    style={{ maxHeight: large ? "calc(65dvh / var(--page-zoom, 1))" : virtual || !wrap ? 400 : undefined }} data-fit={fit || undefined}>
    <table dir={direction} aria-label={name} aria-rowcount={order.length + 1} className={`w-full ${fit ? "table-auto" : "table-fixed"} border-separate border-spacing-0 text-[13px]`} style={fit ? undefined : { minWidth: widths.reduce((a, b) => a + b, 0) }}>
      {!fit && <colgroup>{widths.map((width, index) => <col key={index} style={{ width }} />)}</colgroup>}
      <thead ref={heading} hidden={headless} className="sticky top-0 z-10 bg-raised"><tr aria-rowindex={1}>
        {columns.map((column, index) => <th key={index} scope="col" aria-sort={sort?.column === index ? sort.descending ? "descending" : "ascending" : "none"}
          className="h-10 border-b border-hairline/60 px-3 py-2 font-medium" style={{ textAlign: alignment(column, index) }}>
          <div className="break-words [overflow-wrap:anywhere]" style={fit ? { minWidth: minimums[index] } : undefined}>
            <span dir="auto">{column.content ?? (column.text || t("table.column", { number: index + 1 }))}</span>
            <button type="button" className="table-action ms-1 inline-flex align-middle" aria-label={t("table.sort", { column: column.text || index + 1 })} title={t("table.sort", { column: column.text || index + 1 })} onClick={() => onSort(index)}>
              {sort?.column === index && sort.descending ? <ArrowDown size={12} /> : <ArrowUp size={12} className={sort?.column === index ? "" : "opacity-35"} />}
            </button>
          </div>
        </th>)}
      </tr></thead>
      <tbody>
        {before > 0 && <tr aria-hidden="true"><td colSpan={columns.length} style={{ height: before, padding: 0 }} /></tr>}
        {items.map((item) => <tr key={item.key} data-index={item.index} ref={virtual ? virtualizer.measureElement : undefined} aria-rowindex={item.index + 2}
          className={item.index % 2 ? "bg-inset/35 hover:bg-raised/70" : "hover:bg-raised/70"}>
          {columns.map((column, index) => {
            const cell = rows[order[item.index]!]![index];
            return <td key={index} className="border-b border-hairline/20 px-3 py-2.5 align-top tabular-nums" style={{ textAlign: cell?.align ?? alignment(column, index), verticalAlign: cell?.vAlign }}>
              {cell && cellNeedsExpand(cell.text)
                ? <ExpandableCell content={cell.content ?? cell.text} text={cell.text} column={column.text} />
                : <div dir="auto" title={!wrap ? cell?.text : undefined} className={wrap ? "whitespace-pre-wrap break-words [overflow-wrap:anywhere]" : "truncate"}>{cell?.content ?? cell?.text}</div>}
            </td>;
          })}
        </tr>)}
        {after > 0 && <tr aria-hidden="true"><td colSpan={columns.length} style={{ height: after, padding: 0 }} /></tr>}
      </tbody>
    </table>
    {order.length === 0 && <p className="p-8 text-center text-sm text-ink-secondary">{t(rows.length ? "table.noResults" : "table.empty")}</p>}
  </div>;
}
