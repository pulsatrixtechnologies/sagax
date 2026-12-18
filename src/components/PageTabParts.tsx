// The Claude layout's right pane (interface presets, lot D3c of
// M-20261217-036, #8341; plan section 2.1): an open page beside the
// conversation, on its right, dressed as Claude's artifact pane from the
// page's own pieces. Its head is a tab (PageHeader `tab`: the title, "…" with
// the page's options, close), with full screen and the bot panel at the
// pane's right end; its modes (PAGE_MODES) are a bar under the tab: the
// version, present, design system, comments, share; a floating bar over the
// page holds pointer, Annotate, Edit and "Ask {bot}" (the in-place ask about a
// selected passage, PageSelectionAsk, or the conversation's own box beside).
// Claude's drawing tools (hand, text, grid, note, pen, shape) are left out
// (plan section 6): every button here runs a mode the page already has.
import { ChevronDown, MessageCircle, MessageSquarePlus, MousePointer2, PanelRight, Pencil, Play, Share, SlidersHorizontal } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { focusComposer } from "@/lib/composer-focus";
import { t } from "@/lib/i18n";
import type { PublishedPageSummary } from "../../shared/published-pages";
import { PAGE_MODE_LABEL, type PageMode } from "./page-toolbar-mode";

const TOOL = "window-no-drag flex h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-[13.5px] text-ink hover:bg-raised-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60";
const ICON = "window-no-drag flex size-8 shrink-0 items-center justify-center rounded-lg text-ink-secondary hover:bg-raised-hover hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60";
const PRESSED = "bg-raised-hover text-ink";

/** The tab's own controls drawn flat in it: the title (rename), "…", close. */
const TAB_FLAT = [
  "[&_[data-page-title]]:h-8 [&_[data-page-title]]:border-transparent [&_[data-page-title]]:bg-transparent [&_[data-page-title]]:shadow-none",
  "[&_[data-page-more]]:size-7 [&_[data-page-more]]:border-transparent [&_[data-page-more]]:bg-transparent [&_[data-page-more]]:shadow-none",
  "[&_[data-page-close]]:size-7 [&_[data-page-close]]:border-transparent [&_[data-page-close]]:bg-transparent [&_[data-page-close]]:shadow-none",
].join(" ");

/** The page as a pane beside the conversation: its head and its modes in
 * the flow above the page, no fade over it (the pill's head floats over a
 * page that fills the stage). */
export function paneBar<T extends { header: string; column?: string; bodyStyle?: unknown; fade: boolean }>(bar: T, pane: boolean): T {
  return pane ? { ...bar, header: "", column: undefined, bodyStyle: undefined, fade: false } : bar;
}

/** The page's head as Claude's artifact tab: the title, its "…" and close in
 * one tab at the start, then `trailing` at the pane's right end. The same
 * drag strip as the pill's head. */
export function PageTabHeader({ title, actions, close, lead, trailing, className }: { title: ReactNode; actions: ReactNode; close: ReactNode; lead?: ReactNode; trailing?: ReactNode; className?: string }) {
  return (
    <header data-page-header data-page-header-look="tab" className={cn("relative z-[2] flex h-14 shrink-0 items-center gap-2 bg-app px-2.5", className)}>
      <div data-page-drag aria-hidden="true" className="window-drag !pointer-events-none absolute inset-x-0 top-0 -z-10 h-14" />
      {lead}
      <div data-page-tab="" className={cn("window-no-drag flex h-9 min-w-0 max-w-[70%] items-center gap-0.5 rounded-lg bg-raised-hover px-1 text-[14px] text-ink", TAB_FLAT)}>
        <span className="min-w-0 flex-1">{title}</span>
        {actions}
        {close}
      </div>
      <div className="ml-auto flex items-center gap-1">{trailing}</div>
    </header>
  );
}

/** The conversation's column beside a page on its right: wider than the
 * Sagax side column (the page took the left), its edge on its right. */
export const PANE_RIGHT_CHAT = "order-1 w-[min(34rem,48%)] max-w-[36rem] flex-none border-r border-pane-edge";

/** The bot panel, from the pane's top right (the conversation's own button while no page is beside it). */
export interface PagePanelToggle {
  open: boolean;
  onToggle: () => void;
}

