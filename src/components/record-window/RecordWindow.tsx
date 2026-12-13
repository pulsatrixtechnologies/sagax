// The one record window (M-20261127-101): every record of every plugin opens
// in it, a ticket, a company, an invoice or a record of another product
// alike. The frame is the same for all: the head (the plugin's mark, the kind
// and number, the title, the state pills, close) at the top, then the tabs
// when the record has some, the body, and the foot of the opened card (open on
// the web, ask, copy, "up to date at", refresh).
//
// It is moved by its head and resized by its sides, its bottom edge and its
// four corners (the app's one handle look, `.app-resize-handle`); its size and
// place are kept per person and per type of window
// (src/lib/record-window-layout.ts, M-20261127-147). The handles live wholly
// inside the frame, which clips: a handle that stuck past the frame was cut
// there, never reachable, and left 3 px of band to hunt for on a window that
// fills the app (M-20261129-030). The top edge between its two corners stays
// the head, which moves the window. It never goes past the app's window: what
// is kept is bounded by the window of now, 16 px from each side
// (M-20261127-124), so there is always room to seize a corner. The body never
// scrolls as a whole: each side scrolls
// on its own (RecordSplit.tsx) and the tabs stay out of what scrolls
// (M-20261127-134).
//
// The window places itself: HoverCard holds it at the top left of the app's
// window (`placeRecordWindow`) and the frame sits at its own place inside.
// Painted from the shared Settings dialog surface; nothing here writes a colour of its own.
//
// A sheet (RecordSheet.tsx: a note to edit or write, M-20261129-033) opens in
// the frame's own sheet host, over the whole window and never past it.
//
// In the desktop app the head offers « Open in a window » beside its close
// (own-window-scope.tsx, M-20261210-006): the record then lives in a desktop
// window of its own, where this same frame fills that window (the system
// moves and sizes it, so no handle and no drag here) and its head offers
// « Put back in the app ».
import { SETTINGS_WINDOW_SURFACE } from "@/components/SettingsPrimitives";
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode, type Ref } from "react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { RECORD_CARD_MARGIN, RECORD_CARD_MIN, keepRecordWindow, recordWindowBox, recordWindowView, useRecordWindow, type RecordWindowBox } from "@/lib/record-window-layout";
import { RecordSheetHost } from "./RecordSheet";
import { HEAD_CLEAR_OF_TWO, RecordOwnWindowControl, useRecordOwnWindow } from "./own-window-scope";

/** A step of the keyboard on an edge. */
const KEY_STEP = 24;

/** What a press on the head never drags: the head's own controls. */
const NO_DRAG = "button, a, input, textarea, select, label, [role=button], [role=tab], [role=combobox], [contenteditable=true], [data-record-window-nodrag]";

/** An edge or a corner of the frame; the corner's name is its two sides. The
 * top edge has none of its own: its middle is the head, which moves the window. */
type Edge = "e" | "s" | "w" | "ne" | "nw" | "se" | "sw";

/** The box after a travel of the pointer on one edge or corner, bounded by the window (its minimum readable size too, when the window has room for it). */
export function resizedBox(start: RecordWindowBox, edge: Edge, dx: number, dy: number, view: { width: number; height: number }): RecordWindowBox {
  const m = RECORD_CARD_MARGIN;
  const right = start.left + start.width;
  const bottom = start.top + start.height;
  const bounded = (size: number, most: number, least: number) => Math.min(most, Math.max(Math.min(least, most), size));
  let { left, top, width, height } = start;
  if (edge === "e" || edge === "ne" || edge === "se") width = bounded(start.width + dx, view.width - m - start.left, RECORD_CARD_MIN.width);
  if (edge === "w" || edge === "nw" || edge === "sw") {
    // the right edge stays where it is
    width = bounded(start.width - dx, right - m, RECORD_CARD_MIN.width);
    left = right - width;
  }
  if (edge === "s" || edge === "se" || edge === "sw") height = bounded(start.height + dy, view.height - m - start.top, RECORD_CARD_MIN.height);
  if (edge === "ne" || edge === "nw") {
    // the bottom edge stays where it is
    height = bounded(start.height - dy, bottom - m, RECORD_CARD_MIN.height);
    top = bottom - height;
  }
  return { left: Math.round(left), top: Math.round(top), width: Math.round(width), height: Math.round(height) };
}

