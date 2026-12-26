import { groupCalendarSlots, packCalendarCollisions, SLOT_GROUP_MS, type CalendarCollisionItem } from "./routine-calendar";

/** `edge`: a marker of waits alone, at the day's right edge; else the marker of a crowded half hour, beside its card. */
export type CalendarOverflow<T> = { id: string; at: number; items: T[]; edge: boolean };

/**
 * One day's cards. Routines and calls are placed first, as if there were no
 * wait; a wait (#9814) takes a column only while the cluster stays within
 * `maxColumns`, else it is listed in a "+N".
 */
export function layoutCalendarDay<T extends CalendarCollisionItem & { kind: string }>(items: readonly T[], maxColumns: number) {
  const grouped = groupCalendarSlots(items.filter((item) => item.kind !== "wait"));
  const overflow: CalendarOverflow<T>[] = grouped.overflow.map((group) => ({ ...group, edge: false }));
  const crowded = new Set(overflow.map((group) => group.id.slice("more-".length)));
  const shown = [...grouped.shown];
  const slot = (item: T) => Math.floor(item.at / SLOT_GROUP_MS);
  const waits = items.filter((item) => item.kind === "wait").sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  const hidden: T[] = [];
  for (const key of new Set(waits.map(slot))) {
    const here = waits.filter((wait) => slot(wait) === key);
    const full = overflow.find((group) => !group.edge && Math.floor(group.at / SLOT_GROUP_MS) === key);
    if (full) { full.items = [...full.items, ...here]; continue; }
    // when some will not fit, leave one column's worth of room for their marker
    const free = maxColumns - grouped.shown.filter((item) => slot(item) === key).length;
    let room = here.length > free ? Math.max(0, free - 1) : here.length;
    for (const wait of here) {
      const fits = room > 0 && [...packCalendarCollisions([...shown, wait]).values()].every((layout) => layout.columns <= maxColumns);
      if (fits) { shown.push(wait); room -= 1; } else hidden.push(wait);
    }
  }
  // markers closer than a card's height become one
  for (const wait of hidden.sort((a, b) => a.at - b.at)) {
    const last = overflow.at(-1);
    if (last?.edge && wait.at - last.at < SLOT_GROUP_MS) last.items.push(wait);
    else overflow.push({ id: `more-wait-${wait.id}`, at: wait.at, items: [wait], edge: true });
  }
  const layouts = packCalendarCollisions(shown);
  // every card of a cluster an edge marker sits beside gives up the same room
  const besideEdge = new Set<string>();
  const end = (item: T) => item.at + Math.max(15, item.durationMinutes) * 60_000;
  const clusters: { from: number; to: number; ids: string[] }[] = [];
  for (const item of [...shown].sort((a, b) => a.at - b.at)) {
    const last = clusters.at(-1);
    if (last && item.at < last.to) { last.to = Math.max(last.to, end(item)); last.ids.push(item.id); }
    else clusters.push({ from: item.at, to: end(item), ids: [item.id] });
  }
  for (const marker of overflow.filter((group) => group.edge)) {
    for (const cluster of clusters) {
      if (cluster.from < marker.at + SLOT_GROUP_MS && marker.at < cluster.to) for (const id of cluster.ids) besideEdge.add(id);
    }
  }
  return { shown, overflow, layouts, crowded, besideEdge };
}

/** A card's place across its day: its column, less the room of a "+N" beside it (`reserveRight`) or at the day's edge. */
export function cardSpan(column: number, columns: number, reserveRight: number, edge = 0) {
  return edge
    ? { left: `calc((100% - ${edge}px) * ${column / columns} + 2px)`, width: `calc((100% - ${edge}px) / ${columns} - ${4 + reserveRight}px)` }
    : { left: `calc(${(column / columns) * 100}% + 2px)`, width: `calc(${100 / columns}% - ${4 + reserveRight}px)` };
}

/** The room a "+N" of waits takes at a day's right edge, in px. */
export const EDGE_MARKER_ROOM = 22;
