// The one side panel of an open page's modes (M-20261212-003): comments,
// annotations, versions, the editor and the design systems all open in this
// shell, so they share a header (the mode's icon, its name, its close), one
// width, one padding rhythm, a scrolling body and a foot for the actions.
//
// - Where: beside the page, in the page's own row (PageViewer.tsx). No scrim,
//   no focus trap: the page stays usable.
// - Focus: it moves into the panel when the panel opens and returns to the
//   page's Options when it leaves, unless the person already put it elsewhere.
// - Leaving: the panel plays its way out (`animate-panel-out`, one step
//   shorter than its way in) as a picture only. It is inert, hidden from the
//   accessibility tree and no longer `data-page-side`, so no key, click or
//   focus reaches it (MenuMotion.tsx).
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { X, type LucideIcon } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { CIRCLE_CLOSE_BUTTON, CIRCLE_ICON } from "@/lib/circle-button";
import { MOTION_MS } from "@/lib/motion";
import type { MenuMotion } from "../MenuMotion";
import { SkeletonRows } from "../Skeleton";
import type { PagePanel } from "../page-toolbar-mode";

/** How long a leaving panel stays mounted: `micro`, the step under the
 * `ui` step it arrives over. */
export const PAGE_PANEL_EXIT_MS = MOTION_MS.micro;

/** A card of the panel: the app's card on the window's ground (the Settings
 * card's fill and its one line). */
export const PANEL_CARD = "rounded-xl border border-[var(--settings-card-line)] bg-[var(--settings-card)]";
const FIELD = "w-full min-w-0 border border-[var(--settings-card-line)] text-ink placeholder:text-ink-secondary disabled:cursor-not-allowed disabled:opacity-50";
/** A text field inside a card of the panel: the window's ground, so it reads
 * as a place to write in both themes; its border takes the focus colour. */
export const PANEL_FIELD = `${FIELD} rounded-lg bg-app px-2.5 py-2 text-[13px] leading-[18px]`;
/** A text field on the panel's own ground (the foot's composer, the editor): the card's fill. */
export const PANEL_GROUND_FIELD = `${FIELD} rounded-xl bg-[var(--settings-card)] px-3 py-2.5 text-[13px] leading-[18px]`;
/** A field that grows with what is written in it, up to a few lines. */
export const PANEL_GROWING = "field-sizing-content max-h-40 min-h-[56px] resize-none";
/** A row's icon action (delete, remove): 28px, the hover wash, a pressed tone. */
export const PANEL_ICON_BUTTON = "ui-icon-button shrink-0 enabled:active:bg-selected";
/** A row that is itself a choice (a version, a design system). */
export const PANEL_ROW = "flex w-full min-w-0 items-center gap-2.5 px-3 py-2.5 text-left transition-colors duration-micro ease-standard hover:bg-hover/60 active:bg-selected disabled:cursor-not-allowed disabled:opacity-60 motion-reduce:transition-none";
/** The card that holds such rows, and the row that is the choice in use. */
export const PANEL_ROW_LIST = `${PANEL_CARD} flex flex-col overflow-clip`;
export const PANEL_ROW_PICKED = "bg-hover hover:bg-hover";

/** What the page hands every mode for its shell (PageModeSide.tsx). */
export interface PanelShell {
  /** The mode's name, as the page's bar says it. */
  name: string;
  motion: Pick<MenuMotion, "closing" | "exitProps">;
  onClose(): void;
  className?: string;
}

export function PageModePanel({ panel, name, icon: Icon, count, motion, onClose, footer, className, children }: PanelShell & {
  panel: PagePanel;
  icon: LucideIcon;
  /** How many items the mode holds (comments, notes, versions). */
  count?: number;
  /** The mode's actions, kept at the foot while the body scrolls. */
  footer?: ReactNode;
  children: ReactNode;
}) {
  const rootRef = useRef<HTMLElement>(null);
  const { closing } = motion;
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    if (!closing) {
      if (!root.contains(document.activeElement)) root.focus({ preventScroll: true });
      return;
    }
    // back to the page's Options, unless the person already went elsewhere
    const active = document.activeElement;
    if (active && active !== document.body && !root.contains(active)) return;
    root.closest("[data-page-surface]")?.querySelector<HTMLElement>("[data-page-more]")?.focus({ preventScroll: true });
  }, [closing]);
  const close = t("pages.panel.close", { name });
  return (
    <aside ref={rootRef} role="region" aria-label={name} tabIndex={-1}
      {...(closing ? { "data-page-side-leaving": panel } : { "data-page-side": panel })} {...motion.exitProps}
      className={cn("flex w-[min(380px,40vw)] shrink-0 flex-col border-l-[0.5px] border-pane-edge bg-app text-[13px] leading-[18px] text-ink",
        closing ? "animate-panel-out pointer-events-none" : "animate-panel-in", className)}>
      <header data-page-side-header className="flex h-12 shrink-0 items-center gap-2.5 pl-4 pr-3">
        <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-hover text-ink-secondary"><Icon size={15} strokeWidth={1.75} /></span>
        <h2 data-page-side-name className="min-w-0 truncate text-[16px] font-medium leading-[22px] text-ink">{name}</h2>
        {count !== undefined && count > 0 && <span data-page-side-count className="ui-chip shrink-0 bg-hover tabular-nums text-ink-secondary">{count}</span>}
        <button type="button" data-page-side-close aria-label={close} title={close} onClick={onClose} className={cn(CIRCLE_CLOSE_BUTTON, "ml-auto")}>
          <X {...CIRCLE_ICON} aria-hidden="true" />
        </button>
      </header>
      <div data-page-side-body className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overflow-x-hidden px-4 pb-4 pt-2">{children}</div>
      {footer && <footer data-page-side-footer className="flex shrink-0 flex-col gap-2.5 border-t border-hairline/40 px-4 py-3">{footer}</footer>}
    </aside>
  );
}

