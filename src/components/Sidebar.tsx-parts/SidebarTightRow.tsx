// The tight list (#7338, D-20261214-013): the sidebar's fourth density. One
// 28px line per bot: a 20px avatar, the full name, the role beside it after
// the middle dot. What the second line said moves: the live state (working,
// waiting on the person, a teammate, queued) to the end of the line, the last
// message to a bubble shown when the pointer or the keyboard rests on the
// row. Pinned bots are the first lines, under their own heading that folds.
// Everything here is the row's existing pieces (the avatar, the working dots,
// the status words, the app's one tooltip bubble and its entry motion) at the
// tight sizes; the three other densities do not read this file.
import { Loader2 } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { PINNED_SECTION_ID } from "@/lib/sidebar-layout";
import type { Bot } from "@/state/store";

import { SidebarSectionHeader } from "../SidebarSectionHeader";
import { TipBubble } from "../TipBubble";
import { WorkingDots } from "../WorkingIndicator";
import { sectionLabel } from "./helpers";

/** The avatar of a tight row, a bot's, a person's or a room's. */
export const TIGHT_AVATAR = 20;
/** A virtual row's height before it is measured. */
export const TIGHT_ROW_ESTIMATE = 28;
/** The row's box: 28px tall, 8px aside and between the avatar and the name, 8px corners. */
export const TIGHT_ROW = "h-7 gap-2 rounded-lg py-0 pl-2 pr-2";
/** The avatar's state dot: 8px in a 1.5px ring of the ground. */
export const TIGHT_DOT = "size-2 border-[1.5px]";
/** The row's "..." and New thread: 24px seats, 4px from the row's end and side
 * by side. Set from the row's wrapper, so the two buttons keep the classes
 * every density shares. */
export const TIGHT_ACTION = "[&>button[aria-haspopup=menu]]:size-6 [&>button[data-sidebar-bot-new-thread]]:size-6 [&>button[data-sidebar-bot-new-thread]]:right-7";
/** The Primary Bot's star on a 20px avatar: 9px, 2px out of the corner so the
 * face stays readable. The badge sets its own size inline, hence the "!". */
export const TIGHT_AVATAR_SLOT = "[&_[data-testid=primary-bot-badge]]:!size-[9px] [&_[data-testid=primary-bot-badge]]:!-right-0.5 [&_[data-testid=primary-bot-badge]]:!-bottom-0.5";

/** The room the row leaves for its actions while they show: the "..." alone
 * (36px), and New thread beside it where a row offers one (64px, as the
 * other densities). */
export function tightActionRoom(newThread: boolean): string {
  return newThread
    ? "group-hover:pr-[64px] group-focus-within:pr-[64px] max-drawer:pr-[64px] touch:pr-[64px]"
    : "group-hover:pr-9 group-focus-within:pr-9 max-drawer:pr-9 touch:pr-9";
}

/** The unread dot where the row's actions always show (a touch screen, the
 * drawer of a narrow window): it stays, just before them. The other
 * densities hide it there; a tight row has no second line left to say it. */
export function tightUnreadDotPlace(newThread: boolean): string {
  // In a narrow window the row's menu always shows: the tight row keeps its
  // unread dot there, left of the menu. On hover, keyboard focus and a touch
  // screen the dot gives way to the menu, as in the mockup and the other
  // densities (touch-actions.test.ts asks a hover-hidden mark to hide on touch).
  return newThread ? "max-drawer:right-[64px]" : "max-drawer:right-9";
}

/** What a tight row reports at the end of its line, most pressing first. */
export type TightRowState = "deleting" | "working" | "waiting" | "teammate" | "queued" | null;

/** The one state a tight row shows; null in every other density. */
export function tightRowState(tight: boolean, row: { deleting: boolean; working: boolean; waiting: boolean; teammate: boolean; queued: boolean }): TightRowState {
  if (!tight) return null;
  return row.deleting ? "deleting" : row.working ? "working" : row.waiting ? "waiting" : row.teammate ? "teammate" : row.queued ? "queued" : null;
}

/** Words at the end of the line take the role's place: the name keeps its room. */
export function tightTrailHasWords(state: TightRowState): boolean {
  return state !== null && state !== "working";
}

/** The end of a tight row's line. Working: the same three dots as the chat
 * header (words under reduced motion, styles.css). Waiting on the person:
 * the words. It gives way to the row's actions on hover and keyboard focus,
 * except "Waiting on <teammate>", which is itself a way to that teammate. */
