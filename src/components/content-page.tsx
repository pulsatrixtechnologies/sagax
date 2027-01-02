// The full-window Tools pages of the content frame: Automations
// (RoutineCalendarPage.tsx), Memory, Team map, Remote sessions and
// Achievements draw from these pieces, so they stay sister pages. The header
// is the Team map standard (2026-11-06): icon, 17px title and a grey count,
// a grey subtitle, outlined buttons on the right, the page's own controls in
// a toolbar row under it (PageHeader). Then a
// body in a centred 4xl column with a 16px heading and a 12px line under
// it, sections with a 16px heading, rows that light on hover and a dashed
// empty state. Under 60rem of header the labels of the segment and Filters
// fold to their icons (a tooltip keeps the name).
//
// Inside My profile's frame (my-profile/ProfileFrame.tsx) the same blocks wear
// the approved mock-up's look, version 12 (D-20261202-016): the title row with
// a 24px title, its grey subtitle and ONE filled primary action
// (M-20261201-013), then one toolbar (the segment on a soft track, the search,
// the round "⋯" with the page's less frequent controls), the 15px grey section
// labels and the dashed empty state. The frame provides the look
// (PageLookProvider); a page outside it keeps today's look, pixel for pixel.
// The sizes are the mock-up's, the colours the skin's tokens.
import { createContext, useContext, useEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type ReactNode, type RefObject } from "react";
import { ArrowLeft, Check, ChevronRight, Menu, MoreHorizontal, Search, SlidersHorizontal, type LucideIcon } from "lucide-react";
import { CIRCLE_BUTTON, CIRCLE_ICON } from "@/lib/circle-button";
import { cn } from "@/lib/cn";
import { showFocusedTab, TAB_ROW, useTabRow } from "@/lib/tab-wheel-scroll";
import { t } from "@/lib/i18n";
import { focusFirstMenuItem, moveMenuFocus } from "@/lib/menu-keys";
import { shellTopbar } from "@/lib/shell-facts";
import { AnchoredMenu, useAnchoredDismiss } from "./AnchoredMenu";
import { useDesktopCapabilities } from "./DesktopCapabilities";
import { MENU_FIT_ROW, MENU_ROW, MENU_ROW_DANGER, MENU_SURFACE, MenuDivider, useMenuInWindow, type MenuPoint } from "./menu-look";
import { SEGMENT_ITEM, SEGMENT_OFF, SEGMENT_ON, SEGMENT_TRACK } from "./SegmentedChoice";
import { Switch } from "./SettingsPrimitives";

/** Which look the blocks wear: "tools", the Tools pages of today, or
 * "profile", inside My profile's frame (the mock-up, version 12). */
export type PageLook = "tools" | "profile";
const PageLookContext = createContext<PageLook>("tools");
/** ProfileFrame provides "profile"; nothing else sets it. */
export const PageLookProvider = PageLookContext.Provider;
/** True inside My profile's frame: the blocks draw the mock-up's look. */
export function useProfileLook(): boolean {
  return useContext(PageLookContext) === "profile";
}

/** A header control: a 36px square outlined icon button (Team map standard, 2026-11-06). A labelled control adds w-auto, px-3 and gap-1.5. */
export const PAGE_HEADER_BUTTON = "flex size-9 shrink-0 cursor-pointer list-none items-center justify-center rounded-lg border border-hairline/50 bg-panel text-ink-secondary transition-colors hover:bg-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 [&::-webkit-details-marker]:hidden";
/** The header's primary action ("+ Add", "+ New"): outlined, never filled, as tall and round as PAGE_HEADER_BUTTON. */
export const PAGE_ACTION_BUTTON = "flex h-9 shrink-0 cursor-pointer list-none items-center gap-1.5 rounded-lg border border-hairline/50 bg-panel px-3 text-[12px] font-medium text-ink transition-colors hover:bg-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:cursor-not-allowed disabled:opacity-40 [&::-webkit-details-marker]:hidden";
/** My profile's one primary action (M-20261201-013): the app's filled pill (ui-button-primary, the ink on the page's
 * ground) at the mock-up's size, 14/20 medium, 34px tall, 14px inside. It replaces PAGE_ACTION_BUTTON when the frame's
 * switch turns on. */
