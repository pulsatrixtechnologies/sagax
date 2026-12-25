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

/** Whether a place that draws or says little of a card (the mascot's tray, a call) opens the chat instead of allowing it:
 * the card is read whole first, or its yes covers all of its text (`wholeText`, shared/wire.ts) and `shows` is not that. */
export function readInChat(card: Message["card"], shows?: string): boolean {
  return Boolean(reviewPrintOf(card)) || (card?.wholeText !== undefined && shows !== card.subtitle.replace(/\s+/g, " ").trim());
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
 * of a scroller, it is not. A page without hit testing sees the window only.
 * The page answers for whole pixels: `asked`, a little further in, is the
 * height it is asked about. */
function sight(text: HTMLElement): (y: number, asked?: number) => boolean {
  const { left, width, bottom } = text.getBoundingClientRect();
  const answers = answersOf(text)?.getBoundingClientRect();
  const limit = Math.min(window.innerHeight, transcriptEnd(text), answers?.height ? answers.top : Infinity, bottom);
  return (y, asked = y) => y >= 0 && y < limit && (typeof document.elementFromPoint !== "function"
    || [0.1, 0.5, 0.9].every((at) => text.contains(document.elementFromPoint(left + width * at, asked))));
}

/** The text's last line ends this far above its box's edge (its padding). */
const LAST_LINE = 10;
/** Well inside the last line, near its top. */
const LAST_LINE_TOP = 24;

/** Whether the end of the text is on screen: its last line in sight from top
 * to bottom, in a copy that is drawn. A page that lays out no line goes by the
 * text's box: scrolled to its end, that end in sight. */
function endOnScreen(text: HTMLElement): boolean {
  if (text.clientHeight <= 0 || getComputedStyle(text).visibility === "hidden") return false;
  const lines = linesOf(text);
  if (lines.length) return linesInSight(text, lines).has(lines.length - 1);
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
function linesOf(text: HTMLElement): Line[] {
  const range = document.createRange();
  range.selectNodeContents(text);
  const scale = scaleOf(text);
  const lines: Line[] = [];
  for (const { top, bottom, width, height } of [...range.getClientRects()].sort((a, b) => a.top - b.top)) {
    // a block's own box comes with its words': a line is never this tall
    if (width <= 0 || height <= 2 || height > 32 * scale) continue;
    const last = lines.at(-1);
    if (last && top < (last.top + last.bottom) / 2) last.bottom = Math.max(last.bottom, bottom);
    else lines.push({ top, bottom });
  }
  return lines;
}

type Line = { top: number; bottom: number };

/** The lines of a text that were on screen, by their place in it. A text laid
 * out again (another width, another text size) is read again. */
const readLines = new WeakMap<HTMLElement, { layout: string; read: Set<number>; last: Set<number> }>();

function readOf(text: HTMLElement, lines: readonly Line[]) {
  const layout = `${text.offsetWidth} ${lines.length}`;
  let known = readLines.get(text);
  if (known?.layout !== layout) readLines.set(text, known = { layout, read: new Set(), last: new Set() });
  return known;
}

/** The lines that stand whole in sight now, but for a pixel, which hides no letter. */
function linesInSight(text: HTMLElement, lines: readonly Line[]): Set<number> {
  const seen = sight(text);
  return new Set(lines.flatMap(({ top, bottom }, at) => seen(top + 1) && seen(bottom - 1, bottom - 2) ? [at] : []));
}

/** Called once a frame: a line counts once it stood in sight in two frames on
 * end. A place the page is laid out in and leaves before it is painted shows
 * nothing to anyone. Answers whether a line still waits for its second frame. */
function noteLines(text: HTMLElement): boolean {
  const lines = linesOf(text);
  const known = readOf(text, lines);
  const now = linesInSight(text, lines);
  for (const at of now) if (known.last.has(at)) known.read.add(at);
  known.last = now;
  return [...now].some((at) => !known.read.has(at));
}

/** The first line that was never in sight and is not now, or -1. */
function nextLine(text: HTMLElement, lines: readonly Line[]): number {
  const { read } = readOf(text, lines);
  const now = linesInSight(text, lines);
  return lines.findIndex((_, at) => !read.has(at) && !now.has(at));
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
  const next = nextLine(text, lines);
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

/** In the thread: the first line that was not in sight goes to the top of what
 * is visible of the text's box, under the last one read where there is room
 * for it; then, at an end of the box, out from under what covers it. */
function readOnInThread(text: HTMLElement, lines: readonly Line[], high: number, low: number): void {
  const scale = scaleOf(text);
  const next = nextLine(text, lines);
  const at = next < 0 ? lines.length - 1 : next;
  const line = lines[at]!;
  const kept = next > 0 && low - high > 3 * (line.bottom - line.top) ? lines[next - 1]! : line;
  text.scrollTop = next < 0 ? text.scrollHeight : text.scrollTop + Math.floor((kept.top - high) / scale);
  // the first lines may be under the header, the last ones under the composer
  const up = at < lines.length / 2;
  const hidden = () => {
    const now = linesOf(text)[at] ?? line;
    return !sight(text)(up ? now.top + 1 : now.bottom - 1);
  };
  for (let around = text.parentElement; around; around = around.parentElement) {
    if (!/auto|scroll/.test(getComputedStyle(around).overflowY)) continue;
    // no further than the line needs, and never past the height of the text
    for (let left = text.clientHeight; left > 0 && hidden(); left -= 8) {
      const was = around.scrollTop;
      around.scrollTop += up ? -8 : 8;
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
  let high = top + LAST_LINE;
  while (high < low && !seen(high)) high += 4;
  const lines = linesOf(text);
  // the box's own edge where it is in sight: its padding holds no line
  if (lines.length) return readOnInThread(text, lines, high <= top + LAST_LINE ? top : high, low);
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
  const lines = linesOf(text);
  if (readOf(text, lines).read.size < lines.length || !endOnScreen(text)) return;
  set(print, { open: true, seen: true });
  // Confirm may come with more answers, on a taller row: the last line stays above it
  requestAnimationFrame(() => {
    const view = text.isConnected ? floating(text) : undefined;
    if (view && !endOnScreen(text)) view.box.scrollTop = view.box.scrollHeight;
  });
}

/** Between two looks at a request that is open and not read yet, in ms. */
const LOOK_AGAIN = 200;

/** Watches the open text of a card: seen once every line of it was on screen.
 * Forgotten when nothing draws it any more: a card that comes back is closed
 * again. */
export function watchReviewText(print: string, text: HTMLElement): () => void {
  texts.set(print, [...(texts.get(print) ?? []), text]);
  let frame = 0;
  const check = () => {
    look(print, text);
    if (!frame && !reviews.get(print)?.seen) frame = requestAnimationFrame(tick);
  };
  const tick = () => {
    frame = 0;
    const waiting = noteLines(text);
    look(print, text);
    if (waiting) check();
  };
  // over the composer, the page keys move by what is above the answers, as Continue does
  const turnPage = (event: KeyboardEvent) => {
    if (event.target !== text || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || (event.key !== "PageDown" && event.key !== " ")) return;
    const view = floating(text);
    if (!view) return;
    event.preventDefault();
    readOnFloating(text, view);
  };
  text.addEventListener("keydown", turnPage);
  // the text's own scroll, and one around it that takes its end out from under the composer
  document.addEventListener("scroll", check, { capture: true, passive: true });
  // what is in sight changes with no scroll too: the card grows as a draft is
  // erased, the window or the text size changes, the keyboard goes, something
  // that lay over a line leaves. Looked at again until the request was read.
  const looking = setInterval(check, LOOK_AGAIN);
  beginFloating(text);
  check();
  return () => {
    cancelAnimationFrame(frame);
    text.removeEventListener("keydown", turnPage);
    clearInterval(looking);
    document.removeEventListener("scroll", check, { capture: true });
    const left = (texts.get(print) ?? []).filter((each) => each !== text);
    if (left.length) { texts.set(print, left); return; }
    texts.delete(print);
    set(print, CLOSED);
  };
}

// A card whose yes covers its words (shared/wire.ts `wholeText`): its answer says they were shown only once every line
// of them was on screen, in one copy of the card, as a request read whole is. Nothing is asked of the person for it.

/** By card, the words that were on screen whole. */
const wholeSeen = new Map<string, string>();
const squash = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, "");

/** The innermost box of a card that says `words` whole. */
function holderOf(card: HTMLElement, words: string): HTMLElement | undefined {
  let holder: HTMLElement | undefined;
  for (let inner: Element | undefined = card; inner instanceof HTMLElement && squash(inner.textContent).includes(words);) {
    holder = inner;
    inner = [...holder.children].find((child) => squash(child.textContent).includes(words));
  }
  // a run of words has no box of its own: the box it is written in
  while (holder && holder !== card && holder.parentElement && /^(inline|contents)$/.test(getComputedStyle(holder).display)) holder = holder.parentElement;
  return holder;
}

/** Whether every line of a text was on screen. One cut short on its line never is. A page that lays out no line goes by
 * the text's box: none of it scrolled away, its two ends in sight. */
function wholeOnScreen(text: HTMLElement): boolean {
  if (text.clientHeight <= 0 || getComputedStyle(text).visibility === "hidden") return false;
  if (text.scrollWidth > text.clientWidth + 1 && getComputedStyle(text).overflowX !== "visible") return false;
  const lines = linesOf(text);
  if (lines.length) return readOf(text, lines).read.size >= lines.length;
  if (text.scrollHeight > text.clientHeight + 2) return false;
  const { top, bottom } = text.getBoundingClientRect();
  const seen = sight(text);
  return seen(top + 1) && seen(bottom - 1, bottom - 2);
}

/** Watches a card while it is drawn, until the words its yes covers (`text`) were on screen whole, wherever the card
 * writes them. A scroll costs one look a frame, and none once they were seen. */
export function watchWholeText(id: string, card: HTMLElement, text: string): () => void {
  const words = squash(text);
  let holder: HTMLElement | undefined;
  let frame = 0;
  const seen = () => wholeSeen.get(id) === words;
  const held = () => (holder?.isConnected && card.contains(holder) ? holder : holder = holderOf(card, words));
  const schedule = () => { if (!frame && !seen()) frame = requestAnimationFrame(tick); };
  const look = () => {
    const drawn = seen() ? undefined : held();
    if (drawn && wholeOnScreen(drawn)) {
      // the last ones seen stay: a card answered much later is still one that was read
      if (wholeSeen.size >= 64) wholeSeen.delete(wholeSeen.keys().next().value!);
      wholeSeen.set(id, words);
    }
    if (seen()) stop();
  };
  const check = () => { look(); schedule(); };
  const tick = () => {
    frame = 0;
    const drawn = held();
    const box = drawn?.getBoundingClientRect();
    // none of it is in the window: nothing to read
    if (!drawn || !box || box.bottom <= 0 || box.top >= window.innerHeight) return;
    const waiting = noteLines(drawn);
    look();
    if (waiting) schedule();
  };
  const looking = setInterval(check, LOOK_AGAIN);
  const stop = () => {
    cancelAnimationFrame(frame);
    clearInterval(looking);
    document.removeEventListener("scroll", schedule, { capture: true });
  };
  document.addEventListener("scroll", schedule, { capture: true, passive: true });
  check();
  return stop;
}

/** Whether the words a yes to this card covers were on screen whole: what its answer may say it showed (`shown`). */
export function wholeTextShown(message: Pick<Message, "id" | "card">): boolean {
  return wholeSeen.get(message.id) === squash(message.card?.subtitle);
}

/** For the element a card is drawn in: watches the words its yes covers, when it covers some. */
export function useWholeTextRef(message: Pick<Message, "id" | "card">): (card: HTMLElement | null) => (() => void) | undefined {
  const text = message.card?.wholeText === undefined ? undefined : message.card.subtitle;
  return useCallback((card) => (card && text !== undefined ? watchWholeText(message.id, card, text) : undefined), [message.id, text]);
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
