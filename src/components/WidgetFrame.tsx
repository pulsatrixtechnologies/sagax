// A bot-written interactive widget (```widget fence): HTML, CSS and JS run
// in an iframe sandboxed to "allow-scripts" only. No same-origin, so the
// widget has an opaque origin and cannot read the app, its storage or its
// cookies; no forms, popups, top navigation or downloads; and the document
// opens with a CSP that forbids every network request. The only channel back
// is a height number the parent clamps. The document is drawn in a frame of
// the app's own page (WidgetHost), which keeps it from going anywhere else; a
// widget that tries is reset.
//
// The widget blends into the bubble: the document carries the shadcn/ui kit
// (src/lib/widget-kit.ts) themed from the active skin, the frame has no
// ground and no header of its own, and the tools (source, restart, full
// screen) are icons that show in the corner on hover or focus, and on a touch
// screen in a row of their own above the widget. A skin change
// posts the new theme to the frame instead of reloading it.
import { memo, useEffect, useId, useMemo, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Code, Maximize2, RotateCcw, TriangleAlert, X } from "lucide-react";
import geistLatin from "@fontsource-variable/geist/files/geist-latin-wght-normal.woff2?inline";

import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import {
  buildWidgetDocument,
  clampWidgetHeight,
  WIDGET_MESSAGE,
} from "@/lib/rich-blocks";
import { readWidgetHealth, WIDGET_HEALTH, widgetEdgeMask, type WidgetEdges } from "@/lib/widget-health";
import { acceptWidgetOpen } from "@/lib/sandboxed-open";
import { ASK_QUIET_BUTTON } from "./AskCard";
import { BlockActions } from "./BlockActions";
import { WidgetHost } from "./WidgetHost";
import { readWidgetTheme, WIDGET_CORE_TOKENS, WIDGET_THEME_MESSAGE, widgetFontFace, type WidgetTheme } from "@/lib/widget-kit";

const DEFAULT_HEIGHT = 120;
const FONT_FACE = widgetFontFace(geistLatin);

/** What tells one look from another where content is drawn: the skin's core
 * tokens there and what the app as a whole wears. Reading every token is for
 * when this changed. */
function widgetThemeKey(element: Element): string {
  const style = getComputedStyle(element);
  return JSON.stringify([WIDGET_CORE_TOKENS.map((name) => style.getPropertyValue(name)), { ...document.documentElement.dataset }]);
}

/** What else changes the look of the whole app: the color, its intensity and
 * texture, the font, more contrast. */
const ROOT_LOOK_ATTRIBUTES = ["data-skin-tint", "data-skin-depth", "data-skin-texture", "data-font", "data-contrast", "data-reduced-motion"];

/** The widget theme of the skin `ref` sits in, kept current: a skin change
 * anywhere (data-skin, class or data-theme) is read again. */
export function useWidgetTheme(ref: RefObject<Element | null>): WidgetTheme {
  const [theme, setTheme] = useState<WidgetTheme>(() => readWidgetTheme(typeof document === "undefined" ? null : document.documentElement));
  useEffect(() => {
    let last = "";
    const read = () => {
      const key = ref.current ? widgetThemeKey(ref.current) : "";
      if (key && key === last) return;
      last = key;
      const next = readWidgetTheme(ref.current);
      setTheme((current) => current.css === next.css && JSON.stringify(current.tokens) === JSON.stringify(next.tokens) ? current : next);
    };
    read();
    if (typeof MutationObserver === "undefined" || typeof document === "undefined") return;
    const observer = new MutationObserver(read);
    observer.observe(document.documentElement, { subtree: true, attributeFilter: ["data-skin", "class", "data-theme", ...ROOT_LOOK_ATTRIBUTES] });
    return () => observer.disconnect();
  }, [ref]);
  return theme;
}

/** Hand a frame its theme. The frame has an opaque origin, hence "*"; the
 * message carries only the theme rule and its scheme (WidgetHost's page takes
 * the scheme, its frame must have the document's). */
export function postWidgetTheme(frame: HTMLIFrameElement | null, theme: WidgetTheme): void {
  frame?.contentWindow?.postMessage({ type: WIDGET_THEME_MESSAGE, css: theme.css, scheme: theme.scheme }, "*");
}

