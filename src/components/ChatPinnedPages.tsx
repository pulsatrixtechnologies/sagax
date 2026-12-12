// Pinned published pages, one click from the chat top bar. Chips shrink to an
// ellipsis, then the ones that do not fit fold into one "+N" menu, in pin
// order. Nothing draws over the title pill or the header controls. Distinct
// from Library pin.
import { AppWindow } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { armPageMorph } from "@/lib/morph-transition";
import { openPage, useOpenPage } from "@/lib/open-page";
import { useWebPanels } from "@/lib/web-panel-preferences";
import type { WebPanel } from "@/lib/web-panels";
import { PinnedPageActions, pinnedPageHandlers, type PinnedTarget } from "./PinnedPageActions";
import { SidebarPopoverMenu, type SidebarMenuItem } from "./SidebarPopoverMenu";

/** A page named in the bar: same height as a round control, room to read the name. */
const PAGE_CHIP =
  "flex h-9 max-w-[12rem] shrink-0 items-center gap-1.5 overflow-hidden rounded-full border border-circle-ring bg-circle px-2.5 text-[12.5px] font-medium text-circle-glyph transition-colors hover:bg-circle-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60";

/** Widest a chip grows before its name ends in an ellipsis. 12rem. */
export const PINNED_CHIP_MAX_PX = 192;
/** Narrowest a chip shrinks before the next page folds into "+N". */
export const PINNED_CHIP_MIN_PX = 72;
/** `gap-1` between chips. */
export const PINNED_CHIP_GAP_PX = 4;
/** Clearance so a chip never touches the title pill or the controls. */
export const PINNED_BAR_GAP_PX = 8;
/** Set on the chat bar. The centered title's max width reads it. */
export const PINNED_TRIGGER_RESERVE_VAR = "--pinned-trigger-reserve";

export type PinnedChipFit = {
  /** How many leading pages stay as chips. The rest fold into "+N", in order. */
  visible: number;
  /** Pixel width of each visible chip. */
  widths: number[];
};

/** Whether every pinned page's name fits in the free left side of the chat bar.
 * `pagesLeft` is where the names start inside the bar, `pagesWidth` what they need. */
export function pagesFitInBar(
  barWidth: number,
  reservedCenter: number,
  reservedRight: number,
  pagesLeft: number,
  pagesWidth: number,
): boolean {
  if (!(barWidth > 0) || !(pagesWidth > 0)) return false;
  const free = Math.max(0, barWidth - reservedCenter - reservedRight - pagesLeft);
  // 8 px keeps a name from touching the title pill.
  return pagesWidth <= free - PINNED_BAR_GAP_PX;
}

/** Pack a prefix of `natural` widths into `free` pixels. Chips shrink, down to
 * `min`, before any page leaves the row. The overflow chip reserves `overflow`
 * pixels and lists the suffix. */
export function fitPinnedChips(
  free: number,
  natural: readonly number[],
  overflow: number,
  min = PINNED_CHIP_MIN_PX,
  max = PINNED_CHIP_MAX_PX,
  gap = PINNED_CHIP_GAP_PX,
): PinnedChipFit {
  const preferred = natural.map((width) => Math.min(Math.max(width, 0), max));
  if (!(free > 0) || preferred.length === 0 || preferred.some((width) => !(width > 0))) {
    return { visible: 0, widths: [] };
  }
  const packed = (count: number, budget: number): number[] | null => {
    if (count <= 0) return budget >= 0 ? [] : null;
    const slice = preferred.slice(0, count);
    const gaps = gap * (count - 1);
    const floors = slice.map((width) => Math.min(width, min));
    if (floors.reduce((sum, width) => sum + width, 0) + gaps > budget + 0.5) return null;
    const widths = slice.slice();
    const over = widths.reduce((sum, width) => sum + width, 0) + gaps - budget;
    if (over <= 0) return widths.map((width) => Math.round(width));
    const slack = widths.map((width, index) => width - floors[index]!);
    const slackSum = slack.reduce((sum, width) => sum + width, 0);
    if (slackSum <= 0) return floors.map((width) => Math.round(width));
    const next = widths.map((width, index) => width - over * (slack[index]! / slackSum));
    const floored = next.map((width, index) => Math.max(floors[index]!, Math.floor(width)));
    let drift = floored.reduce((sum, width) => sum + width, 0) + gaps - budget;
    for (let index = floored.length - 1; index >= 0 && drift > 0; index -= 1) {
      const cut = Math.min(drift, floored[index]! - floors[index]!);
      floored[index] = floored[index]! - cut;
      drift -= cut;
    }
    return floored;
  };
  const all = packed(preferred.length, free);
  if (all) return { visible: preferred.length, widths: all };
  const reserve = Math.max(overflow, 0);
  for (let count = preferred.length - 1; count >= 0; count -= 1) {
    const budget = free - reserve - (count > 0 ? gap : 0);
    const widths = packed(count, budget);
    if (widths) return { visible: count, widths };
  }
  return { visible: 0, widths: [] };
}