/** The box after the head was dragged, kept whole inside the window. */
export function movedBox(start: RecordWindowBox, dx: number, dy: number, view: { width: number; height: number }): RecordWindowBox {
  const m = RECORD_CARD_MARGIN;
  return {
    ...start,
    left: Math.round(Math.min(Math.max(m, start.left + dx), Math.max(m, view.width - m - start.width))),
    top: Math.round(Math.min(Math.max(m, start.top + dy), Math.max(m, view.height - m - start.height))),
  };
}

function Handle({ edge, label, title, box, view, onLive, onDone, onReset }: {
  edge: Edge; label: string; title: string; box: RecordWindowBox; view: { width: number; height: number };
  onLive: (box: RecordWindowBox | null) => void; onDone: (box: RecordWindowBox) => void; onReset: () => void;
}) {
  const gesture = useRef<{ pointer: number; x: number; y: number; start: RecordWindowBox; last: RecordWindowBox } | null>(null);
  const [resizing, setResizing] = useState(false);
  // a corner's name is its two sides: it moves both sizes at once
  const corner = edge.length === 2;
  const vertical = edge === "e" || edge === "w";
  const keyboard = edge === "e" || edge === "s";
  return (
    <div
      role="separator"
      aria-orientation={corner || edge === "s" ? "horizontal" : "vertical"}
      aria-label={label}
      aria-hidden={keyboard ? undefined : true}
      aria-valuemin={vertical ? RECORD_CARD_MIN.width : RECORD_CARD_MIN.height}
      aria-valuenow={vertical ? box.width : box.height}
      tabIndex={keyboard ? 0 : undefined}
      title={title}
      data-record-window-edge={edge}
      data-resizing={resizing || undefined}
      data-resize-corner={corner ? edge : undefined}
      className="app-resize-handle"
      onPointerDown={(event) => {
        if (event.button > 0) return;
        event.preventDefault();
        gesture.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, start: box, last: box };
        setResizing(true);
        event.currentTarget.setPointerCapture?.(event.pointerId);
      }}
      onPointerMove={(event) => {
        const from = gesture.current;
        if (!from || from.pointer !== event.pointerId) return;
        from.last = resizedBox(from.start, edge, event.clientX - from.x, event.clientY - from.y, view);
        onLive(from.last);
      }}
      onPointerUp={(event) => {
        const from = gesture.current;
        if (!from || from.pointer !== event.pointerId) return;
        gesture.current = null;
        setResizing(false);
        if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        // a press that moved nothing keeps what is kept (a window that bounds the box never overwrites it)
        if (from.last.width !== from.start.width || from.last.height !== from.start.height || from.last.left !== from.start.left) onDone(from.last);
        else onLive(null);
      }}
      onPointerCancel={() => { gesture.current = null; setResizing(false); onLive(null); }}
      onDoubleClick={onReset}
      onKeyDown={(event) => {
        if (event.key === "Enter") { event.preventDefault(); onReset(); return; }
        const across = edge === "e" ? (event.key === "ArrowLeft" ? -KEY_STEP : event.key === "ArrowRight" ? KEY_STEP : 0) : 0;
        const down = edge === "s" ? (event.key === "ArrowUp" ? -KEY_STEP : event.key === "ArrowDown" ? KEY_STEP : 0) : 0;
        if (!across && !down) return;
        event.preventDefault();
        onDone(resizedBox(box, edge, across, down, view));
      }}
    />
  );
}

export interface RecordWindowProps {
  /** the type of window ("<product>/<kind>", recordWindowType): its size and place are kept for it */
  type: string;
  /** the head: the mark, kind, number, title and pills (RecordCard's head); it moves the window */
  head: ReactNode;
  /** tabs across the whole window, under the head (a kind whose tabs sit over one side puts them in RecordSplit's `rightHead`) */
  tabs?: ReactNode;
  /** the body: a RecordSplit, or one block that scrolls on its own */
  children: ReactNode;
  /** the foot: the opened card's actions */
  foot?: ReactNode;
  busy?: boolean;
  /** the data attributes of the record's card (its layout, its state), kept on the frame */
  data?: Record<string, string>;
  className?: string;
  /** the frame's box (the container a kind's narrow layout reads) */
  frameRef?: Ref<HTMLDivElement>;
}