function SandboxedFrame({ srcDoc, title, theme, fill = false, onEscaped, onFailure }: {
  srcDoc: string;
  title: string;
  theme: WidgetTheme;
  fill?: boolean;
  onEscaped: () => void;
  /** The widget's own script threw. */
  onFailure: (stopped: boolean) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [edges, setEdges] = useState<WidgetEdges>({ left: false, right: false });
  const failure = useRef(onFailure);
  failure.current = onFailure;
  const [height, setHeight] = useState(DEFAULT_HEIGHT);
  const themeRef = useRef(theme);
  themeRef.current = theme;

  // a skin change after load: the frame swaps its theme rule in place
  useEffect(() => {
    postWidgetTheme(frame.current, theme);
  }, [theme]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const source = frame.current?.contentWindow;
      if (acceptWidgetOpen(event, source)) return;
      if (event.source !== source) return;
      const health = readWidgetHealth(event.data);
      if (health) {
        if ("crashed" in health) failure.current(health.crashed);
        else setEdges(health.edges);
        return;
      }
      const data = event.data as { type?: unknown; height?: unknown } | null;
      if (!data || data.type !== WIDGET_MESSAGE) return;
      const next = clampWidgetHeight(data.height);
      if (next !== null) setHeight(next);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [srcDoc]);

  return (
    <WidgetHost
      frame={frame}
      html={srcDoc}
      title={title}
      scheme={theme.scheme}
      // the document was built with the theme of its first render
      onLoaded={() => postWidgetTheme(frame.current, themeRef.current)}
      onEscaped={onEscaped}
      // the frame's color-scheme must match its document's, or Chromium
      // paints an opaque canvas behind a transparent widget
      style={{ ...(fill ? {} : { height }), colorScheme: theme.scheme, maskImage: widgetEdgeMask(edges) }}
      className={fill ? "block size-full border-0 bg-transparent" : "block w-full border-0 bg-transparent"}
    />
  );
}

const TOOL = "flex size-6 items-center justify-center rounded-md text-ink-secondary hover:bg-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:pointer-events-none disabled:opacity-40 touch:size-11";

/** An action can fail while the rest of the widget keeps its state. */
function useWidgetFailure(run: string | number, restart: () => void, focusTarget: RefObject<HTMLElement | null>, className?: string) {
  const [failure, setFailure] = useState<{ run: typeof run; stopped: boolean }>();
  const onFailure = (stopped: boolean) => setFailure({ run, stopped });
  const dismiss = () => {
    setFailure(undefined);
    focusTarget.current?.focus();
  };
  const notice = failure?.run === run && (
    <div role="alert" data-widget-crashed={failure.stopped ? "" : undefined} className={cn("flex flex-wrap items-center gap-x-2 gap-y-1 py-1.5 text-[12.5px] leading-5 text-ink-secondary", className)}>
      <TriangleAlert size={14} aria-hidden="true" className="shrink-0 text-warning" />
      <span className="min-w-0">{failure.stopped ? t("rich.widget.crashed") : t("rich.widget.partial")}</span>
      <button type="button" onClick={failure.stopped ? restart : dismiss} className={cn(ASK_QUIET_BUTTON, "my-0 text-ink inset-ring inset-ring-ink/[0.16]")}>
        {failure.stopped ? t("rich.widget.restart") : t("common.close")}
      </button>
    </div>
  );
  return { onFailure, notice };
}

function WidgetFrameComponent({ code, pending = false, imperfect = false }: { code: string; pending?: boolean; imperfect?: boolean }) {
  const frameRef = useRef<HTMLDivElement>(null);
  const theme = useWidgetTheme(frameRef);
  const [showSource, setShowSource] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [generation, setGeneration] = useState(0);
  const [escapes, setEscapes] = useState(0);
  // built once per code: a skin change is posted to the frame, not reloaded
  const firstTheme = useRef(theme);
  const srcDoc = useMemo(() => buildWidgetDocument(code, firstTheme.current, FONT_FACE, WIDGET_HEALTH), [code]);
  const title = t("rich.widget.title");
  // a widget that keeps leaving its frame is stopped after the second reset
  const blocked = escapes >= 2;
  // a crash is that of one run of one document: a restart or new code clears it
  const run = `${generation}\n${srcDoc}`;
  const restart = () => {
    setEscapes(0);
    setGeneration((value) => value + 1);
  };
  const { onFailure, notice } = useWidgetFailure(run, restart, frameRef);
  const reset = () => {
    setEscapes((value) => value + 1);
    setGeneration((value) => value + 1);
  };
  const sourceLabel = showSource ? t("rich.hideSource") : t("rich.viewSource");

  return (
    <div ref={frameRef} tabIndex={-1} dir="ltr" role="group" aria-label={title} data-widget-frame="" className="group/widget relative my-2 min-w-0">
      <div
        data-widget-tools=""
        className="pointer-events-none absolute end-1.5 -top-3 z-10 flex items-center gap-0.5 rounded-lg border border-hairline/40 bg-panel/95 p-0.5 opacity-0 shadow-sm backdrop-blur transition-opacity duration-micro group-hover/widget:pointer-events-auto group-hover/widget:opacity-100 group-focus-within/widget:pointer-events-auto group-focus-within/widget:opacity-100 touch:pointer-events-auto touch:opacity-100 touch:static touch:-mt-2 touch:mb-0.5 touch:ms-auto touch:w-fit touch:border-transparent touch:bg-transparent touch:p-0 touch:shadow-none touch:backdrop-blur-none empty:hidden has-[.ui-movable]:pointer-events-auto has-[.ui-movable]:opacity-100"
      >
        <BlockActions zone="widgetTools">
        <button key="source" type="button" className={cn(TOOL, showSource && "bg-raised text-ink")} onClick={() => setShowSource((value) => !value)} aria-pressed={showSource} aria-label={sourceLabel} title={sourceLabel}>
          <Code size={13} aria-hidden="true" />
        </button>
        <button key="restart" type="button" className={TOOL} onClick={restart} aria-label={t("rich.widget.restart")} title={t("rich.widget.restart")} disabled={pending}>
          <RotateCcw size={13} aria-hidden="true" />
        </button>
        <button key="fullscreen" type="button" className={TOOL} onClick={() => setFullscreen(true)} aria-label={t("rich.fullscreen")} title={t("rich.fullscreen")} disabled={pending || blocked}>
          <Maximize2 size={13} aria-hidden="true" />
        </button>
        </BlockActions>
      </div>
      {pending ? (
        <p role="status" className="py-3 text-[12px] text-ink-secondary">{t("rich.widget.pending")}</p>
      ) : blocked ? null : (
        <SandboxedFrame key={generation} srcDoc={srcDoc} title={title} theme={theme} onEscaped={reset} onFailure={onFailure} />
      )}
      {!pending && !blocked && notice}
      {imperfect && !pending && !blocked && <p data-widget-imperfect="" className="pt-1 text-[11px] text-ink-tertiary">{t("rich.widget.imperfect")}</p>}
      {escapes > 0 && <p role="alert" className="py-1.5 text-[11.5px] text-warning">{blocked ? t("rich.widget.blocked") : t("rich.widget.escaped")}</p>}
      {(showSource || pending) && (
        <pre className="mt-1.5 max-h-80 overflow-auto rounded-xl border border-hairline/40 bg-inset p-3 text-[12.5px] leading-relaxed text-ink">{code}</pre>
      )}
      {fullscreen && <WidgetDialog srcDoc={srcDoc} title={title} theme={theme} onClose={() => setFullscreen(false)} />}
    </div>
  );
}

function WidgetDialog({ srcDoc, title, theme, onClose }: { srcDoc: string; title: string; theme: WidgetTheme; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const labelId = useId();
  const [generation, setGeneration] = useState(0);
  const restart = () => setGeneration((value) => value + 1);
  const { onFailure, notice } = useWidgetFailure(generation, restart, closeRef, "border-t border-hairline/30 px-4");
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      previous?.focus();
    };
  }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm sm:p-6" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby={labelId} className="flex h-full w-full max-w-[1400px] flex-col overflow-hidden rounded-2xl border border-hairline/40 bg-panel shadow-2xl">
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-hairline/30 px-4 py-2.5">
          <span id={labelId} className="text-[13px] font-medium text-ink">{title}</span>
          <button ref={closeRef} type="button" onClick={onClose} aria-label={t("attach.close")} className="flex size-8 items-center justify-center rounded-lg text-ink-secondary hover:bg-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60">
            <X size={17} />
          </button>
        </header>
        <div className="min-h-0 flex-1 p-4">
          <SandboxedFrame key={generation} srcDoc={srcDoc} title={title} theme={theme} fill onEscaped={restart} onFailure={onFailure} />
        </div>
        {notice}
      </div>
    </div>,
    document.body,
  );
}

export const WidgetFrame = memo(WidgetFrameComponent);
