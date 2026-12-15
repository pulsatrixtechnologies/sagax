// The Inspector's recent-event window. The panel keeps a page of events on
// disk reads plus every live event of the turn as they arrive: on a long turn
// with the panel open that page grew without bound. These functions keep the
// last 400 of each log kind in memory; the counts beside the tabs stay the
// server's totals, so "last 400 of 1,687" still reads true.
import type { RuntimeEvent } from "../../shared/runtime-events";
import type { InspectorEntry, InspectorPage } from "../../shared/inspector";

export const INSPECTOR_WINDOW_LIMIT = 400;

/** The last `INSPECTOR_WINDOW_LIMIT` entries of each log kind, in order. */
export function boundInspectorEntries(entries: InspectorEntry[]): InspectorEntry[] {
  const counts = { runtime: 0, native: 0 };
  const kept: InspectorEntry[] = [];
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (++counts[entry.kind] <= INSPECTOR_WINDOW_LIMIT) kept.push(entry);
  }
  return kept.length === entries.length ? entries : kept.reverse();
}

/** A batch of live events added to a page without changing it: repeats of
 * events the page already holds (a replay, or twice in one batch) are dropped,
 * the window is bounded, and the runtime total counts every new event. The
 * previous page is only read, never changed, so the app can run this as a
 * page updater twice (React StrictMode, src/main.tsx) and get the same page.
 * `keep` names the event ids the window must not drop (a row the person has
 * open): they stay even if newer events push them past the window; every
 * other entry follows the last `INSPECTOR_WINDOW_LIMIT` of its kind. */
export function appendInspectorRuntime(page: InspectorPage | null, events: readonly RuntimeEvent[], keep?: ReadonlySet<string>): InspectorPage | null {
  if (events.length === 0) return page;
  const previous = page ?? { entries: [], total: { runtime: 0, native: 0 } };
  // What a page holds is known to it: a replay, or a read that repeats live
  // events the panel already has, adds nothing and counts nothing again.
  // A page a disk read left is not a live page: what it holds is what the
  // disk holds, and a live event it does not hold is new. The ids come from
  // the page itself, never from state kept apart from it, and an event the
  // window no longer holds is new again, so the set stops with the window.
  const known = new Set(previous.entries.flatMap((entry) => (entry.kind === "runtime" ? [entry.data.eventId] : [])));
  const added: Extract<InspectorEntry, { kind: "runtime" }>[] = [];
  for (const event of events) {
    if (known.has(event.eventId)) continue;
    known.add(event.eventId);
    added.push({ kind: "runtime", at: event.createdAt, data: event });
  }
  if (added.length === 0) return page;
  const entries = keepWindow(boundInspectorEntries([...previous.entries, ...added]), previous.entries, keep);
  return { entries, total: { ...previous.total, runtime: previous.total.runtime + added.length } };
}

/** The bounded entries, plus what `keep` still names: an event the window
 * dropped but that the person has open stays, ahead of the newer entries. */
function keepWindow(kept: InspectorEntry[], previous: InspectorEntry[], keep: ReadonlySet<string> | undefined): InspectorEntry[] {
  if (!keep?.size) return kept;
  const bounded = new Set(kept);
  const held = previous.filter((entry) => entry.kind === "runtime" && keep.has(entry.data.eventId) && !bounded.has(entry));
  return held.length === 0 ? kept : [...held, ...kept];
}

/** Live events held while the person reads above the tail, bounded like the
 * page: once they go in, only the last `INSPECTOR_WINDOW_LIMIT` can stay, so
 * older ones are dropped here and only counted (`dropped`), and the page's
 * total still counts every event of the turn. */
export interface HeldInspectorRuntime {
  events: RuntimeEvent[];
  dropped: number;
}

export const NO_HELD_RUNTIME: HeldInspectorRuntime = { events: [], dropped: 0 };

/** `held` with `events` after it, in the order they came, bounded to the
 * window. `held` is only read, never changed. */
export function holdInspectorRuntime(held: HeldInspectorRuntime, events: readonly RuntimeEvent[]): HeldInspectorRuntime {
  if (events.length === 0) return held;
  const all = [...held.events, ...events];
  const over = Math.max(0, all.length - INSPECTOR_WINDOW_LIMIT);
  return { events: over > 0 ? all.slice(over) : all, dropped: held.dropped + over };
}

/** Held live events going in at the tail, in order, as one batch: the ones
 * the hold dropped are counted in the runtime total. The page is only read. */
export function releaseInspectorRuntime(page: InspectorPage | null, held: HeldInspectorRuntime, keep?: ReadonlySet<string>): InspectorPage | null {
  const next = appendInspectorRuntime(page, held.events, keep);
  if (!next || held.dropped === 0) return next;
  return { ...next, total: { ...next.total, runtime: next.total.runtime + held.dropped } };
}

/** A fresh disk read over what the panel already holds. The read wins, except
 * for live events it has not written yet (a read can lag the stream), which
 * are kept and counted once. */
export function mergeInspectorSnapshot(previous: InspectorPage | null, snapshot: InspectorPage): InspectorPage {
  const next: InspectorPage = { ...snapshot, entries: boundInspectorEntries(snapshot.entries) };
  if (!previous) return next;
  const held = previous.entries.flatMap((entry) => (entry.kind === "runtime" ? [entry.data] : []));
  const ids = new Set(next.entries.flatMap((entry) => (entry.kind === "runtime" ? [entry.data.eventId] : [])));
  if (held.every((event) => ids.has(event.eventId))) return next;
  const overlap = held.findLastIndex((event) => ids.has(event.eventId));
  const latest = next.entries.filter((entry) => entry.kind === "runtime").at(-1)?.at;
  // Past the last event both hold, the read is newer than the panel: the
  // events after it are live and not on disk yet. Without an overlap, only
  // events newer than the read's newest one can be.
  const tail = overlap >= 0 ? held.slice(overlap + 1) : held.filter((event) => latest === undefined || event.createdAt >= latest);
  const merged = appendInspectorRuntime(next, tail)!;
  return { ...merged, total: { ...merged.total, runtime: Math.max(previous.total.runtime, merged.total.runtime) } };
}
