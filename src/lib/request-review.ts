// A card a screen confirms only once the whole request was in view
// [D-20261221-130]: a routine that will use its bot's saved logins and keys
// (shared/routine-request.ts `reviewFirst`). Closed, the card offers "View
// the request"; open, "Continue" until every line of it was on screen; then
// Confirm, which sends the card's print back to the server.
//
// The card's text and its answers are drawn side by side by six hosts (the
// chat, the pinned card, the reminder, the task sheet, the inbox), so what
// was seen is kept here, by the card's print, while its text is drawn.
import { useCallback, useMemo, useRef, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent } from "react";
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
/** The copies of cards that are watched: each is told when a card's words were seen, and stops if they are its own. */
const wholeWatches = new Set<() => void>();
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

/** The cards some words of which are out of view, once the page went still: "Always allow" keeps no rule from them. */
const wholeLeft = new Set<string>();
/** The page is taken for still this long after its last change, in ms. A card that opens, slides in or is brought into
 * view by a scroll says nothing of its words before that. */
const STILL = 150;

function setLeft(id: string, left: boolean): void {
  if (wholeLeft.has(id) === left) return;
  if (left) wholeLeft.add(id);
  else wholeLeft.delete(id);
  for (const listener of listeners) listener();
}

/** Whether some of a card's words are out of view, to say before "Always allow" is pressed that no rule will be kept. */
export function useWordsLeft(id: string): boolean {
  const read = useCallback(() => wholeLeft.has(id), [id]);
  return useSyncExternalStore(subscribe, read, () => false);
}

/** Tells whether a line of a text that no look has counted has to be brought into view: it stands out of the window,
 * past the edge of a box that scrolls it, or under what belongs to the conversation (the composer, the answers, a pill).
 * Under anything else (a sheet over the page) it waits for that to leave, unless the person already `reached` the card. */
function lineLeft(text: HTMLElement, reached: boolean): (top: number, bottom: number) => boolean {
  const { left, width, bottom: foot } = text.getBoundingClientRect();
  const answers = answersOf(text)?.getBoundingClientRect();
  let from = 0;
  let to = Math.min(window.innerHeight, transcriptEnd(text), answers?.height ? answers.top : Infinity, foot);
  for (let box = text.parentElement; box && box !== document.body; box = box.parentElement) {
    if (getComputedStyle(box).overflowY === "visible" || box.clientHeight <= 0) continue;
    const edge = box.getBoundingClientRect();
    from = Math.max(from, edge.top);
    to = Math.min(to, edge.bottom);
  }
  const column = text.closest("[data-approval-column]");
  return (top, bottom) => top + 1 < from || bottom - 1 >= to || [0.1, 0.5, 0.9].some((at) => {
    const over = document.elementFromPoint?.(left + width * at, bottom - 2);
    return Boolean(over && !text.contains(over) && (reached || over.contains(text) || column?.contains(over)));
  });
}

type Letter = { node: Text; at: number };

/** The last letter a text writes. */
function lastLetterOf(text: HTMLElement): Letter | undefined {
  const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
  let last: Letter | undefined;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    let at = node.data.length - 1;
    while (at >= 0 && /\s/.test(node.data[at]!)) at -= 1;
    if (at >= 0) last = { node, at };
  }
  return last;
}

/** Where a letter stands in the window: one small reading, whatever the length of its text. */
function placeOf({ node, at }: Letter): number | undefined {
  if (!node.isConnected || node.data.length <= at) return undefined;
  const range = document.createRange();
  range.setStart(node, at);
  range.setEnd(node, at + 1);
  return range.getClientRects()[0]?.top;
}

/** The lines of one copy of a card's words, read once and kept while the text is laid out the same way: each line by
 * its place from the top of what the box writes, wherever the box is and however far it is scrolled. */
interface Reading {
  /** as readOf: a text laid out again is read again */
  layout: string;
  size: string;
  lines: Line[];
  /** the last letter and its place among the lines: a text whose lines moved in their box is not this reading */
  end?: Letter;
  endAt?: number;
  read: Set<number>;
  last: Set<number>;
}

/** The pointer or the focus reaching a card or the row of its answers: its answer may follow. */
const REACHED = ["pointerenter", "pointerdown", "focusin"] as const;