type Slot = PinnedChipFit & { budget: number; lockWidth: boolean; overflowWidth: number };

const EMPTY_SLOT: Slot = { visible: 0, widths: [], budget: 0, lockWidth: true, overflowWidth: 44 };

function sameSlot(left: Slot, right: Slot): boolean {
  return left.visible === right.visible
    && left.budget === right.budget
    && left.lockWidth === right.lockWidth
    && left.overflowWidth === right.overflowWidth
    && left.widths.length === right.widths.length
    && left.widths.every((width, index) => width === right.widths[index]);
}

/** Ask a centered title to start far enough right that the overflow trigger
 * is not clipped. A title in the flow keeps its own width. */
function applyPinnedTriggerReserve(bar: HTMLElement, center: HTMLElement | null, start: HTMLElement, overflowWidth: number): void {
  if (!center || center.getAttribute("data-chat-header-align") === "start") {
    bar.style.removeProperty(PINNED_TRIGGER_RESERVE_VAR);
    return;
  }
  const barBox = bar.getBoundingClientRect();
  const reserve = Math.ceil(Math.max(0, start.getBoundingClientRect().left - barBox.left) + overflowWidth + PINNED_BAR_GAP_PX);
  const value = barBox.width > 0 ? `${reserve}px` : "";
  if (bar.style.getPropertyValue(PINNED_TRIGGER_RESERVE_VAR) !== value) {
    bar.style.setProperty(PINNED_TRIGGER_RESERVE_VAR, value);
  }
}

/** Room before the title pill and the controls. A title in the flow (align
 * start) gives the row its own flex width instead, so the two do not chase
 * each other. */
export function pinnedRowBudget(wrap: HTMLElement): { budget: number; lockWidth: boolean } {
  const bar = wrap.closest<HTMLElement>("[data-chat-header-bar]");
  if (!bar) return { budget: wrap.clientWidth, lockWidth: false };
  const center = bar.querySelector<HTMLElement>("[data-chat-header-center]");
  if (center?.getAttribute("data-chat-header-align") === "start") {
    const start = wrap.closest<HTMLElement>("[data-chat-header-start]") ?? wrap;
    return { budget: start.clientWidth, lockWidth: false };
  }
  const start = (wrap.closest<HTMLElement>("[data-chat-header-start]") ?? wrap).getBoundingClientRect();
  const barBox = bar.getBoundingClientRect();
  let right = barBox.right;
  const limit = (box: DOMRect | undefined) => {
    if (!box || !(box.width > 0)) return;
    right = Math.min(right, box.left > start.left + 1 ? box.left : start.left);
  };
  limit(center?.getBoundingClientRect());
  limit(bar.querySelector<HTMLElement>("[data-chathead-controls]")?.getBoundingClientRect());
  return { budget: Math.max(0, right - start.left - PINNED_BAR_GAP_PX), lockWidth: true };
}

function measuredWidths(measure: HTMLElement): { natural: number[]; overflowWidth: number } {
  const natural = [...measure.querySelectorAll<HTMLElement>("[data-pinned-measure]")].map((node) => node.getBoundingClientRect().width);
  const overflowWidth = measure.querySelector<HTMLElement>("[data-pinned-overflow-measure]")?.getBoundingClientRect().width ?? 0;
  return { natural, overflowWidth: overflowWidth > 0 ? overflowWidth : 44 };
}

/** The pinned pages in the chat header. `panels` overrides the stored list
 * (the gallery, and any count the bar can show). */
