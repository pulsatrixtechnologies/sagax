import { useCallback, useSyncExternalStore } from "react";

/** A burst larger than this, in one update, is revealed across frames. */
export const PACE_BURST_CHARS = 96;
/** How fast a paced burst catches the newest word boundary. */
export const CATCHUP_MS = 90;
/** Floor so a burst still moves on a slow frame. */
export const MIN_CHARS_PER_SEC = 140;
/** A frame later than this means the page was hidden: show the rest at once. */
export const PACE_STALE_FRAME_MS = 250;

const JOINER = /^(?:\p{M}|\u200d)/u;

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

const endsCjk = new RegExp(CJK.source + "$", "u");
const startsCjk = new RegExp("^" + CJK.source, "u");

function canCut(text: string, next: number): boolean {
  const following = text.slice(next, next + 2);
  if (JOINER.test(following) || text[next - 1] === "\u200d") return false;
  return text[next - 1] === " " || text[next - 1] === "\n"
    || endsCjk.test(text.slice(Math.max(0, next - 2), next))
    || startsCjk.test(following);
}

/** The end of the last finished word, or the whole string when the reply is done. */
export function wordBoundary(text: string, done: boolean): number {
  if (done) return text.length;
  const at = Math.max(text.lastIndexOf(" "), text.lastIndexOf("\n"));
  return CJK.test(text.slice(at + 1)) ? text.length : at + 1;
}

/** A break at whitespace or a CJK character, keeping ASCII runs intact. */
export function cutFrom(text: string, shown: number, proposed: number): number {
  const end = Math.min(proposed, text.length);
  let cut = shown;
  for (let index = shown; index < end; index++) {
    const next = index + 1;
    if (!canCut(text, next)) continue;
    cut = next;
  }
  return cut;
}

/** The next visible length. `dtMs` is clamped so a stalled clock cannot skip the reply. */
export function nextPacedLength(shown: number, text: string, goal: number, dtMs: number): number {
  if (shown >= goal) return goal;
  const dt = Math.min(64, Math.max(4, Number.isFinite(dtMs) ? dtMs : 16));
  const step = Math.max(
    Math.ceil(((goal - shown) * dt) / CATCHUP_MS),
    Math.ceil((MIN_CHARS_PER_SEC * dt) / 1000),
  );
  if (shown + step >= goal) return goal;
  const cut = cutFrom(text, shown, shown + step);
  if (cut > shown) return cut;
  // A token longer than this step (a path, an address) must still move.
  // Taking that one word keeps the chunks going instead of freezing.
  return nextWordEnd(text, shown, goal);
}

/** The end of the next word, or `limit` when the rest has no break. */
function nextWordEnd(text: string, shown: number, limit: number): number {
  const end = Math.min(Math.max(limit, shown), text.length);
  for (let index = shown; index < end; index++) {
    const next = index + 1;
    if (!canCut(text, next)) continue;
    return next;
  }
  return end > shown ? end : shown;
}

interface Pace {
  full: string;
  shown: number;
}

const paces = new Map<string, Pace>();
const settled = new Map<string, string>();
const listeners = new Map<string, Set<() => void>>();
let frame = 0;
let frameAt = 0;

function canPace(): boolean {
  if (typeof document !== "undefined") {
    if (document.hidden) return false;
    if (document.documentElement?.dataset?.reducedMotion === "true") return false;
  }
  return typeof requestAnimationFrame === "function";
}

function notify(key: string): void {
  const set = listeners.get(key);
  if (!set) return;
  for (const listener of set) listener();
}

function stopFrame(): void {
  if (frame && typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame);
  frame = 0;
  frameAt = 0;
}

function ensureFrame(): void {
  if (frame || typeof requestAnimationFrame !== "function") return;
  if (!frameAt) frameAt = typeof performance !== "undefined" ? performance.now() : 0;
  frame = requestAnimationFrame((now) => {
    frame = 0;
    tick(now);
  });
}

function revealAll(key: string, full: string): void {
  paces.delete(key);
  if (full) settled.set(key, full);
  else settled.delete(key);
  if (paces.size === 0) stopFrame();
}

function tick(now: number): void {
  const dt = frameAt ? now - frameAt : 16;
  frameAt = now;
  const stale = dt > PACE_STALE_FRAME_MS || !canPace();
  for (const [key, entry] of Array.from(paces)) {
    const watched = (listeners.get(key)?.size ?? 0) > 0;
    if (!watched || stale) {
      entry.shown = entry.full.length;
      settled.set(key, entry.full);
      paces.delete(key);
      if (watched) notify(key);
      continue;
    }
    const boundary = wordBoundary(entry.full, false);
    const goal = boundary > entry.shown ? boundary : entry.full.length;
    const next = nextPacedLength(entry.shown, entry.full, goal, dt);
    if (next >= goal) {
      entry.shown = entry.full.length;
      settled.set(key, entry.full);
      paces.delete(key);
    } else if (next !== entry.shown) {
      entry.shown = next;
    }
    notify(key);
  }
  if (paces.size > 0) ensureFrame();
  else frameAt = 0;
}

/** What of `full` the reader sees now. The stored stream stays complete. */
export function readPacedLiveText(key: string, full: string, flush: boolean): string {
  if (!key || flush || !full || !canPace()) {
    if (key) revealAll(key, full);
    return full;
  }
  const entry = paces.get(key);
  if (entry) {
    if (entry.full === full) return full.slice(0, entry.shown);
    if (full.startsWith(entry.full)) {
      const added = full.length - entry.full.length;
      entry.full = full;
      if (added <= PACE_BURST_CHARS) {
        revealAll(key, full);
        return full;
      }
      ensureFrame();
      return full.slice(0, entry.shown);
    }
    paces.delete(key);
    settled.delete(key);
  }
  const previous = settled.get(key);
  if (previous === full) return full;
  const base = previous && full.startsWith(previous) ? previous.length : 0;
  if (full.length - base <= PACE_BURST_CHARS) {
    settled.set(key, full);
    return full;
  }
  const boundary = wordBoundary(full, false);
  const goal = boundary > base ? boundary : full.length;
  const shown = nextPacedLength(base, full, goal, 16);
  if (shown >= goal) {
    settled.set(key, full);
    return full;
  }
  paces.set(key, { full, shown });
  ensureFrame();
  return full.slice(0, shown);
}

export function subscribeLivePace(key: string, listener: () => void): () => void {
  let set = listeners.get(key);
  if (!set) listeners.set(key, (set = new Set()));
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0) {
      listeners.delete(key);
      paces.delete(key);
      if (paces.size === 0) stopFrame();
    }
  };
}

/** Drop paced state. Tests call this between cases. */
export function resetLivePace(): void {
  paces.clear();
  settled.clear();
  stopFrame();
}

/** The visible slice of a live reply. `flush` shows the whole string and stops the frames.
 * The subscription stays the same function for a thread, so a re-render does not
 * drop the pace and freeze the reply on its first chunk. */
export function usePacedLiveText(key: string | null | undefined, full: string, flush: boolean): string {
  const id = key ?? "";
  const subscribe = useCallback((listener: () => void) => subscribeLivePace(id, listener), [id]);
  const read = useCallback(() => readPacedLiveText(id, full, flush), [id, full, flush]);
  return useSyncExternalStore(subscribe, read, () => full);
}