/** A watch, for what is drawn beside the words it watches: the row of the card's answers, and an answer that comes. */
interface WholeWatch {
  /** the pointer or the focus reaching this place wakes the watch too */
  reach: (place: HTMLElement) => void;
  leave: (place: HTMLElement) => void;
  /** a line stands whole in sight that was not counted yet */
  owes: () => boolean;
  /** looks now, and tells once no line waits for its second frame */
  count: (done: () => void) => void;
}
/** By card, the watches of its words while they run, and the rows of its answers while they are drawn. */
const wholeWatchesOf = new Map<string, Set<WholeWatch>>();
const answerRows = new Map<string, Set<HTMLElement>>();
/** The cards an answer of which waits for its count. */
const answering = new Set<string>();
/** An answer waits this long at most for the two frames of its count, in ms: frames may not come. */
const ANSWER_WAIT = 1000;

/** After a change, the words are looked at again this long after the page went still, in ms: what lay over a line
 * may leave with no scroll and no change of size. Then nothing runs until the next change. */
const LOOK_AFTER = [150, 700];

/** Watches a card while it is drawn, until the words its yes covers (`text`) were on screen whole, wherever the card
 * writes them: a line counts once it stood in sight in two frames on end, in a copy that is drawn and not cut short.
 * Nothing runs while the page is still. A look comes with what can bring a line into sight: a scroll while the card is
 * in the window, the card coming into the window, a change of its size or of what it writes, the window's size, the
 * pointer or the focus reaching it or the row of its answers, which is drawn beside it (answersRefOf), and an answer
 * itself (answerWhenCounted). The lines are read once for a copy, and again only when they are laid out anew. */
