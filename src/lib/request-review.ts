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

/** Whether the end of the text is on screen: the text scrolled to its last
 * line, and that line inside the window, in a copy that is drawn. */
function endOnScreen(text: HTMLElement): boolean {
  if (text.clientHeight <= 0 || getComputedStyle(text).visibility === "hidden") return false;
  if (text.scrollTop + text.clientHeight < text.scrollHeight - 2) return false;
  const { bottom } = text.getBoundingClientRect();
  return bottom > 0 && bottom <= window.innerHeight + 2;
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
  text.addEventListener("scroll", check, { passive: true });
  check();
  return () => {
    crossing?.disconnect();
    resizing?.disconnect();
    text.removeEventListener("scroll", check);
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
        // a page further, a line of the last one kept; then the text's end into the window
        for (const text of texts.get(print) ?? []) {
          text.scrollTop += Math.max(40, text.clientHeight - 40);
          if (text.scrollTop + text.clientHeight >= text.scrollHeight - 2) text.scrollIntoView?.({ block: "nearest" });
          look(print, text);
        }
      },
    };
  }, [print, state]);
}