export function TightRowTrail({ state, teammate, beforeDot }: {
  state: TightRowState;
  /** the "Waiting on <teammate>" line, the row's own (TeammateWaitStatus) */
  teammate?: ReactNode;
  /** an unread dot sits at the row's end: keep clear of it */
  beforeDot?: boolean;
}) {
  if (!state) return null;
  return (
    <span
      data-sidebar-row-trail={state}
      aria-hidden={state === "teammate" ? undefined : true}
      className={cn(
        "ml-auto flex h-4 min-w-0 shrink-0 items-center gap-1.5 whitespace-nowrap text-[12px] leading-4 text-sidebar-ink-secondary",
        state === "teammate" ? "max-w-[60%] shrink" : "group-hover:hidden group-focus-within:hidden",
        beforeDot && "mr-4",
      )}
    >
      {state === "deleting" && <><Loader2 size={12} className="shrink-0 animate-spin" />{t("sidebar.bot.deletingRow")}</>}
      {state === "working" && (
        <span className="flex h-4 items-center" data-sidebar-working="" title={t("sidebar.preview.working")}>
          <WorkingDots size={3.5} className="sidebar-working-dots" />
          <span className="sidebar-working-text">{t("sidebar.preview.working")}</span>
        </span>
      )}
      {state === "waiting" && t("sidebar.preview.waiting")}
      {state === "teammate" && teammate}
      {state === "queued" && t("task.queued")}
    </span>
  );
}

const BUBBLE_OPEN_MS = 350;
/** A bubble that opens just after another closed only fades, with no wait. */
const BUBBLE_WARM_MS = 400;
let lastBubbleClosedAt = 0;

/** The bubble's tallest: the name line, six lines of preview (16px each) and
 * its padding, plus the 4px gap to the row. A row closer than this to the
 * window's bottom gets its bubble above, so a long preview never runs past
 * the window or over the foot. */
export const TIGHT_BUBBLE_HEIGHT = 128;

/** Where the bubble sits: under the row, a third of the way in (beside the
 * pointer, clear of the avatar and the first letters), kept inside the
 * window; above the row when the row is near the window's bottom. */
export function tightBubblePlace(row: { left: number; top: number; bottom: number }, viewport: { width: number; height: number }): { left: number; top?: number; bottom?: number; side: "below" | "above" } {
  const left = Math.max(8, Math.min(row.left + 108, viewport.width - 238));
  if (row.bottom + TIGHT_BUBBLE_HEIGHT > viewport.height) return { left, bottom: viewport.height - row.top + 4, side: "above" };
  return { left, top: row.bottom + 4, side: "below" };
}

/** The rail's card: the name line, two lines of preview (16px each), its padding. */
const RAIL_CARD_HEIGHT = 60;

/** Where a rail row's card sits: beside the rail, its middle on the row's,
 * kept inside the window, so it never covers the next bot. */
export function railCardPlace(row: { top: number; bottom: number }, railRight: number, viewport: { height: number }): { left: number; top: number; side: "beside" } {
  const middle = (row.top + row.bottom - RAIL_CARD_HEIGHT) / 2;
  return { left: railRight + 6, top: Math.max(8, Math.min(middle, viewport.height - RAIL_CARD_HEIGHT - 8)), side: "beside" };
}

/** The bubble of a tight row: the name and the role, then the last message
 * (or what the bot is doing now). It opens when the pointer rests on the row
 * or the keyboard focus sits on it, and closes on a press, a scroll or leave.
 * Mounted inside the row's wrapper, whose events it listens to. `rail`: the
 * same bubble beside the rail of icons, its preview cut at two lines. */