/** The frame. In a test renderer with no layout the box is the default one. */
export function RecordWindow({ type, head, tabs, children, foot, busy, data, className, frameRef }: RecordWindowProps) {
  const kept = useRecordWindow(type);
  const own = useRecordOwnWindow();
  // in a desktop window of its own the frame is that window: the system moves and sizes it
  const fill = own.detached === true;
  const control = fill ? Boolean(own.back) : Boolean(own.open);
  const [view, setView] = useState(recordWindowView);
  const [live, setLive] = useState<RecordWindowBox | null>(null);
  const [sheetHost, setSheetHost] = useState<HTMLDivElement | null>(null);
  const drag = useRef<{ pointer: number; x: number; y: number; start: RecordWindowBox; last: RecordWindowBox } | null>(null);
  useEffect(() => {
    const follow = () => setView(recordWindowView());
    window.addEventListener("resize", follow);
    return () => window.removeEventListener("resize", follow);
  }, []);
  // another type opened in this window (a step from a ticket to its company): its own size and place
  useEffect(() => { setLive(null); }, [type]);
  const box = live ?? recordWindowBox(kept, view);
  const keep = (next: RecordWindowBox) => {
    keepRecordWindow(type, { w: next.width, h: next.height, x: next.left, y: next.top });
    setLive(null);
  };
  const reset = () => {
    keepRecordWindow(type, { w: undefined, h: undefined });
    setLive(null);
  };
  const style: CSSProperties = { left: box.left, top: box.top, width: box.width, height: box.height };
  // every side but the top, whose middle is the head that moves the window, and
  // a handle at each of the four corners (M-20261129-030)
  const cornerLabel = t("recordCard.resize.corner");
  const edges: Array<[Edge, string]> = [["w", t("recordCard.resize.width")], ["e", t("recordCard.resize.width")], ["s", t("recordCard.resize.height")], ["nw", cornerLabel], ["ne", cornerLabel], ["sw", cornerLabel], ["se", cornerLabel]];
  const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button > 0 || (event.target as Element).closest?.(NO_DRAG)) return;
    drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, start: box, last: box };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  return (
    <div
      ref={frameRef}
      className={cn(SETTINGS_WINDOW_SURFACE, "@container absolute flex flex-col overflow-hidden text-[14px] leading-5", fill ? "inset-0 rounded-none border-0" : "[box-shadow:var(--float-shadow)]", className)}
      style={fill ? undefined : style}
      data-record-window-own={fill ? "" : undefined}
      data-record-window={type}
      {...data}
      aria-busy={busy ? "true" : undefined}
    >
      <div
        data-record-window-head=""
        className={cn("relative shrink-0", !fill && "cursor-grab touch-none active:cursor-grabbing", control && HEAD_CLEAR_OF_TWO)}
        onPointerDown={fill ? undefined : startDrag}
        onPointerMove={(event) => {
          const from = drag.current;
          if (!from || from.pointer !== event.pointerId) return;
          from.last = movedBox(from.start, event.clientX - from.x, event.clientY - from.y, view);
          setLive(from.last);
        }}
        onPointerUp={(event) => {
          const from = drag.current;
          if (!from || from.pointer !== event.pointerId) return;
          drag.current = null;
          if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
          if (from.last.left !== from.start.left || from.last.top !== from.start.top) keep(from.last);
          else setLive(null);
        }}
        onPointerCancel={() => { drag.current = null; setLive(null); }}
        onDoubleClick={(event) => {
          // a double-click on the head's empty part puts the window back in the middle
          if (fill || (event.target as Element).closest?.(NO_DRAG)) return;
          keepRecordWindow(type, { x: undefined, y: undefined });
        }}
      >
        {head}
        <RecordOwnWindowControl scope={own} size={{ width: box.width, height: box.height }} />
      </div>
      {tabs && <div className="shrink-0" data-record-window-tabs="">{tabs}</div>}
      <div className="relative flex min-h-0 flex-1 flex-col border-t border-[var(--settings-card-line)]" data-record-window-body=""><RecordSheetHost.Provider value={sheetHost}>{children}</RecordSheetHost.Provider></div>
      {foot}
      {!fill && edges.map(([edge, label]) => (
        <Handle key={edge} edge={edge} label={label} title={t("recordCard.resize.hint")} box={box} view={view} onLive={setLive} onDone={keep} onReset={reset} />
      ))}
      {/* a sheet's layer is placed against the frame: this node draws no box of its own */}
      <div ref={setSheetHost} className="contents" data-record-sheet-host="" />
    </div>
  );
}