/** The tab's right end: full screen (the page's own button, bare), then the bot panel. */
export function PageTabTrailing({ fullscreen, panel }: { fullscreen: ReactNode; panel?: PagePanelToggle }) {
  const label = t(panel?.open ? "chat.closePanel" : "chat.openPanel");
  return <>
    <span className="contents [&>button]:size-8 [&>button]:rounded-lg [&>button]:border-transparent [&>button]:bg-transparent [&>button]:shadow-none [&>button]:text-ink-secondary">
      {fullscreen}
    </span>
    {panel && (
      <button type="button" data-page-bot-panel="" aria-expanded={panel.open} aria-label={label} title={label} onClick={panel.onToggle} className={cn(ICON, panel.open && PRESSED)}>
        <PanelRight size={17} aria-hidden="true" />
      </button>
    )}
  </>;
}

/** The page's modes as a bar under the tab: the version shown, present, design system, comments, share. */
export function PageModesBar({ page, version, design, mode, onMode, onShare }: {
  page: PublishedPageSummary;
  version: number | null;
  /** a design page: its design system */
  design: boolean;
  mode: PageMode | null;
  onMode: (mode: PageMode) => void;
  onShare?: () => void;
}) {
  const modeButton = (id: PageMode, icon: ReactNode, extra?: ReactNode) => (
    <button type="button" data-page-mode-button={id} aria-pressed={mode === id} aria-label={t(PAGE_MODE_LABEL[id])} title={t(PAGE_MODE_LABEL[id])} onClick={() => onMode(id)} className={cn(TOOL, mode === id && PRESSED)}>
      {icon}{extra}
    </button>
  );
  return (
    <div data-page-modes-bar="" className="flex h-11 shrink-0 items-center gap-1 px-3">
      <button type="button" data-page-mode-button="versions" aria-pressed={mode === "versions"} onClick={() => onMode("versions")} disabled={page.versions.length < 2} className={cn(TOOL, mode === "versions" && PRESSED, "disabled:hover:bg-transparent")}>
        {version !== null ? t("pages.versionN", { n: String(version) }) : t("pages.mode.versions")}
        {page.versions.length > 1 && <ChevronDown size={14} aria-hidden="true" className="text-ink-secondary" />}
      </button>
      <span className="ml-auto flex items-center gap-0.5">
        {modeButton("present", <Play size={16} aria-hidden="true" />)}
        {design && modeButton("design", <SlidersHorizontal size={16} aria-hidden="true" />)}
        {modeButton("comments", <MessageCircle size={16} aria-hidden="true" />, page.comments ? <span className="text-[12.5px] text-ink-secondary">{page.comments}</span> : null)}
        {onShare && (
          <button type="button" data-page-mode-button="share" onClick={onShare} className={cn(TOOL, "ml-1")}>
            <Share size={15} aria-hidden="true" />{t("pages.share")}
          </button>
        )}
      </span>
    </div>
  );
}

/** The floating bar over the page: pointer (no mode), Annotate, Edit, then Ask the bot. */
export function PageCanvasTools({ mode, onMode, onLeave, botName }: {
  mode: PageMode | null;
  onMode: (mode: PageMode) => void;
  onLeave: () => void;
  /** the page's bot, where the person can write to it */
  botName?: string;
}) {
  const pointer = mode !== "annotate" && mode !== "edit";
  const tool = (id: "annotate" | "edit", Icon: typeof Pencil) => (
    <button type="button" data-page-canvas-tool={id} aria-pressed={mode === id} aria-label={t(PAGE_MODE_LABEL[id])} title={t(PAGE_MODE_LABEL[id])}
      onClick={() => (mode === id ? onLeave() : onMode(id))} className={cn(ICON, mode === id && PRESSED)}>
      <Icon size={16} aria-hidden="true" />
    </button>
  );
  return (
    <div data-page-canvas-tools="" role="toolbar" className="absolute bottom-4 left-1/2 z-[4] flex -translate-x-1/2 items-center gap-0.5 rounded-xl bg-raised p-1 shadow-[0_0_0_1px_var(--color-hairline),0_6px_20px_rgb(0_0_0/0.18)]">
      <button type="button" data-page-canvas-tool="pointer" aria-pressed={pointer} aria-label={t("pages.canvas.pointer")} title={t("pages.canvas.pointer")}
        onClick={() => { if (!pointer) onLeave(); }} className={cn(ICON, pointer && PRESSED)}>
        <MousePointer2 size={16} aria-hidden="true" />
      </button>
      {tool("annotate", MessageSquarePlus)}
      {tool("edit", Pencil)}
      {botName && <>
        <span aria-hidden="true" className="mx-1 h-5 w-px bg-hairline" />
        <button type="button" data-page-canvas-ask="" title={t("pages.selection.composer", { name: botName })} onClick={() => focusComposer()} className={cn(TOOL, "text-ink-secondary")}>
          <MessageCircle size={15} aria-hidden="true" />{t("pages.canvas.ask", { name: botName })}
        </button>
      </>}
    </div>
  );
}