export function TightRowBubble({ name, role, line, unread = false, rail = false }: { name: string; role: string; line: ReactNode; unread?: boolean; rail?: boolean }) {
  const id = useId();
  const seat = useRef<HTMLSpanElement>(null);
  const [place, setPlace] = useState<{ left: number; top?: number; bottom?: number; side: string; warm: boolean } | null>(null);
  useEffect(() => {
    const host = seat.current?.parentElement;
    if (!host) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let shown = false;
    const open = () => {
      timer = null;
      const rect = host.getBoundingClientRect();
      shown = true;
      const view = { width: window.innerWidth, height: window.innerHeight };
      const at = rail ? railCardPlace(rect, host.closest("[data-sidebar]")?.getBoundingClientRect().right ?? rect.right, view) : tightBubblePlace(rect, view);
      setPlace({ ...at, warm: Date.now() - lastBubbleClosedAt < BUBBLE_WARM_MS });
    };
    const ask = () => {
      if (shown || timer !== null) return;
      if (Date.now() - lastBubbleClosedAt < BUBBLE_WARM_MS) open();
      else timer = setTimeout(open, BUBBLE_OPEN_MS);
    };
    const close = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      if (!shown) return;
      shown = false;
      lastBubbleClosedAt = Date.now();
      setPlace(null);
    };
    const onEnter = (event: PointerEvent) => { if (event.pointerType !== "touch") ask(); };
    const onFocus = (event: FocusEvent) => { if (event.target instanceof HTMLElement && event.target.matches(":focus-visible:not([data-pointer-focus])")) ask(); };
    const onFocusOut = (event: FocusEvent) => { if (!host.contains(event.relatedTarget as Node | null)) close(); };
    host.addEventListener("pointerenter", onEnter);
    host.addEventListener("pointerleave", close);
    host.addEventListener("pointerdown", close);
    host.addEventListener("focusin", onFocus);
    host.addEventListener("focusout", onFocusOut);
    window.addEventListener("scroll", close, true);
    return () => {
      close();
      host.removeEventListener("pointerenter", onEnter);
      host.removeEventListener("pointerleave", close);
      host.removeEventListener("pointerdown", close);
      host.removeEventListener("focusin", onFocus);
      host.removeEventListener("focusout", onFocusOut);
      window.removeEventListener("scroll", close, true);
    };
  }, [rail]);
  return (
    <>
      <span ref={seat} hidden data-sidebar-row-bubble-seat="" />
      {place && createPortal(
        <span
          data-sidebar-row-bubble=""
          data-side={place.side}
          className={cn("pointer-events-none fixed z-50", place.warm ? "hover-card-warm" : "hover-card-in")}
          style={{ left: place.left, top: place.top, bottom: place.bottom }}
        >
          <TipBubble id={id} open wide variant={rail ? "panel" : "dark"} className={cn("static block max-h-[min(40vh,320px)] overflow-hidden px-2 pb-1.5 pt-[5px]", rail ? "menu-surface max-w-[260px]" : "max-w-[230px]")}>
            <b className={cn("block font-semibold", rail && "truncate")}>{role ? `${name} · ${role}` : name}</b>
            <span className="flex min-w-0 items-baseline gap-1.5">
              {unread && <span aria-hidden="true" className="size-[7px] shrink-0 self-center rounded-full bg-unread" />}
              <span dir="auto" className={cn("min-w-0 break-words", rail ? "line-clamp-2 text-[var(--color-popover-ink-secondary)]" : "line-clamp-6")}>{line}</span>
            </span>
          </TipBubble>
        </span>,
        document.body,
      )}
    </>
  );
}

/** The pinned bots as the list's first lines (the tight list has no tiles):
 * a "Pinned" heading that folds like a team's, then one row per bot. 8px to
 * what follows, the space between two teams (their 2px gap and 6px inset). */
export function SidebarPinnedRows({ bots, fold, renderBot }: {
  bots: Bot[];
  /** the sidebar's own fold state, the one its teams use */
  fold: { layoutInteractive: boolean; sectionCollapsed: (id: string) => boolean; toggleSection: (id: string) => void };
  renderBot: (bot: Bot) => ReactNode;
}) {
  if (bots.length === 0) return null;
  const name = sectionLabel(PINNED_SECTION_ID);
  const collapsed = fold.sectionCollapsed(PINNED_SECTION_ID);
  const onToggle = fold.layoutInteractive ? () => fold.toggleSection(PINNED_SECTION_ID) : undefined;
  return (
    <div data-sidebar-pinned-rows="" className="flex flex-col gap-0.5 pb-2">
      <SidebarSectionHeader tight name={name} count={bots.length} collapsed={collapsed} reorderable={false} dragging={false} onToggle={onToggle} />
      {!collapsed && (
        <div data-sidebar-nest role="group" aria-label={name} className="flex flex-col gap-0.5">
          {bots.map((bot) => <div key={bot.id}>{renderBot(bot)}</div>)}
        </div>
      )}
    </div>
  );
}