export function watchWholeText(id: string, card: HTMLElement, text: string): () => void {
  const words = squash(text);
  const seen = () => wholeSeen.get(id) === words;
  let holder: HTMLElement | undefined;
  /** the card is to be searched for its words: at first, and after a change of what it writes */
  let search = true;
  let reading: Reading | undefined;
  /** where the words stood at the last look in a frame */
  let place = "";
  let frame = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** the looks still owed once the page is still */
  let after = 0;
  /** something other than a scroll asked for the next look */
  let woken = false;
  /** what stands in the window of the card and of the rows of its answers: its words may be past it, not its answers */
  const near = new Set<Element>([card]);
  let stopped = false;

  const held = () => {
    if (holder && !(holder.isConnected && card.contains(holder))) { sizes?.unobserve(holder); holder = undefined; search = true; }
    if (!holder && search) {
      search = false;
      reading = undefined;
      holder = holderOf(card, words);
      if (holder && holder !== card) sizes?.observe(holder);
    }
    return holder;
  };
  const mark = () => {
    // the last ones seen stay: a card answered much later is still one that was read
    if (!wholeSeen.has(id) && wholeSeen.size >= 64) wholeSeen.delete(wholeSeen.keys().next().value!);
    wholeSeen.set(id, words);
    setLeft(id, false);
    for (const told of wholeWatches) told();
  };
  /** Reads the lines of the words, unless they stand as they were read. */
  const read = (drawn: HTMLElement, box: DOMRect, scrolled: number): Reading => {
    const size = `${drawn.offsetWidth} ${box.width.toFixed(2)} ${box.height.toFixed(2)} ${drawn.scrollHeight}`;
    if (reading?.end && reading.size === size) {
      const end = placeOf(reading.end);
      if (end !== undefined && Math.abs(end - box.top + scrolled - reading.endAt!) < 0.1) return reading;
    }
    const lines = linesOf(drawn).map(({ top, bottom }) => ({ top: top - box.top + scrolled, bottom: bottom - box.top + scrolled }));
    const layout = `${drawn.offsetWidth} ${lines.length}`;
    const kept = reading?.layout === layout ? reading : undefined;
    const letter = lines.length ? lastLetterOf(drawn) : undefined;
    const at = letter && placeOf(letter);
    return reading = { layout, size, lines, ...(letter && at !== undefined ? { end: letter, endAt: at - box.top + scrolled } : {}), read: kept?.read ?? new Set(), last: kept?.last ?? new Set() };
  };
  /** One look at the words. In a frame the lines in sight are noted, each once; `fresh` when more than a scroll asked
   * for it. Answers whether a line still waits for its second frame; to an answer that `asks`, whether a line stands
   * in sight that was not counted yet, and nothing is noted. */
  const look = (fresh: boolean, inFrame: boolean, asks = false): boolean => {
    if (seen()) return false;
    if (fresh) search ||= !holder;
    const drawn = held();
    const box = drawn?.getBoundingClientRect();
    // none of it is in the window, a copy that is not drawn, a text cut short on its line: nothing of it is read
    if (!drawn || !box || box.bottom <= 0 || box.top >= window.innerHeight || drawn.clientHeight <= 0 || getComputedStyle(drawn).visibility === "hidden"
      || (drawn.scrollWidth > drawn.clientWidth + 1 && getComputedStyle(drawn).overflowX !== "visible")) {
      reading?.last.clear();
      place = "";
      return false;
    }
    const scrolled = drawn.scrollTop * scaleOf(drawn);
    const was = reading;
    const { size, lines, read: known, last } = read(drawn, box, scrolled);
    // a page that lays out no line goes by the text's box: none of it scrolled away, its two ends in sight
    if (!lines.length) {
      const inSight = drawn.scrollHeight > drawn.clientHeight + 2 ? undefined : sight(drawn);
      if (inSight?.(box.top + 1) && inSight(box.bottom - 1, box.bottom - 2)) mark();
      return false;
    }
    if (inFrame) {
      // a scroll that moved nothing of this copy shows no new line
      const at = `${box.top.toFixed(1)} ${box.left.toFixed(1)} ${scrolled.toFixed(1)} ${window.innerHeight} ${size}`;
      if (!asks && !fresh && !last.size && was === reading && at === place) return false;
      const inSight = sight(drawn);
      const now = new Set<number>();
      lines.forEach((line, index) => {
        if (known.has(index)) return;
        const top = box.top + line.top - scrolled;
        const bottom = box.top + line.bottom - scrolled;
        // whole in sight, but for a pixel, which hides no letter
        if (!inSight(top + 1) || !inSight(bottom - 1, bottom - 2)) return;
        if (last.has(index) && !asks) known.add(index);
        else now.add(index);
      });
      if (asks) return now.size > 0;
      place = at;
      reading!.last = now;
    }
    if (known.size >= lines.length) mark();
    return reading!.last.size > 0;
  };

  /** When the page last changed, and whether the pointer or the focus came to the card or its answers since it was drawn. */
  let changed = 0;
  let toCard = false;
  let telling: ReturnType<typeof setTimeout> | undefined;
  /** The answers are on screen: a row of them that is drawn stands in the window, above what covers the conversation. */
  const answersInView = () => [...(answerRows.get(id) ?? [])].some((row) => {
    const box = row.getBoundingClientRect();
    return box.height > 0 && box.bottom > 0 && box.top < Math.min(window.innerHeight, transcriptEnd(row)) && getComputedStyle(row).visibility !== "hidden";
  });
  /** Once the page is still: some words are out of view. Said once, and until every one of them was on screen. */
  const tell = () => {
    telling = undefined;
    if (stopped || wholeLeft.has(id)) return;
    const rest = STILL - (performance.now() - changed);
    // the look under way comes first: it may count the last lines
    if (frame || rest > 0) { telling = setTimeout(tell, Math.max(rest, 16)); return; }
    const drawn = held() ?? card;
    const box = drawn.getBoundingClientRect();
    if (drawn.clientHeight <= 0 || getComputedStyle(drawn).visibility === "hidden") return;
    // all of them past an edge of the window: said by the answers, once these are on screen
    if (box.bottom <= 0 || box.top >= window.innerHeight) { if (answersInView()) setLeft(id, true); return; }
    // words the card does not write whole, or cuts short on their line
    if (!holder || (drawn.scrollWidth > drawn.clientWidth + 1 && getComputedStyle(drawn).overflowX !== "visible")) return setLeft(id, true);
    if (!reading?.lines.length) return setLeft(id, drawn.scrollHeight > drawn.clientHeight + 2);
    const left = lineLeft(drawn, toCard);
    const at = box.top - drawn.scrollTop * scaleOf(drawn);
    if (reading.lines.some((line, index) => !reading!.read.has(index) && left(at + line.top, at + line.bottom))) setLeft(id, true);
  };
  const change = () => {
    changed = performance.now();
    if (!wholeLeft.has(id)) telling ??= setTimeout(tell, STILL);
  };

  const schedule = () => { if (!frame && !stopped) frame = requestAnimationFrame(tick); };
  const tick = () => {
    frame = 0;
    const fresh = woken;
    woken = false;
    const waiting = look(fresh, true);
    if (stopped) return;
    if (waiting) return schedule();
    counted();
    if (after > 0 && timer === undefined) {
      timer = setTimeout(() => { timer = undefined; after -= 1; woken = true; schedule(); }, LOOK_AFTER[LOOK_AFTER.length - after]);
    }
  };
  /** More than a scroll may have changed what is in sight. */
  const wake = () => { woken = true; after = LOOK_AFTER.length; change(); schedule(); };
  const reachedNow = () => { toCard = true; wake(); };
  /** Where the pointer or the focus wakes the watch: the card, and the rows of its answers. */
  const reached = new Set<HTMLElement>();
  const reach = (place: HTMLElement) => {
    if (stopped || reached.has(place)) return;
    reached.add(place);
    for (const type of REACHED) place.addEventListener(type, reachedNow, { passive: true });
    entries?.observe(place);
  };
  const leave = (place: HTMLElement) => {
    if (!reached.delete(place)) return;
    for (const type of REACHED) place.removeEventListener(type, reachedNow);
    entries?.unobserve(place);
    near.delete(place);
  };
  /** The answers that wait for the look under way, and the timer that lets them go when no frame comes. */
  let waiters: Array<() => void> = [];
  let late: ReturnType<typeof setTimeout> | undefined;
  const counted = () => {
    clearTimeout(late);
    late = undefined;
    for (const done of waiters.splice(0)) done();
  };
  const self: WholeWatch = {
    reach,
    leave,
    // a page that is hidden shows nothing to anyone, and draws no frame
    owes: () => !stopped && document.visibilityState !== "hidden" && look(true, true, true),
    count: (done) => {
      waiters.push(done);
      late ??= setTimeout(counted, ANSWER_WAIT);
      wake();
    },
  };
  const scroll = (event: Event) => {
    if (!near.size) return;
    // lines that scroll inside the box of the words, apart from it, are read again
    if (reading && holder && event.target instanceof Node && event.target !== holder && holder.contains(event.target)) reading.size = "";
    after = LOOK_AFTER.length;
    change();
    schedule();
  };
  const stop = () => {
    stopped = true;
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    clearTimeout(telling);
    wholeWatches.delete(told);
    sizes?.disconnect();
    entries?.disconnect();
    written.disconnect();
    document.removeEventListener("scroll", scroll, { capture: true });
    window.removeEventListener("resize", wake);
    for (const place of reached) leave(place);
    const others = wholeWatchesOf.get(id);
    if (others?.delete(self) && !others.size) {
      wholeWatchesOf.delete(id);
      setLeft(id, false);
    }
    counted();
  };
  const told = () => { if (seen()) stop(); };
  if (seen()) return () => {};

  const sizes = typeof ResizeObserver === "function" ? new ResizeObserver(wake) : undefined;
  const entries = typeof IntersectionObserver === "function" ? new IntersectionObserver((all) => {
    for (const { target, isIntersecting } of all) if (isIntersecting) near.add(target); else near.delete(target);
    if (near.size) wake();
  }) : undefined;
  // what the card writes changed: its words may be written elsewhere in it, or laid out anew
  const written = new MutationObserver((changes) => {
    if (holder?.isConnected && !changes.some(({ target }) => holder!.contains(target))) return;
    if (holder) sizes?.unobserve(holder);
    holder = undefined;
    search = true;
    wake();
  });
  wholeWatches.add(told);
  sizes?.observe(card);
  written.observe(card, { childList: true, characterData: true, subtree: true });
  document.addEventListener("scroll", scroll, { capture: true, passive: true });
  window.addEventListener("resize", wake, { passive: true });
  wholeWatchesOf.set(id, (wholeWatchesOf.get(id) ?? new Set()).add(self));
  for (const place of [card, ...(answerRows.get(id) ?? [])]) reach(place);
  // a page that lays out no line tells at once; a line waits for its two frames
  look(true, false);
  if (seen()) return () => {};
  wake();
  return stop;
}

