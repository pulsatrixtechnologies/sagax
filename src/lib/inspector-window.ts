// The Inspector's recent-event window. The panel keeps a page of events on
// disk reads plus every live event of the turn as they arrive: on a long turn
// with the panel open that page grew without bound. These functions keep the
// last 400 of each log kind in memory; the counts beside the tabs stay the
// server's totals, so "last 400 of 1,687" still reads true.
import type { RuntimeEvent } from "../../shared/runtime-events";
import type { InspectorEntry, InspectorPage } from "../../shared/inspector";

export const INSPECTOR_WINDOW_LIMIT = 400;

/** Event ids of the live events a page holds that a disk read may not have
 * written: the page remembers them, so a read that lags the stream does not
 * drop them, and a live event seen twice is counted once. */
const liveIds = new WeakMap<InspectorPage, Set<string>>();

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
 * the window is bounded, and the runtime total counts every new event. */
export function appendInspectorRuntime(page: InspectorPage | null, events: readonly RuntimeEvent[]): InspectorPage | null {
  if (events.length === 0) return page;
  const previous = page ?? { entries: [], total: { runtime: 0, native: 0 } };
  // What a page holds is known to it: a replay, or a read that repeats live
  // events the panel already has, adds nothing and counts nothing again.
  // A page a disk read left is not a live page: what it holds is what the
  // disk holds, and a live event it does not hold is new.
  const known = liveIds.get(previous) ?? new Set<string>(previous.entries.flatMap((entry) => (entry.kind === "runtime" ? [entry.data.eventId] : [])));
  const added: Extract<InspectorEntry, { kind: "runtime" }>[] = [];
  for (const event of events) {
    if (known.has(event.eventId)) continue;
    known.add(event.eventId);
    added.push({ kind: "runtime", at: event.createdAt, data: event });
  }
  if (added.length === 0) return page;
  const entries = boundInspectorEntries([...previous.entries, ...added]);
  const next: InspectorPage = { entries, total: { ...previous.total, runtime: previous.total.runtime + added.length } };
  liveIds.set(next, known);
  return next;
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
