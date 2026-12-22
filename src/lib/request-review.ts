// A card a screen confirms only once the whole request was in view
// [D-20261221-130]: a routine that will use its bot's saved logins and keys
// (shared/routine-request.ts `reviewFirst`). Closed, the card offers "View
// the request"; open, "Continue" until every line of it was on screen; then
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
  /** every line of the open text was on screen, the last one now */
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

/** The row of the card's answers. Over the composer it is held at the card's
 * foot, on a ground of its own that covers what scrolls behind it; that
 * ground takes no pointer below the row, so the row's top is the edge. */
function answersOf(text: HTMLElement): HTMLElement | null {
  return text.closest("[data-inline-approval]")?.querySelector<HTMLElement>("[data-approval-buttons]") ?? null;
}

/** Window pixels in one pixel of a box's own scroll. The browser's "Text
 * size" scales the whole page (styles.css `zoom`): places are then read in
 * scaled pixels, and a scroll is set in the box's own. */
function scaleOf(box: HTMLElement): number {
  const scale = box.getBoundingClientRect().height / box.offsetHeight;
  return Number.isFinite(scale) && scale > 0 ? scale : 1;
}

/** Tells whether the text is what the person sees at a height of the window:
 * under the composer, the card's answers, the "Go to latest" pill or the edge
 * of a scroller, it is not. A page without hit testing sees the window only. */
function sight(text: HTMLElement): (y: number) => boolean {
  const { left, width } = text.getBoundingClientRect();
  const answers = answersOf(text)?.getBoundingClientRect();
  const limit = Math.min(window.innerHeight, transcriptEnd(text), answers?.height ? answers.top : Infinity);
  return (y) => y >= 0 && y < limit && (typeof document.elementFromPoint !== "function"
    || [0.1, 0.5, 0.9].every((at) => text.contains(document.elementFromPoint(left + width * at, y))));
}

/** The text's last line ends this far above its box's edge (its padding). */
const LAST_LINE = 10;
/** Well inside the last line, near its top. */
const LAST_LINE_TOP = 24;

/** Whether the end of the text is on screen: the text scrolled to its last
 * line, and that line in sight from top to bottom, in a copy that is drawn. */
function endOnScreen(text: HTMLElement): boolean {
  if (text.clientHeight <= 0 || getComputedStyle(text).visibility === "hidden") return false;
  if (text.scrollTop + text.clientHeight < text.scrollHeight - 2) return false;
  const { bottom } = text.getBoundingClientRect();
  const seen = sight(text);
  const scale = scaleOf(text);
  return seen(bottom - LAST_LINE * scale) && seen(bottom - LAST_LINE_TOP * scale);
}

/** The card that floats over the composer, as its reader sees it: the box
 * that scrolls it, and the part of that box above the answers. Undefined for
 * a text read in the thread, which scrolls in its own box. */
function floating(text: HTMLElement): { box: HTMLElement; top: number; bottom: number } | undefined {
  if (!text.closest("[data-approval-fallback]")) return undefined;
  for (let box = text.parentElement; box; box = box.parentElement) {
    if (!/auto|scroll/.test(getComputedStyle(box).overflowY)) continue;
    const edge = box.getBoundingClientRect();
    if (edge.height <= 0) return undefined;
    const answers = answersOf(text)?.getBoundingClientRect();
    return { box, top: Math.max(0, edge.top), bottom: Math.min(window.innerHeight, edge.bottom, answers?.height ? answers.top : Infinity) };
  }
  return undefined;
}

/** Each written line of the text, from the first to the last, where it stands. */
function linesOf(text: HTMLElement): Array<{ top: number; bottom: number }> {
  const range = document.createRange();
  range.selectNodeContents(text);
  const scale = scaleOf(text);
  const lines: Array<{ top: number; bottom: number }> = [];
  for (const { top, bottom, width, height } of [...range.getClientRects()].sort((a, b) => a.top - b.top)) {
    // a block's own box comes with its words': a line is never this tall
    if (width <= 0 || height <= 2 || height > 32 * scale) continue;
    const last = lines.at(-1);
    if (last && top < (last.top + last.bottom) / 2) last.bottom = Math.max(last.bottom, bottom);
    else lines.push({ top, bottom });
  }
  return lines;
}

/** The lines of a text that were on screen, by their place in it. A text laid
 * out again (another width, another text size) is read again. */
const readLines = new WeakMap<HTMLElement, { layout: string; read: Set<number> }>();

/** Notes the lines that stand whole in sight now, and answers the first one
 * that never did, or -1: a page that lays out no line has none to miss. */
function firstUnread(text: HTMLElement, lines: Array<{ top: number; bottom: number }>): number {
  const layout = `${text.offsetWidth} ${lines.length}`;
  let known = readLines.get(text);
  if (known?.layout !== layout) readLines.set(text, known = { layout, read: new Set() });
  const { read } = known;
  const seen = sight(text);
  lines.forEach(({ top, bottom }, at) => { if (!read.has(at) && seen(top + 1) && seen(bottom - 1)) read.add(at); });
  return lines.findIndex((_, at) => !read.has(at));
}

/** Over the composer: the first line that was never whole above the answers
 * goes to the top of the card, under the last one read where there is room
 * for it. Every press moves by all that was in sight and by nothing more,
 * and back to a line that went by unseen. */