/** Whether the words a yes to this card covers were on screen whole: what its answer may say it showed (`shown`). A
 * card read whole before it is confirmed says so by its own review, open and read to its end. */
export function wholeTextShown(message: Pick<Message, "id" | "card">): boolean {
  const print = reviewPrintOf(message.card);
  if (print) return Boolean(reviews.get(print)?.open && reviews.get(print)?.seen);
  return wholeSeen.get(message.id) === squash(message.card?.subtitle);
}

/** For the element a card is drawn in: watches the words its yes covers, when it covers some. A card read whole before
 * it is confirmed is not watched here: its open text keeps its own count of what was on screen (watchReviewText). */
export function useWholeTextRef(message: Pick<Message, "id" | "card">): (card: HTMLElement | null) => (() => void) | undefined {
  const text = message.card?.wholeText === undefined || reviewPrintOf(message.card) ? undefined : message.card.subtitle;
  return useCallback((card) => (card && text !== undefined ? watchWholeText(message.id, card, text) : undefined), [message.id, text]);
}

/** The ref of the row each card's answers are drawn in, by the card's own record: the same at every drawing of it. */
const answerRefs = new WeakMap<object, (row: HTMLElement | null) => (() => void) | undefined>();

/** For the row a card's answers are drawn in, beside its words and not in them: the pointer or the focus reaching it
 * wakes the watch of those words, as reaching the words does. It listens only while a watch runs. No hook: the
 * answers are also drawn outside a renderer. */
