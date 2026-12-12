// One mode of an open page at a time, and the place the page returns to
// when that mode ends (D-20261210-029). The toolbar shows the mode's name
// and Done. Escape leaves it, unless focus is in a text field the mode
// uses: that Escape only leaves the field.
import type { LocaleKey } from "@/locales";
import { PAGE_SCROLL_MAX, PAGE_SCROLL_MESSAGE } from "../../shared/published-pages";
import type { PageQuote } from "../../shared/page-threads";

export const PAGE_MODES = ["comments", "annotate", "versions", "source", "edit", "design", "fullscreen", "present"] as const;
export type PageMode = (typeof PAGE_MODES)[number];

/** The words of the pill. Short names. The menu rows keep their own labels. */
export const PAGE_MODE_LABEL = {
  comments: "pages.comments.title",
  annotate: "pages.mode.annotate",
  versions: "pages.mode.versions",
  source: "code.title",
  edit: "pages.edit",
  design: "pages.designSystem",
  fullscreen: "pages.fullscreen",
  present: "pages.present",
} as const satisfies Record<PageMode, LocaleKey>;

const PANELS = new Set<PageMode>(["comments", "annotate", "versions", "source", "edit", "design"]);

export type PagePanel = "comments" | "annotate" | "versions" | "source" | "edit" | "design";

/** The side panel a mode opens, or none (full screen and present fill the window). */
export function pageModePanel(mode: PageMode | null): PagePanel | null {
  return mode !== null && PANELS.has(mode) ? mode as PagePanel : null;
}

/** Present and full screen both fill the monitor. The pill says which one. */
export function pageModeFullscreen(mode: PageMode | null): boolean {
  return mode === "fullscreen" || mode === "present";
}

/** Asking for the mode that is already on leaves it. Any other replaces it. */
export function enterPageMode(current: PageMode | null, next: PageMode): PageMode | null {
  return current === next ? null : next;
}

/** Scroll and selection held from before a mode, restored when it ends. */
export interface PageReadingPlace {
  y: number;
  selection: PageQuote | null;
}

/**
 * Move from one mode to another. Leaving restores the place held from
 * before any mode. Entering another keeps that same place, so the page
 * returns to it when the last mode ends. Entering from none holds the
 * live place. Same mode in and out changes nothing.
 */
export function stepPageMode(
  current: PageMode | null,
  next: PageMode | null,
  held: PageReadingPlace | null,
  live: PageReadingPlace,
): { mode: PageMode | null; held: PageReadingPlace | null; restore: PageReadingPlace | null } {
  if (next === current) return { mode: current, held, restore: null };
  const leaving = current !== null;
  return {
    mode: next,
    restore: leaving ? held : null,
    held: next === null ? null : (leaving && held ? held : live),
  };
}

/** A text field of the open mode (the side panel), not the page's own fields. */
export function isPageModeField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (!target.closest("[data-page-side]")) return false;
  return target instanceof HTMLInputElement
    || target instanceof HTMLTextAreaElement
    || target instanceof HTMLSelectElement
    || target.isContentEditable;
}

/** What the app posts so the preview frame returns to a saved place. */
export function pageScrollCommand(y: number): { type: typeof PAGE_SCROLL_MESSAGE; v: 1; y: number } | null {
  if (!Number.isSafeInteger(y) || y < 0 || y > PAGE_SCROLL_MAX) return null;
  return { type: PAGE_SCROLL_MESSAGE, v: 1, y };
}