export function ChatPinnedPages({ panels: given }: { panels?: readonly WebPanel[] } = {}) {
  const stored = useWebPanels();
  const panels = given ?? stored;
  const open = useOpenPage();
  const wrapRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [target, setTarget] = useState<PinnedTarget | null>(null);
  const handlers = (panel: WebPanel) => pinnedPageHandlers(panel, wrapRef, setTarget);
  const [slot, setSlot] = useState<Slot>(EMPTY_SLOT);

  useLayoutEffect(() => {
    if (!panels.length) return;
    const wrap = wrapRef.current;
    const measure = measureRef.current;
    if (!wrap || !measure) return;
    const bar = wrap.closest<HTMLElement>("[data-chat-header-bar]");
    const center = bar?.querySelector<HTMLElement>("[data-chat-header-center]") ?? null;
    const start = wrap.closest<HTMLElement>("[data-chat-header-start]") ?? wrap;
    const decide = () => {
      const { natural, overflowWidth } = measuredWidths(measure);
      if (bar) applyPinnedTriggerReserve(bar, center, start, overflowWidth);
      const { budget, lockWidth } = pinnedRowBudget(wrap);
      const fit = fitPinnedChips(budget, natural, overflowWidth);
      const next: Slot = { ...fit, budget, lockWidth, overflowWidth };
      setSlot((current) => (sameSlot(current, next) ? current : next));
    };
    decide();
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(decide);
      if (bar) observer.observe(bar);
      if (center) observer.observe(center);
      const controls = bar?.querySelector("[data-chathead-controls]");
      if (controls) observer.observe(controls);
      observer.observe(measure);
      observer.observe(wrap);
    }
    return () => {
      observer?.disconnect();
      bar?.style.removeProperty(PINNED_TRIGGER_RESERVE_VAR);
    };
  }, [panels]);

  if (!panels.length) return null;

  const activeId = open?.pageId;
  const openPanel = (panel: WebPanel, source?: HTMLElement | null) => {
    if (source) armPageMorph("pinned-page", panel.page.pageId, source, source, true);
    void openPage({
      pageId: panel.page.pageId,
      botId: panel.page.botId,
      threadId: panel.page.threadId,
      title: panel.name,
    });
  };
  const shown = panels.slice(0, slot.visible);
  const hidden = panels.slice(slot.visible);
  const items: SidebarMenuItem[] = hidden.map((panel) => ({
    key: panel.id,
    ...handlers(panel),
    label: panel.name,
    icon: <AppWindow size={16} aria-hidden="true" />,
    active: panel.page.pageId === activeId,
    onSelect: () => openPanel(panel),
  }));
  const more = hidden.length;
  // The header yields this much for a centered title. If the measured slot is
  // still under the trigger, the row does not lock to that shorter width:
  // overflow-hidden would clip the control.
  const triggerWidth = more > 0 ? slot.overflowWidth : 0;
  const rowWidth = slot.lockWidth ? Math.max(slot.budget, triggerWidth) : 0;

  return (
    <div
      ref={wrapRef}
      data-chat-pinned-pages
      data-chat-pinned-layout="fit"
      data-pinned-visible={shown.length}
      className="relative flex min-w-0 items-center gap-1 overflow-hidden"
      style={rowWidth > 0 ? { width: rowWidth, maxWidth: rowWidth, minWidth: triggerWidth > 0 ? triggerWidth : undefined } : undefined}
    >
      {shown.map((panel, index) => (
        <button
          key={panel.id}
          type="button"
          {...handlers(panel)}
          aria-haspopup="menu"
          data-chat-pinned-page={panel.id}
          aria-label={panel.name}
          title={panel.name}
          aria-pressed={panel.page.pageId === activeId}
          onClick={(event) => openPanel(panel, event.currentTarget)}
          className={cn(PAGE_CHIP, panel.page.pageId === activeId && "text-accent")}
          style={{ width: slot.widths[index], maxWidth: slot.widths[index] }}
        >
          <AppWindow size={14} aria-hidden="true" className="shrink-0" />
          <span data-morph-title="" className="min-w-0 flex-1 truncate text-start">{panel.name}</span>
        </button>
      ))}
      {more > 0 && (
        <div data-pinned-overflow-slot="" className="shrink-0" style={{ width: slot.overflowWidth }}>
          <SidebarPopoverMenu
            items={items}
            ariaLabel={t("chat.pinnedPages.moreLabel", { count: more })}
            placement="below-start"
            renderTrigger={() => (
              <span
                data-chat-pinned-overflow={more}
                title={t("chat.pinnedPages.moreLabel", { count: more })}
                className={cn(PAGE_CHIP, "w-full justify-center px-2")}
              >
                {t("chat.pinnedPages.more", { count: more })}
              </span>
            )}
          />
        </div>
      )}
      {target && panels.some((panel) => panel.page.pageId === target.panel.page.pageId) && (
        <PinnedPageActions key={target.panel.page.pageId} target={target} close={() => setTarget(null)}
          open={() => openPanel(target.panel, target.chip)} />
      )}
      <MeasureRow refEl={measureRef} panels={panels} />
    </div>
  );
}

/** The names at their natural width, invisible and out of the bar's layout. */
function MeasureRow({
  refEl,
  panels,
}: {
  refEl: RefObject<HTMLDivElement | null>;
  panels: readonly WebPanel[];
}): ReactNode {
  return (
    <div
      ref={refEl}
      aria-hidden="true"
      data-chat-pinned-pages-measure
      className="pointer-events-none invisible absolute left-0 top-0 flex items-center gap-1 whitespace-nowrap"
    >
      {panels.map((panel) => (
        <span key={panel.id} data-pinned-measure={panel.name} className={PAGE_CHIP}>
          <AppWindow size={14} aria-hidden="true" />
          <span>{panel.name}</span>
        </span>
      ))}
      <span data-pinned-overflow-measure="" className={cn(PAGE_CHIP, "justify-center px-2")}>
        {t("chat.pinnedPages.more", { count: panels.length })}
      </span>
    </div>
  );
}