export const PAGE_PRIMARY_BUTTON = "ui-button ui-button-primary h-[34px] shrink-0 cursor-pointer list-none whitespace-nowrap px-3.5 text-[14px] font-medium leading-5 transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:cursor-not-allowed disabled:opacity-40 [&::-webkit-details-marker]:hidden";
/** The same filled pill, small (13px, 28px tall): an empty state's or a notice's action in My profile. */
export const PAGE_PRIMARY_SMALL_BUTTON = cn(PAGE_PRIMARY_BUTTON, "h-7 px-3 text-[13px] leading-[18px]");
/** The header's primary action for the look the page is drawn in: outlined on a Tools page, filled in My profile. */
export function usePageActionButton(): string {
  return useProfileLook() ? PAGE_PRIMARY_BUTTON : PAGE_ACTION_BUTTON;
}
/** A popover under a header control (Filters, ☰, New). */
export const PAGE_POPOVER = "absolute right-0 top-full z-40 mt-1.5 flex flex-col rounded-xl border-[0.5px] border-border popover-surface bg-elevated text-[13px] leading-[18px]";
/** The ☰ menu under a header control: the menu family's surface (#4183). */
export const PAGE_MENU = cn(MENU_SURFACE, "absolute right-0 top-full z-40 mt-1.5");
/** A menu under a control of My profile's title row or toolbar ("+ New", "⋯"): PAGE_MENU sized to its labels, never
 * wider than the frame's column, so at 390px it stays inside the page's 16px gutters (the mock-up's). */
export const PAGE_MENU_IN_PAGE = cn(PAGE_MENU, MENU_FIT_ROW, "max-w-[min(400px,calc(100vw-32px))]");
/** An entry of the ☰ menu: the menu family's row. */
export const PAGE_MENU_ITEM = MENU_ROW;
/** A field's label inside Filters. */
export const PAGE_FIELD_LABEL = "mb-1 block text-[12px] font-medium text-ink-secondary";
/** A select inside Filters. */
export const PAGE_SELECT = "w-full rounded-lg border border-border bg-ink/[0.03] px-2.5 py-1.5 text-[13px] leading-[18px] text-ink outline-none focus:border-border-strong";
/** A small count on the right of a ☰ entry. */
export const PAGE_MENU_COUNT = "ml-auto rounded-full bg-raised px-1.5 text-[11px] text-ink-secondary";
/** An indicator of the header's right group (a count with its icon). */
export const PAGE_INDICATOR = "flex h-9 items-center gap-1 px-1.5 text-[12px] tabular-nums";
/** Filters' "Clear filters". */
export const PAGE_FILTER_RESET = "self-start rounded-md text-[12px] text-accent hover:underline";
/** The body's scroller and its centred column. */
export const PAGE_SCROLL = "min-h-0 flex-1 overflow-y-auto";
/** The Routines page's body (2026-11-17, owner: the content fits the full width): no centred column, the header's own
 * 24 px side margins (16 px on a phone), whatever the window's width. */
export const PAGE_FULL = "w-full space-y-8 px-6 py-6 max-sm:px-4";
export const PAGE_COLUMN = "mx-auto w-full max-w-4xl space-y-4 p-4 sm:p-6";
/** A row of a list: lights on hover. */
export const PAGE_ROW = "flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-hover";
/** Nothing to list. */
export const PAGE_EMPTY = "rounded-xl border border-dashed border-hairline/50 p-6 text-center text-[13px] text-ink-secondary";

/** My profile's dashed empty state (the mock-up's): 18px corners, 22px inside, the words and the action on one line. */
const PROFILE_EMPTY = "flex flex-wrap items-center justify-center gap-4 rounded-[18px] border border-dashed border-hairline/60 p-[22px] text-center text-[14px] leading-5 text-ink-secondary";

/** Dashed empty card. `icon` and `action` are optional; callers can still use PAGE_EMPTY alone.
 * `title` is the first line, in the ink (My profile's empty states say what is missing, then what to do). */
export function PageEmpty({ icon: Icon, title, children, action }: { icon?: LucideIcon; title?: ReactNode; children: ReactNode; action?: ReactNode }) {
  const framed = useProfileLook();
  const heading = title ? <strong data-page-empty-title="" className="block font-medium text-ink">{title}</strong> : null;
  if (framed) {
    return (
      <div data-page-empty="" className={PROFILE_EMPTY}>
        <p className="m-0">{heading}{children}</p>
        {action}
      </div>
    );
  }
  return (
    <div data-page-empty="" className={PAGE_EMPTY}>
      {Icon ? <Icon size={18} className="mx-auto mb-2 text-ink-tertiary" aria-hidden="true" /> : null}
      {heading}
      {children}
      {action ? <div className="mt-3 flex justify-center">{action}</div> : null}
    </div>
  );
}