/** The sentence under the header that says what the mode is for. */
export function PanelIntro({ live, children }: { live?: boolean; children: ReactNode }) {
  return <p role={live ? "status" : undefined} className="text-[13px] leading-[18px] text-ink-secondary">{children}</p>;
}

/** A group of the body: its label (12, secondary ink) and its rows. */
export function PanelGroup({ label, children, ...data }: { label: string; children: ReactNode; [data: `data-${string}`]: string | undefined }) {
  return (
    <section aria-label={label} {...data} className="flex flex-col gap-2">
      <h3 className="px-0.5 text-[12px] font-medium leading-4 text-ink-secondary">{label}</h3>
      {children}
    </section>
  );
}

/** Nothing here yet: a thin icon, what will appear here and how. */
export function PanelEmpty({ icon: Icon, title, live, children }: { icon: LucideIcon; title: string; /** announce the sentence (it says what to do now) */ live?: boolean; children?: ReactNode }) {
  return (
    <div data-page-side-empty className="flex flex-1 flex-col items-center justify-center gap-1.5 px-4 py-10 text-center">
      <span aria-hidden="true" className="mb-1.5 flex size-10 items-center justify-center rounded-full bg-hover text-ink-secondary"><Icon size={18} strokeWidth={1.5} /></span>
      <p className="text-[14px] font-medium leading-5 text-ink">{title}</p>
      {children && <p role={live ? "status" : undefined} className="max-w-[32ch] text-[13px] leading-[18px] text-ink-secondary">{children}</p>}
    </div>
  );
}

/** The mode's own read is on its way: the shape of the cards that will land. */
export function PanelLoading({ rows = 2 }: { rows?: number }) {
  return <div data-page-side-loading><SkeletonRows label={t("pages.panel.loading")} rows={rows} variant="card" /></div>;
}

/** A message of the panel (a read that failed, a limit reached, a done):
 * one compact card, the words at the left and at most one action. */
export function PanelNotice({ tone, action, children }: { tone: "danger" | "warning" | "success"; action?: ReactNode; children: ReactNode }) {
  const ink = tone === "danger" ? "text-danger" : tone === "warning" ? "text-warning" : "text-success";
  return (
    <div role={tone === "success" ? "status" : "alert"} data-page-side-notice={tone} className={cn(PANEL_CARD, "flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5")}>
      <p className={cn("min-w-0 flex-1 basis-[180px] text-[13px] leading-[18px]", ink)}>{children}</p>
      {action}
    </div>
  );
}

/** Try the failed read again. */
export function PanelRetry({ onRetry }: { onRetry(): void }) {
  return <button type="button" data-page-side-retry className="ui-button ui-button-sm shrink-0" onClick={onRetry}>{t("pages.panel.retry")}</button>;
}

/** A passage of the page a note or a comment is about: its words as a quote,
 * the element's kind as a quiet chip, its place in the page in the tooltip. */
export function PanelQuote({ tag, text, path, plain }: { tag: string; text: string; path: string; /** no quote bar: the row already has a mark before it */ plain?: boolean }) {
  return (
    <p data-page-side-quote title={path} className={cn("flex min-w-0 flex-1 items-center gap-1.5 text-[12px] leading-4 text-ink-secondary", !plain && "border-l-2 border-hairline pl-2")}>
      <span className="min-w-0 flex-1 truncate">{text || `<${tag}>`}</span>
      {text && <span className="ui-code-chip shrink-0 text-ink-secondary">{tag}</span>}
    </p>
  );
}