function readOnFloating(text: HTMLElement, view: { box: HTMLElement; top: number; bottom: number }): void {
  const lines = linesOf(text);
  const scale = scaleOf(view.box);
  // a page that lays out no line moves by less than what is in sight
  if (!lines.length) { view.box.scrollTop += Math.max(20, (view.bottom - view.top) / scale - 40); return; }
  const next = firstUnread(text, lines);
  if (next < 0) { view.box.scrollTop = view.box.scrollHeight; return; }
  const line = lines[next]!;
  const kept = next > 0 && view.bottom - view.top > 10 * (line.bottom - line.top) ? lines[next - 1]! : line;
  const move = Math.floor((kept.top - view.top) / scale);
  // a line taller than what is in sight is read in parts
  view.box.scrollTop += move !== 0 ? move : Math.max(4, (view.bottom - view.top) / scale - 4);
}

/** Over the composer, a card too low to show the start of its request under
 * its own heading begins at the request. */
function beginFloating(text: HTMLElement): void {
  const view = floating(text);
  if (!view) return;
  const top = text.getBoundingClientRect().top;
  if (view.bottom - top < (view.bottom - view.top) / 2) view.box.scrollTop += Math.max(0, (top - view.top) / scaleOf(view.box));
}

/** In the thread: back to a line that went by unseen, in the text's own box,
 * then out from under what covers the top of that box. */
function readBack(text: HTMLElement, at: number): void {
  const scale = scaleOf(text);
  const stands = () => linesOf(text)[at];
  text.scrollTop += (stands()!.top - text.getBoundingClientRect().top) / scale - LAST_LINE;
  for (let around = text.parentElement; around; around = around.parentElement) {
    if (!/auto|scroll/.test(getComputedStyle(around).overflowY)) continue;
    for (let line = stands(); line && !sight(text)(line.top + 1); line = stands()) {
      const was = around.scrollTop;
      around.scrollTop -= 8;
      if (around.scrollTop === was) break;
    }
  }
}

/** Moves the text on by what is in sight, the last line kept, so nothing goes
 * by unseen: the text inside its own box, else the scrollers around it. */
function readOn(text: HTMLElement): void {
  if (text.clientHeight <= 0 || getComputedStyle(text).visibility === "hidden") return;
  const view = floating(text);
  if (view) return readOnFloating(text, view);
  const { top, bottom } = text.getBoundingClientRect();
  const seen = sight(text);
  let low = bottom - LAST_LINE;
  while (low > top && !seen(low)) low -= 4;
  const lines = linesOf(text);
  const missed = firstUnread(text, lines);
  if (missed >= 0 && lines[missed]!.bottom < low) return readBack(text, missed);
  let high = top + LAST_LINE;
  while (high < low && !seen(high)) high += 4;
  const scale = scaleOf(text);
  const page = Math.max(20, (low - high) / scale - 20);
  const hidden = (bottom - LAST_LINE - low) / scale;
  if (hidden > 0) {
    for (let around = text.parentElement; around; around = around.parentElement) {
      if (!/auto|scroll/.test(getComputedStyle(around).overflowY)) continue;
      const was = around.scrollTop;
      around.scrollTop += Math.min(hidden + 8, page);
      if (around.scrollTop !== was) return;
    }
  }
  text.scrollTop += page;
}

function look(print: string, text: HTMLElement): void {
  const was = reviews.get(print) ?? CLOSED;
  if (!was.open || was.seen || text.clientHeight <= 0 || getComputedStyle(text).visibility === "hidden") return;
  if (firstUnread(text, linesOf(text)) >= 0 || !endOnScreen(text)) return;
  set(print, { open: true, seen: true });
  // Confirm may come with more answers, on a taller row: the last line stays above it
  requestAnimationFrame(() => {
    const view = text.isConnected ? floating(text) : undefined;
    if (view && !endOnScreen(text)) view.box.scrollTop = view.box.scrollHeight;
  });
}

/** Watches the open text of a card: seen once every line of it was on screen.
 * Forgotten when nothing draws it any more: a card that comes back is closed
 * again. `end` is the mark after the last word. */
export function watchReviewText(print: string, text: HTMLElement, end: HTMLElement): () => void {
  texts.set(print, [...(texts.get(print) ?? []), text]);
  const check = () => look(print, text);
  // over the composer, the page keys move by what is above the answers, as Continue does
  const turnPage = (event: KeyboardEvent) => {
    if (event.target !== text || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || (event.key !== "PageDown" && event.key !== " ")) return;
    const view = floating(text);
    if (!view) return;
    event.preventDefault();
    readOnFloating(text, view);
  };
  text.addEventListener("keydown", turnPage);
  // tells about every scroller around the text too
  const crossing = typeof IntersectionObserver === "function" ? new IntersectionObserver(check) : null;
  const resizing = typeof ResizeObserver === "function" ? new ResizeObserver(check) : null;
  crossing?.observe(end);
  resizing?.observe(text);
  // the text's own scroll, and one around it that takes its end out from under the composer
  document.addEventListener("scroll", check, { capture: true, passive: true });
  window.addEventListener("resize", check);
  beginFloating(text);
  check();
  return () => {
    text.removeEventListener("keydown", turnPage);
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