type DataAttributes = { [key: `data-${string}`]: string | undefined };

/** Closes the header's popovers on a press outside them. */
export function useDismissMenus(menus: ReadonlyArray<RefObject<HTMLDetailsElement | null>>): void {
  const latest = useRef(menus);
  latest.current = menus;
  useEffect(() => {
    const close = (event: PointerEvent) => {
      for (const ref of latest.current) {
        const menu = ref.current;
        if (menu?.open && !menu.contains(event.target as Node)) menu.removeAttribute("open");
      }
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, []);
}

/** The navy band above the header on a macOS inset window or in a browser
 * (Pulsatrix Light; every other skin ignores it). */
export function PageTopStrip() {
  const { capabilities } = useDesktopCapabilities();
  // My profile's frame draws its own, once, above its top bar
  const framed = useProfileLook();
  return !framed && (capabilities.windowChrome === "mac-inset" || capabilities.host.label === "Browser") ? <div className="content-topbar-strip" /> : null;
}

/**
 * The Tools pages' header (Team map standard, owner 2026-11-06): row one is
 * the icon, the title and a small grey count; row two a one-line grey
 * subtitle; on the right, centred, square outlined icon buttons then the
 * outlined primary action (PAGE_ACTION_BUTTON). The page's own controls
 * (segments, search, Filters, dates) sit in a toolbar row under it. `name`
 * sets the data attributes the page's tests and tours find it by
 * (`data-<name>-header`, `-primary`, `-actions`, `-section`).
 */
export function PageHeader({ name, icon: Icon, title, count, subtitle, section, onRoot, onBack, backLabel, primary, actions, below, topbar = false, inset = false, primaryStyle, actionsStyle, titleProps, heading, ...rest }: {
  name: string;
  icon: LucideIcon;
  title: string;
  /** The title row drawn by the page itself, when each of its parts hides and moves in the Customize mode (the Inbox, #11389). */
  heading?: ReactNode;
  /** The small grey count after the title ("9 bots"). */
  count?: ReactNode;
  /** The one grey line under the title. */
  subtitle?: ReactNode;
  /** "› <section>" after the title, when the page shows one of its sections. */
  section?: string | null;
  /** With a section shown, the title is a link back to the page's root. */
  onRoot?: () => void;
  /** A page opened from a menu that goes back where the person was: a back
   * arrow stands in the icon's place (`backLabel` names it). */
  onBack?: () => void;
  backLabel?: string;
  /** The toolbar row under the header: a view switch, the dates, a search, Filters. */
  primary?: ReactNode;
  /** The right group: indicators, icon buttons, the ☰ menu, then the action. */
  actions?: ReactNode;
  /** Errors and notices under the rows. */
  below?: ReactNode;
  /** In the content frame: the frame's top bar (and its drag region). */
  topbar?: boolean;
  /** A standalone window on macOS: clear the traffic lights. */
  inset?: boolean;
  /* Phone (390): every page has the reference's 16 px gutter (its full pages, measured, #4420), the title row under the
   * drawer button and the indicators and the menu on the button's row; from 640 px the standard header. */
  primaryStyle?: CSSProperties;
  actionsStyle?: CSSProperties;
  titleProps?: HTMLAttributes<HTMLDivElement> & DataAttributes;
} & Omit<HTMLAttributes<HTMLElement>, "title"> & DataAttributes) {
  const framed = useProfileLook();
  if (framed) {
    return <ProfileTitleRow name={name} title={title} subtitle={subtitle} primary={primary} actions={actions} below={below} titleProps={titleProps} {...rest} />;
  }
  const crumb = Boolean(section && onRoot);
  return (
    <header
      {...rest}
      ref={topbar ? shellTopbar : undefined}
      {...{ [`data-${name}-header`]: "" }}
      data-page-header=""
      className={cn(topbar && "content-topbar", "@container/page-header shrink-0 border-b border-hairline/40 bg-app py-4 pr-6", inset ? "pl-[86px]" : "relative pl-6 max-sm:px-4 max-sm:pb-3 max-sm:pt-12", rest.className)}
    >
      <div>
      <div className="flex items-start justify-between gap-3">
        <div {...titleProps} data-page-title="" className="min-w-0 flex-1">
          {heading ?? <><div className="flex min-w-0 items-center gap-2.5">
            {onBack
              ? <button type="button" data-page-back="" aria-label={backLabel} title={backLabel} onClick={onBack} className="-ml-1.5 flex size-7 shrink-0 items-center justify-center rounded-md text-ink-secondary hover:bg-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"><ArrowLeft size={18} aria-hidden="true" /></button>
              : <Icon size={18} className="shrink-0 text-ink-secondary" aria-hidden="true" />}
            {crumb
              ? <h1 className="min-w-0 text-[17px] font-semibold leading-6 tracking-[-0.008em] text-ink"><button type="button" data-page-crumb="" {...{ [`data-${name}-crumb`]: "" }} onClick={onRoot} className="rounded-md text-ink-secondary hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60">{title}</button></h1>
              : <h1 className="min-w-0 truncate text-[17px] font-semibold leading-6 tracking-[-0.008em] text-ink">{title}</h1>}
            {section && <span {...{ [`data-${name}-section`]: "" }} aria-current="page" className="flex min-w-0 items-center gap-1 text-[17px] font-semibold leading-6 text-ink"><ChevronRight size={14} className="text-ink-secondary" aria-hidden="true" /><span className="truncate">{section}</span></span>}
            {count != null && count !== false && <span data-page-count="" className={"ml-1 shrink-0 text-[11px] tabular-nums text-ink-secondary max-[24rem]:hidden"}>{count}</span>}
          </div>
          {subtitle && <p data-page-subtitle="" className="mt-1 text-[12px] text-ink-secondary">{subtitle}</p>}</>}
        </div>
        <div {...{ [`data-${name}-actions`]: "" }} data-page-actions="" className={"ml-auto flex shrink-0 items-center gap-2 max-sm:absolute max-sm:right-4 max-sm:top-2"} style={actionsStyle}>{actions}</div>
      </div>
      {primary && <div {...{ [`data-${name}-primary`]: "" }} data-page-toolbar="" className="mt-3 flex min-w-0 flex-wrap items-center gap-2" style={primaryStyle}>{primary}</div>}
      {below}
      </div>
    </header>
  );
}

/** My profile's toolbar (the mock-up's): 18px under the title row, 12px above the content, 8px between its controls.
 * The search and the "⋯" sit at its right end: the first of them takes the free room on its left. */
// Reserve the menu button and the gap together so it cannot wrap alone against the left edge.
const PROFILE_TOOLBAR = "mb-3 mt-[18px] flex min-w-0 flex-wrap items-center gap-2 [&>[data-page-search]:has(+[data-page-menu])]:mr-[44px] [&>[data-page-search]+[data-page-menu]]:-ml-[44px]";

/**
 * PageHeader inside My profile's frame (M-20261201-013, the mock-up version 12): no icon, no count and no band; the
 * title at 24px (22px under 560px of column) with its grey subtitle on the left and the view's ONE primary action on
 * the right (PAGE_PRIMARY_BUTTON, filled), then one toolbar row (a segment, the search, the "⋯"). The frame's top bar
 * already shows the person, so the title is said once, here (M-20261201-012). The data attributes stay the header's.
 */
function ProfileTitleRow({ name, title, subtitle, primary, actions, below, titleProps, className, ...rest }: {
  name: string;
  title: string;
  subtitle?: ReactNode;
  primary?: ReactNode;
  actions?: ReactNode;
  below?: ReactNode;
  titleProps?: HTMLAttributes<HTMLDivElement> & DataAttributes;
} & Omit<HTMLAttributes<HTMLElement>, "title"> & DataAttributes) {
  return (
    <header {...rest} {...{ [`data-${name}-header`]: "" }} data-page-header="" data-page-look="profile" className={cn("shrink-0 pt-6", className)}>
      <div className="flex items-start justify-between gap-4 @max-[320px]/profile:flex-col">
        <div {...titleProps} data-page-title="" className="min-w-0">
          <h1 className="text-[24px] font-medium leading-[1.45] tracking-[-0.01em] text-ink [overflow-wrap:anywhere] @max-[560px]/profile:text-[22px]">{title}</h1>
          {subtitle && <p data-page-subtitle="" className="mt-0.5 text-[14px] leading-5 text-ink-secondary">{subtitle}</p>}
        </div>
        {actions && <div {...{ [`data-${name}-actions`]: "" }} data-page-actions="" className="flex shrink-0 items-center gap-2 @max-[320px]/profile:relative @max-[320px]/profile:w-full @max-[320px]/profile:[&_details]:static @max-[320px]/profile:[&_details>[role=menu]]:max-w-full">{actions}</div>}
      </div>
      {primary && <div {...{ [`data-${name}-primary`]: "" }} data-page-toolbar="" className={PROFILE_TOOLBAR}>{primary}</div>}
      {below}
    </header>
  );
}

/** An on/off pill of the toolbar row ("Active only"). */
export function PageToggle({ pressed, onClick, children, ...rest }: { pressed: boolean; onClick: () => void; children: ReactNode } & DataAttributes) {
  return (
    <button {...rest} type="button" aria-pressed={pressed} onClick={onClick}
      className={cn("flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[12px] font-medium transition-colors", pressed ? "border-accent/40 bg-accent/10 text-accent" : "border-hairline/50 bg-panel text-ink-secondary hover:bg-raised hover:text-ink")}>
      {children}
    </button>
  );
}

/** A segmented switch of the header (List or Calendar; All, Unlocked or Locked).
 * `compact` is the reference's small segmented control for a row (#4327,
 * measured in the reference app: 24 px tall, a grey track at 6 % of the
 * ink, 2 px of padding, round, the chosen segment a shade lighter; its
 * look is written once, SEGMENT_* in SegmentedChoice.tsx). */
export function PageSegment<T extends string | number>({ label, value, options, onChange, compact = false, disabled = false, ...rest }: {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string; icon?: LucideIcon; title?: string; data?: DataAttributes;
    /** A small count after the label (the Run log's unread problems). */
    badge?: number; badgeLabel?: string; /** Pressing the count itself (its segment opens too). */ onBadge?: () => void;
    /** A quiet figure after the label (Computers 8). */ count?: number }>;
  onChange: (next: T) => void;
  compact?: boolean;
  disabled?: boolean;
} & DataAttributes) {
  const framed = useProfileLook() && !compact;
  const row = useRef<HTMLDivElement>(null);
  useTabRow(row, value, compact);
  if (framed) {
    // My profile (the mock-up's segment): a soft track (the segments' 6% of the ink) 3px around, 14/20 words 14px
    // inside, the chosen one on the page's ground with a hairline ring; the count in the words, the badge after them.
    return (
      <div {...rest} role="group" aria-label={label} data-page-segment="" className={cn("flex max-w-full shrink-0 items-center overflow-x-auto rounded-full", SEGMENT_TRACK, "gap-0 p-[3px]")}>
        {options.map((option) => {
          const on = value === option.value;
          return (
            <button key={String(option.value)} {...option.data} type="button" aria-pressed={on} title={option.title ?? option.label} disabled={disabled}
              onClick={() => onChange(option.value)}
              className={cn("flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-3.5 py-1.5 text-[14px] leading-5 transition-colors disabled:cursor-not-allowed disabled:opacity-50", on ? "bg-app text-ink ring-1 ring-ink/[0.08]" : "text-ink-secondary hover:text-ink")}>
              <span>{option.label}</span>
              {option.count != null && <span data-page-tab-count="" className="tabular-nums">{option.count}</span>}
              {option.badge ? <span data-page-tab-badge="" title={option.badgeLabel} onClick={option.onBadge} className="ml-0.5 rounded-full bg-danger/25 px-[7px] text-[11px] leading-4 tabular-nums text-danger">{option.badge}</span> : null}
            </button>
          );
        })}
      </div>
    );
  }
  return (
    <div {...rest} ref={row} role="group" onFocus={compact ? showFocusedTab : undefined}
      className={compact
        ? cn("flex h-6 items-center rounded-full *:shrink-0", TAB_ROW, SEGMENT_TRACK)
        : "flex shrink-0 items-center rounded-lg border border-hairline/50 bg-panel p-0.5"}
      data-native-scrollbar={compact ? "" : undefined}
      aria-label={label}>
      {options.map((option) => {
        const Icon = option.icon;
        const on = value === option.value;
        return (
          <button key={String(option.value)} {...option.data} type="button" aria-pressed={on} title={option.title ?? option.label} disabled={disabled}
            onClick={() => onChange(option.value)}
            className={compact
              ? cn(SEGMENT_ITEM, on ? SEGMENT_ON : SEGMENT_OFF)
              : cn("flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12px]", on ? "bg-raised text-ink" : "text-ink-secondary hover:text-ink")}>
            {Icon && <Icon size={compact ? 12 : 14} aria-hidden="true" />}
            <span className={cn(Icon && !compact && "@max-[60rem]/page-header:sr-only")}>{option.label}</span>
            {option.count != null && <span data-page-tab-count="" className="text-[11px] tabular-nums text-ink-secondary">{option.count}</span>}
            {option.badge ? <span data-page-tab-badge="" title={option.badgeLabel} onClick={option.onBadge} className="rounded-full bg-danger/10 px-1.5 text-[11px] leading-4 tabular-nums text-danger">{option.badge}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

/** A search field of the header row, as tall as its buttons. */
export function PageSearch({ value, onChange, placeholder, label, compact = false, autoFocus, ...rest }: {
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
  label: string;
  /** the reference's search beside a tab row (#4094, the Vault): 32 px
   * tall, 220 px wide so a French placeholder is read whole; on its own
   * full line under the tabs on a phone */
  compact?: boolean;
  /** Opened by a round search button: the field takes the focus. */
  autoFocus?: boolean;
} & DataAttributes) {
  const framed = useProfileLook();
  return (
    <label data-page-search="" className={framed
      // My profile: the round controls' fill and ring, 36px, 14px type, at most 260px at the toolbar's right end, the
      // whole row under 560px of column (the mock-up's)
      ? "ml-auto flex h-9 min-w-[130px] max-w-[260px] flex-1 items-center gap-1.5 rounded-full border-[0.5px] border-circle-ring bg-circle px-3.5 text-ink focus-within:ring-2 focus-within:ring-accent/60 @max-[560px]/profile:max-w-none"
      : cn("flex min-w-0 items-center gap-1.5 rounded-full border border-hairline/50 bg-panel px-2.5 text-ink focus-within:ring-2 focus-within:ring-accent/60", compact ? "h-8 shrink-0 grow-0 basis-[220px] max-sm:basis-full" : "h-9 max-w-[260px] flex-1")}>
      <Search size={14} aria-hidden="true" className="shrink-0 text-ink-secondary" />
      <input {...rest} type="search" autoFocus={autoFocus} value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} aria-label={label}
        className={cn("min-w-0 flex-1 bg-transparent text-ink outline-none", framed ? "text-[14px] placeholder:text-ink-secondary" : "text-[13px] placeholder:text-ink-tertiary")} />
    </label>
  );
}

/** Filters: one button with the count of what narrows the page, its fields in a popover. */
export function PageFilters({ name, menuRef, activeCount, labelled = false, children }: {
  name: string;
  /** Always show the word beside the icon (a button on a section row, outside the header). */
  labelled?: boolean;
  menuRef?: RefObject<HTMLDetailsElement | null>;
  activeCount: number;
  children: ReactNode;
}) {
  const label = activeCount > 0 ? t("routineCalendar.filtersActive", { count: activeCount }) : t("routineCalendar.filters");
  return (
    <details ref={menuRef} {...{ [`data-${name}-filters`]: "" }} className="relative">
      <summary role="button" aria-label={label} title={label}
        className={cn(PAGE_HEADER_BUTTON, "text-[12px] font-medium", labelled && "w-auto gap-1.5 px-3 @max-[40rem]/routines:w-9 @max-[40rem]/routines:gap-0 @max-[40rem]/routines:px-0", "@min-[60rem]/page-header:h-9 @min-[60rem]/page-header:w-auto @min-[60rem]/page-header:gap-1.5 @min-[60rem]/page-header:px-3", activeCount > 0 && "h-9 w-auto gap-1.5 border-accent/40 px-3 text-accent")}>
        <SlidersHorizontal size={15} aria-hidden="true" />
        <span className={labelled ? "@max-[40rem]/routines:sr-only" : "@max-[60rem]/page-header:sr-only"}>{t("routineCalendar.filters")}</span>
        {activeCount > 0 && <span {...{ [`data-${name}-filter-count`]: "" }} className="min-w-[18px] rounded-full bg-accent px-1.5 text-center text-[11px] font-semibold leading-[18px] text-accent-ink">{activeCount}</span>}
      </summary>
      <div role="group" aria-label={t("routineCalendar.filters")} className={cn(PAGE_POPOVER, "w-[280px] gap-3 p-3")}>
        {children}
      </div>
    </details>
  );
}

/** The ☰ menu: the page's sections and its less frequent actions. */
export function PageMenu({ name, menuRef, label, title, badge, children }: {
  name: string;
  menuRef?: RefObject<HTMLDetailsElement | null>;
  label: string;
  title?: string;
  /** A small count on the button (paused routines). */
  badge?: number;
  children: ReactNode;
}) {
  // My profile: the round "⋯" (CIRCLE_BUTTON) at the toolbar's right end, its menu never wider than the column, so
  // it stays inside the page at 390px (the mock-up's)
  const framed = useProfileLook();
  return (
    <details ref={menuRef} {...{ [`data-${name}-menu`]: "" }} data-page-menu="" className={cn("group relative", framed && "ml-auto")}>
      <summary aria-label={label} title={title ?? label} className={framed
        ? cn(CIRCLE_BUTTON, "relative cursor-pointer list-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 group-open:bg-circle-hover [&::-webkit-details-marker]:hidden")
        : cn(PAGE_HEADER_BUTTON, "relative w-9 justify-center")}>
        {framed ? <MoreHorizontal {...CIRCLE_ICON} aria-hidden="true" /> : <Menu size={16} />}
        {badge ? <span aria-hidden="true" className="absolute -right-1 -top-1 min-w-[16px] rounded-full border border-app bg-raised px-1 text-center text-[11px] leading-[14px] text-ink-secondary">{badge}</span> : null}
      </summary>
      <div role="menu" className={framed ? cn(PAGE_MENU_IN_PAGE, "max-w-[min(400px,100cqw,calc(var(--dialog-width)-32px))]") : cn(PAGE_MENU, MENU_FIT_ROW)}>
        {children}
      </div>
    </details>
  );
}

/** A field of the "⋯" menu (a filter, Group by): its grey label over its select (PAGE_SELECT), on the rows' inset. */
export function PageMenuField({ label, children, ...rest }: { label: string; children: ReactNode } & DataAttributes) {
  return (
    <label {...rest} className="block px-2 py-1.5">
      <span className={PAGE_FIELD_LABEL}>{label}</span>
      {children}
    </label>
  );
}

/** An on/off row of the "⋯" menu ("Keep this computer awake"): its icon, its name, the Switch at the right end. */
export function PageMenuSwitch({ icon: Icon, checked, onChange, disabled, children, ...rest }: {
  icon: LucideIcon;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  children: string;
} & DataAttributes) {
  return (
    <div {...rest} className={cn(PAGE_MENU_ITEM, "h-auto min-h-8 py-1.5")}>
      <Icon size={16} aria-hidden="true" className="shrink-0" />
      <span className="min-w-0 flex-1">{children}</span>
      <Switch checked={checked} disabled={disabled} aria-label={children} onClick={() => onChange(!checked)} />
    </div>
  );
}

/** An entry of the ☰ menu: its icon, its name, then its count or a check when it is the section shown. */
export function PageMenuItem({ icon: Icon, children, current, trailing, danger, onClick, ...rest }: {
  icon: LucideIcon;
  children: ReactNode;
  /** The section on screen: aria-current and a check (unless `trailing` shows a count). */
  current?: boolean;
  trailing?: ReactNode;
  /** An entry that deletes or ends something: the danger ink. */
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
} & Omit<HTMLAttributes<HTMLButtonElement>, "onClick"> & DataAttributes) {
  return (
    <button {...rest} type="button" role="menuitem" aria-current={current ? "page" : undefined} onClick={onClick} className={danger ? MENU_ROW_DANGER : PAGE_MENU_ITEM}>
      <Icon size={16} />{children}
      {trailing ?? (current && <Check size={14} className="ml-auto text-ink-secondary" aria-hidden="true" />)}
    </button>
  );
}

export function PageMenuSeparator() {
  return <MenuDivider />;
}

/** The body under the header: the frame's card, a scroller and the full-width body (the header's own side margins). */
export function PageBody({ children, ...rest }: { children: ReactNode } & DataAttributes) {
  // My profile: the frame scrolls and holds the column; the body is the column's content, 12px between its blocks
  const framed = useProfileLook();
  if (framed) return <div {...rest} data-page-body="" className="flex min-w-0 flex-col gap-3">{children}</div>;
  return (
    <div className="content-card-body flex min-h-0 flex-1 flex-col">
      <div className={PAGE_SCROLL} {...rest}><div className={PAGE_FULL}>{children}</div></div>
    </div>
  );
}

/** The body's heading: 16px, a 12px line under it, and room on the right. */
export function PageHeading({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
      <div className="min-w-0"><h2 className="text-[16px] font-semibold text-ink">{title}</h2>{subtitle && <p className="mt-1 text-[12px] text-ink-secondary">{subtitle}</p>}</div>
      {children}
    </div>
  );
}

/** A section of the body: a 16px heading (and its count), then its rows. */
export function PageSection({ title, count, children, ...rest }: { title: string; count?: ReactNode; children: ReactNode } & DataAttributes) {
  const framed = useProfileLook();
  if (framed) {
    // My profile (the mock-up's section label): 15px grey, 4px in, 24px above (with the body's gap), 8px above its rows
    return (
      <section {...rest} className="mt-3 flex min-w-0 flex-col gap-2" aria-label={title}>
        <h2 className="mx-1 flex items-baseline justify-between gap-3 text-[15px] font-normal leading-5 text-ink-secondary">{title}{count != null && <span className="text-[13px] tabular-nums text-ink-tertiary">{count}</span>}</h2>
        {children}
      </section>
    );
  }
  return (
    <section {...rest} className="space-y-2" aria-label={title}>
      <h2 className="flex items-baseline gap-2 text-[16px] font-semibold text-ink">{title}{count != null && <span className="text-[12px] font-normal tabular-nums text-ink-secondary">{count}</span>}</h2>
      {children}
    </section>
  );
}

/** A row's "⋯" on a Tools page: a 28px square glyph that lights on hover. */
export const ROW_MENU_BUTTON = "flex size-7 shrink-0 items-center justify-center rounded-md text-ink-tertiary hover:bg-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:opacity-40";

/** What a row's "⋯" holds: the row's name (its label) and its items, which get a close function. */
export type RowMenuSpec = { name: string; items: (close: () => void) => ReactNode };

/**
 * The "⋯" of a row and its menu (moved here from remote-session/ComputerTableRow.tsx for every page's rows). On a Tools
 * page it is today's small square glyph and the menu opens under it in the row. In My profile it is the round control
 * (CIRCLE_BUTTON) and the menu is anchored (AnchoredMenu): drawn over the page, never clipped, kept 8px inside the
 * window, so it stays on screen at 390px. `kind` names the data attribute the tests find it by (`data-<kind>-more`).
 */
export function RowMenu({ kind, menu, fit = false, manageFocus = false }: { kind: string; menu: RowMenuSpec; fit?: boolean; manageFocus?: boolean }) {
  const framed = useProfileLook();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const anchored = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [point, setPoint] = useState<MenuPoint>();
  useMenuInWindow(anchored, !framed && open && point);
  useEffect(() => {
    if (open && manageFocus) focusFirstMenuItem(anchored.current);
  }, [open, manageFocus]);
  const close = () => {
    if (manageFocus || (fit && anchored.current?.contains(document.activeElement))) trigger.current?.focus({ preventScroll: true });
    setOpen(false);
  };
  useAnchoredDismiss(open, root, anchored, close);
  const place = () => {
    const box = root.current?.querySelector("button")?.getBoundingClientRect();
    if (box) setPoint({ left: box.right, top: box.bottom + 4, right: true });
  };
  // A fixed menu follows its button when the page scrolls under it.
  useEffect(() => {
    if (!fit || !open) return;
    const follow = (event: Event) => { if (!(event.target instanceof Node && anchored.current?.contains(event.target))) place(); };
    window.addEventListener("scroll", follow, true);
    window.addEventListener("resize", follow);
    return () => {
      window.removeEventListener("scroll", follow, true);
      window.removeEventListener("resize", follow);
    };
  }, [fit, open]);
  return (
    <div ref={root} className="relative" onKeyDown={(event) => {
      if (!manageFocus || !anchored.current) return;
      if (event.key === "Tab") close();
      else if (moveMenuFocus(anchored.current, event.key, document.activeElement)) {
        event.preventDefault();
        event.stopPropagation();
      }
    }}>
      <button ref={trigger} type="button" {...{ [`data-${kind}-more`]: "" }} aria-haspopup="menu" aria-expanded={open} aria-label={t("myDevices.more", { name: menu.name })}
        onClick={() => {
          if (fit && !open) place();
          setOpen(value => !value);
        }}
        className={framed ? cn(CIRCLE_BUTTON, "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60", open && "bg-circle-hover") : ROW_MENU_BUTTON}>
        <MoreHorizontal {...(framed ? CIRCLE_ICON : { size: 16 })} aria-hidden="true" />
      </button>
      {open && (framed
        ? <AnchoredMenu anchor={root} menuRef={anchored} role="menu" aria-label={menu.name} className={cn(MENU_SURFACE, MENU_FIT_ROW)}>{menu.items(close)}</AnchoredMenu>
        : <div ref={anchored} role="menu" aria-label={menu.name} className={cn(fit ? [MENU_SURFACE, "fixed z-40 max-h-[calc(100dvh-16px)] overflow-y-auto"] : PAGE_MENU, MENU_FIT_ROW)}>{menu.items(close)}</div>)}
    </div>
  );
}