export function answersRefOf(message: Pick<Message, "id" | "card">): ((row: HTMLElement | null) => (() => void) | undefined) | undefined {
  if (message.card?.wholeText === undefined || reviewPrintOf(message.card)) return undefined;
  const id = message.id;
  let ref = answerRefs.get(message);
  if (!ref) answerRefs.set(message, ref = (row) => {
    if (!row) return undefined;
    answerRows.set(id, (answerRows.get(id) ?? new Set()).add(row));
    for (const watch of wholeWatchesOf.get(id) ?? []) watch.reach(row);
    return () => {
      const rows = answerRows.get(id);
      if (rows?.delete(row) && !rows.size) answerRows.delete(id);
      for (const watch of wholeWatchesOf.get(id) ?? []) watch.leave(row);
    };
  });
  return ref;
}

/** Sends an answer to a card once the words in sight were counted: what it may say it showed is measured before it
 * leaves. At once, as ever, but for a yes that comes while a line stands in sight that no look has counted (what lay
 * over the card left with no scroll, and nothing reached the card before the answer): that yes waits for the two
 * frames of that line. Answers false, and sends nothing, when an answer to the card already waits. */
export function answerWhenCounted(message: Pick<Message, "id" | "card">, yes: boolean, send: () => void): boolean {
  const id = message.id;
  if (answering.has(id)) return false;
  const owing = yes && !wholeTextShown(message) ? [...(wholeWatchesOf.get(id) ?? [])].filter((watch) => watch.owes()) : [];
  if (!owing.length) { send(); return true; }
  answering.add(id);
  let left = owing.length;
  const done = () => {
    if ((left -= 1) > 0) return;
    answering.delete(id);
    send();
  };
  for (const watch of owing) watch.count(done);
  return true;
}

export interface RequestReview extends Review {
  setOpen: (open: boolean) => void;
  /** The one button in Confirm's place: opens the text, then moves it on. */
  advance: (event?: MouseEvent) => void;
  keyDown: (event: ReactKeyboardEvent) => void;
  confirm: (event: MouseEvent) => boolean;
}

/** The review of one card, or undefined when it needs none. */
export function useRequestReview(print: string | undefined): RequestReview | undefined {
  const last = useRef<{ print: string; x: number; y: number; at: number } | null>(null);
  const read = useCallback(() => (print ? reviews.get(print) ?? CLOSED : CLOSED), [print]);
  const state = useSyncExternalStore(subscribe, read, read);
  return useMemo(() => {
    if (!print) return undefined;
    const remember = (event?: MouseEvent) => {
      last.current = event?.detail ? { print, x: event.clientX, y: event.clientY, at: event.timeStamp } : null;
    };
    const setOpen = (open: boolean) => set(print, { open, seen: (reviews.get(print) ?? CLOSED).seen });
    return {
      ...state,
      setOpen,
      // Continue and Confirm share a button. Repetition must not carry
      // the previous action across that change of meaning.
      keyDown(event: ReactKeyboardEvent) {
        if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault();
      },
      confirm(event: MouseEvent) {
        const previous = last.current;
        if (!previous || previous.print !== print || !event.detail || event.timeStamp - previous.at > 500
          || Math.hypot(event.clientX - previous.x, event.clientY - previous.y) > 8) return true;
        remember(event);
        return false;
      },
      advance: (event?: MouseEvent) => {
        remember(event);
        if (!state.open) return setOpen(true);
        for (const text of texts.get(print) ?? []) {
          readOn(text);
          look(print, text);
        }
      },
    };
  }, [print, state]);
}
