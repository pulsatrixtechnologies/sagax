// The Plugins window's own look (#2104, JC 2026-11-06: identical to Grok
// Bot's Connect Apps): sizes measured on the reference captures (DPR 2). Tokens only, so
// the skins still recolour it. Browse Bots and the persona editor keep
// CATEGORY_MODAL.
import { cn } from "@/lib/cn";

export const PLUGINS = {
  /** the window: the reference's #1d1d1d sits on bg-inset */
  frame: "bg-inset",
  /** side gutter of every view */
  gutter: "px-4 sm:px-8",
  /** "Connect Apps", top left of the home view */
  title: "text-[18px] font-normal leading-7 tracking-[-0.005em] text-ink",
  /** "Manage plugins and skills": the big title of a view under the back row */
  bigTitle: "text-[18px] font-normal leading-7 tracking-[-0.005em] text-ink",
  /** "From Sagax", "Recommended for you": the reference's group title
   * (#4097, measured): 14px medium, 8px over, 6px under, in line with the rows' text */
  sectionTitle: "pb-1.5 pl-3 pt-2 text-[14px] font-medium leading-5 text-ink",
  /** a group's title ([M-20261211-003]): the catalog's white 15px title; on the manage page the reference's grey label */
  groupTitle: "pb-2 pt-1 text-[15px] font-normal leading-6 text-ink [[data-plugins-manage=installed]_&]:text-[14px] [[data-plugins-manage=installed]_&]:text-ink-secondary",
  /** a group's right-hand link: its text on the cards' right edge, the hover pill leaning out */
  groupLink: "-mr-2 rounded-full px-2 py-0.5 text-[14px] leading-5 text-ink-secondary transition-colors hover:bg-ink/[0.05] hover:text-ink motion-reduce:transition-none",
  /** "View all", "Manage on ...": a quiet 12px pill at the group title's right */
  sectionLink: "mr-1 rounded-full px-2 py-0.5 text-[12px] leading-4 text-ink-secondary transition-colors hover:bg-ink/[0.05] hover:text-ink motion-reduce:transition-none",
  /** the one type scale of Connect Apps and its pages (#4453, measured on the
   * reference app: 11, 12, 13, 14; the window and page titles are 18): rows'
   * names 13 medium, grey lines and states 12, section titles 14 medium,
   * body 13. No 12.5, 13.5 or 11.5 anywhere. */
  /** "Installed", "Accounts", "Tools": gray labels over a list or a card */
  label: "text-[12px] leading-5 text-ink-secondary",
  /** the reference's list of rows (#4097, measured on the reference app:
   * see docs/design/ux-reference-grokbot-cursor.md 2.8): TWO columns, one when
   * the list itself is under 560px wide (a container query on the list, not
   * the screen); borderless rows, 16px corners, 12px side padding, 8px
   * between the columns, 2px between the rows, a 5% wash on hover. Replaces
   * #2948's auto-filled cards (three columns at 1280). */
  grid: "@container grid grid-cols-2 gap-x-2 gap-y-0.5 *:min-w-0 *:rounded-2xl *:px-3 *:transition-colors *:hover:bg-ink/[0.05] *:@max-[560px]:col-span-full motion-reduce:*:transition-none",
  /** the name: 13px medium, one line */
  rowName: "block truncate text-[13px] font-medium leading-[18px] text-ink",
  /** the grey line under the name: 12px (the one scale: 11, 12, 13, 14), whole words, at most two lines (#4097: never cut mid-word) */
  rowSub: "mt-px line-clamp-2 break-normal text-[12px] leading-4 text-ink-secondary",
  /** a card with a subtle border on the window's own background */
  card: "rounded-[14px] border-[0.5px] border-ink/[0.08] bg-ink/[0.015]",
  cardRow: "flex min-h-[52px] items-center gap-3 px-4 py-3",
  /** the round search of the home view */
  search: "flex h-8 min-w-0 flex-1 items-center gap-2 rounded-full border-[0.5px] border-ink/10 px-3 focus-within:border-border-strong",
  searchInput: "min-w-0 flex-1 bg-transparent text-[13px] leading-5 text-ink placeholder:text-ink-secondary focus:outline-none",
  /** "Bot templates", "Publish", "Cancel": an outlined pill */
  outlinePill: "inline-flex h-8 shrink-0 items-center justify-center gap-2 rounded-full border border-border px-3.5 text-[13px] text-ink transition-colors hover:bg-hover disabled:opacity-40 motion-reduce:transition-none",
  /** "Add a custom connector", "Uninstall": a filled gray pill */
  fillPill: "inline-flex h-8 shrink-0 items-center justify-center gap-2 rounded-full bg-ink/[0.06] px-4 text-[13px] text-ink transition-colors hover:bg-ink/10 disabled:opacity-40 motion-reduce:transition-none",
  /** "Add plugin", "Save": the white pill */
  primaryPill: "inline-flex h-8 shrink-0 items-center justify-center gap-2 rounded-full bg-ink px-4 text-[13px] font-medium text-app transition-opacity hover:opacity-90 disabled:opacity-30 motion-reduce:transition-none",
  /** "Delete Skill" */
  dangerPill: "inline-flex h-[26px] shrink-0 items-center justify-center gap-2 rounded-full bg-danger/15 px-3 text-[13px] text-danger transition-colors hover:bg-danger/25 disabled:opacity-40 motion-reduce:transition-none",
  /** a filled field (skill page) */
  field: "w-full rounded-[12px] bg-card px-3.5 py-2.5 text-[13px] leading-5 text-ink placeholder:text-ink-tertiary focus:outline-none focus:ring-1 focus:ring-border-strong disabled:opacity-60",
  /** an outlined field (custom connector) */
  outlineField: "w-full rounded-[12px] border-[0.5px] border-ink/10 bg-transparent px-3.5 py-2.5 text-[13px] leading-5 text-ink placeholder:text-ink-tertiary focus:border-border-strong focus:outline-none disabled:opacity-60",
  /** "Bot templates": a hairline pill, a white round mark, the words, a gray arrow */
  textLink: "inline-flex h-8 shrink-0 items-center gap-2 rounded-full border-[0.5px] border-ink/10 pl-2 pr-3 text-[13px] text-ink transition-colors hover:bg-hover motion-reduce:transition-none",
  /** a quiet gray pill of Manage's title row (scope, refresh, + Add) */
  quietPill: "inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-full bg-ink/[0.06] px-3 text-[12px] text-ink-secondary transition-colors hover:bg-ink/10 hover:text-ink disabled:opacity-50 motion-reduce:transition-none",
  fieldLabel: "mb-1.5 block text-[13px] leading-5 text-ink",
} as const;

