// A card a screen confirms only once the whole request was in view
// [D-20261221-130]: a routine that will use its bot's saved logins and keys
// (shared/routine-request.ts `reviewFirst`). Closed, the card offers "View
// the request"; open, "Continue" until its last line was on screen; then
// Confirm, which sends the card's print back to the server.
//
// The card's text and its answers are drawn side by side by six hosts (the
// chat, the pinned card, the reminder, the task sheet, the inbox), so what
// was seen is kept here, by the card's print, while its text is drawn.
import { useCallback, useMemo, useSyncExternalStore } from "react";
import type { Message } from "@/state/store";
import { routineReviewPrint } from "../../shared/routine-request";

interface Review {
  open: boolean;
  /** the last line of the open text was on screen */
  seen: boolean;
}

const CLOSED: Review = { open: false, seen: false };
const reviews = new Map<string, Review>();
/** The open texts of each card, for "Continue". */
const texts = new Map<string, HTMLElement[]>();
const listeners = new Set<() => void>();

function set(print: string, next: Review): void {
  const was = reviews.get(print) ?? CLOSED;
  if (was.open === next.open && was.seen === next.seen) return;
  if (next.open || next.seen) reviews.set(print, next);
  else reviews.delete(print);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** What a card needs read before it is confirmed: its print, else undefined. */
export function reviewPrintOf(card: Message["card"]): string | undefined {
  return routineReviewPrint(card?.routineRequest);
}

/** What is drawn over the transcript without taking the pointer: the ground
 * behind the composer and its fade. A text of the transcript ends above it. */
function transcriptEnd(text: HTMLElement): number {
  if (text.closest("[data-composer-dock]")) return Infinity;
  const dock = text.closest("[data-approval-column]")?.querySelector("[data-composer-dock]");
  if (!dock) return Infinity;
  const fade = dock.querySelector('[data-chat-edge-fade="bottom"]')?.getBoundingClientRect();
  const box = fade?.height ? fade : dock.getBoundingClientRect();
  return box.height > 0 ? box.top : Infinity;
}

/** Tells whether the text is what the person sees at a height of the window:
 * under the composer, the card's buttons, the "Go to latest" pill or the edge
 * of a scroller, it is not. A page without hit testing sees the window only. */
function sight(text: HTMLElement): (y: number) => boolean {
  const { left, width } = text.getBoundingClientRect();
  const limit = Math.min(window.innerHeight, transcriptEnd(text));
  return (y) => y >= 0 && y < limit && (typeof document.elementFromPoint !== "function"
    || [0.1, 0.5, 0.9].every((at) => text.contains(document.elementFromPoint(left + width * at, y))));
}

/** The text's last line ends this far above its box's edge (its padding). */
const LAST_LINE = 10;

/** Whether the end of the text is on screen: the text scrolled to its last
 * line, and that line in sight, in a copy that is drawn. */
function endOnScreen(text: HTMLElement): boolean {
  if (text.clientHeight <= 0 || getComputedStyle(text).visibility === "hidden") return false;
  if (text.scrollTop + text.clientHeight < text.scrollHeight - 2) return false;
  return sight(text)(text.getBoundingClientRect().bottom - LAST_LINE);
}

/** Moves the text on by what is in sight, the last line kept, so nothing goes
 * by unseen: the text inside its own box, else the scrollers around it. */
function readOn(text: HTMLElement): void {
  if (text.clientHeight <= 0 || getComputedStyle(text).visibility === "hidden") return;
  const { top, bottom } = text.getBoundingClientRect();
  const seen = sight(text);
  let low = bottom - LAST_LINE;
  while (low > top && !seen(low)) low -= 4;
  let high = top + LAST_LINE;
  while (high < low && !seen(high)) high += 4;
  const page = Math.max(20, low - high - 20);
  const hidden = bottom - LAST_LINE - low;
  if (hidden > 0) {
    for (let around = text.parentElement; around; around = around.parentElement) {
      if (!/auto|scroll/.test(getComputedStyle(around).overflowY)) continue;
      const was = around.scrollTop;
      // a short card over the composer: its text barely in sight goes to the top of it first
      const above = top - around.getBoundingClientRect().top;
      const lift = low - high < 40 && above > 8 && text.closest("[data-approval-fallback]");
      around.scrollTop += lift ? above : Math.min(hidden + 8, page);
      if (around.scrollTop !== was) return;
    }
  }
  text.scrollTop += page;
}

function look(print: string, text: HTMLElement): void {
  const was = reviews.get(print) ?? CLOSED;
  if (was.open && !was.seen && endOnScreen(text)) set(print, { open: true, seen: true });
}

/** Watches the open text of a card: seen once its last line was on screen.
 * Forgotten when nothing draws it any more: a card that comes back is closed
 * again. `end` is the mark after the last word. */
export function watchReviewText(print: string, text: HTMLElement, end: HTMLElement): () => void {
  texts.set(print, [...(texts.get(print) ?? []), text]);
  const check = () => look(print, text);
  // tells about every scroller around the text too
  const crossing = typeof IntersectionObserver === "function" ? new IntersectionObserver(check) : null;
  const resizing = typeof ResizeObserver === "function" ? new ResizeObserver(check) : null;
  crossing?.observe(end);
  resizing?.observe(text);
  // the text's own scroll, and one around it that takes its end out from under the composer
  document.addEventListener("scroll", check, { capture: true, passive: true });
  window.addEventListener("resize", check);
  check();
  return () => {
    crossing?.disconnect();
    resizing?.disconnect();
    document.removeEventListener("scroll", check, { capture: true });
    window.removeEventListener("resize", check);
    const left = (texts.get(print) ?? []).filter((each) => each !== text);
    if (left.length) { texts.set(print, left); return; }
    texts.delete(print);
    set(print, CLOSED);
  };
}

export interface RequestReview extends Review {
  setOpen: (open: boolean) => void;
  /** The one button in Confirm's place: opens the text, then moves it on. */
  advance: () => void;
}

/** The review of one card, or undefined when it needs none. */
export function useRequestReview(print: string | undefined): RequestReview | undefined {
  const read = useCallback(() => (print ? reviews.get(print) ?? CLOSED : CLOSED), [print]);
  const state = useSyncExternalStore(subscribe, read, read);
  return useMemo(() => {
    if (!print) return undefined;
    const setOpen = (open: boolean) => set(print, { open, seen: (reviews.get(print) ?? CLOSED).seen });
    return {
      ...state,
      setOpen,
      advance: () => {
        if (!state.open) return setOpen(true);
        for (const text of texts.get(print) ?? []) {
          readOn(text);
          look(print, text);
        }
      },
    };
  }, [print, state]);
}