/** A category pill: gray, the chosen one white with dark text. */
export function pluginChipClass(active: boolean): string {
  return cn(
    "inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-3.5 text-[14px] leading-5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong motion-reduce:transition-none",
    active ? "bg-ink text-app" : "bg-ink/[0.06] text-ink hover:bg-ink/10",
  );
}

/** A row's Connect / Add / Update button: a gray pill of one width. */
export function pluginActionClass(variant: "fill" | "outline" = "fill"): string {
  return cn(
    "inline-flex h-8 min-w-[80px] shrink-0 items-center justify-center gap-1.5 rounded-full px-4 text-[14px] leading-5 text-ink transition-colors disabled:opacity-50 motion-reduce:transition-none",
    variant === "fill" ? "bg-ink/[0.06] hover:bg-ink/10" : "border border-border hover:bg-hover",
  );
}

/** [M-20261211-003] Connect apps draws a row as the reference does: no
 * border, 16px corners, 12px of side padding that the grid's negative margin
 * gives back (the tiles line up with the section titles), a 5% wash on hover
 * and while a control inside has the focus. The names stay CARD_* so every
 * view of the window takes the new row at once. */
export const CARD_FRAME = "rounded-2xl transition-colors hover:bg-ink/[0.05] focus-within:bg-ink/[0.04] motion-reduce:transition-none";
export const CARD_BOX = `flex min-w-0 items-center gap-3 px-3 py-3 ${CARD_FRAME}`;
/** the large rounded app tile of a row */
export const CARD_ICON = "size-10 rounded-[10px]";
/** Two columns of rows (one while the list is narrower than 560px); the
 * rows of a line share one height (a list item that only wraps a row is
 * `display: contents`, so the row is the grid item; the same for the
 * `contents` div that holds a category section's row and what sits under it). */
export const CARD_GRID = "@container -mx-3 grid grid-cols-2 gap-x-2 *:min-w-0 *:@max-[560px]:col-span-full [&>li:not([data-item-row])]:contents [&>li:not([data-item-row])>*]:min-w-0 [&>li:not([data-item-row])>*]:@max-[560px]:col-span-full [&>.contents>*]:min-w-0 [&>.contents>*]:@max-[560px]:col-span-full";
/** The bot page's Capabilities tab keeps its bordered cards (not part of this window). */
export const CAPABILITY_CARD_FRAME = "rounded-2xl border-[0.5px] border-ink/[0.1] bg-ink/[0.015] transition-colors hover:bg-ink/[0.04] motion-reduce:transition-none";
export const CAPABILITY_CARD_ICON = "size-12 rounded-xl";
export const CAPABILITY_CARD_GRID = "@container grid grid-cols-2 gap-3 *:min-w-0 *:@max-[760px]:col-span-full [&>li:not([data-item-row])]:contents [&>li:not([data-item-row])>*]:min-w-0 [&>li:not([data-item-row])>*]:@max-[760px]:col-span-full";
