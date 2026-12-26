import { groupCalendarSlots, packCalendarCollisions, SLOT_GROUP_MS, type CalendarCollisionItem } from "./routine-calendar";

/** `own`: a marker of waits alone, a row of its own at `top`; else the marker of a crowded half hour, beside its card. */
export type CalendarOverflow<T> = { id: string; at: number; top: number; items: T[]; own: boolean };

/**
 * One day's cards. Routines and calls are placed first, as if there were no
 * wait; a wait (#9814) takes a column only while the cluster stays within
 * `maxColumns`, else it is listed in a "+N".
 */
export function layoutCalendarDay<T extends CalendarCollisionItem & { kind: string }>(items: readonly T[], maxColumns: number) {
  const grouped = groupCalendarSlots(items.filter((item) => item.kind !== "wait"));
  const overflow: CalendarOverflow<T>[] = grouped.overflow.map((group) => ({ ...group, top: group.at, own: false }));
  const crowded = new Set(overflow.map((group) => group.id.slice("more-".length)));
  const shown = [...grouped.shown];
  const slot = (item: T) => Math.floor(item.at / SLOT_GROUP_MS);
  const waits = items.filter((item) => item.kind === "wait").sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  const hidden: T[] = [];
  for (const key of new Set(waits.map(slot))) {
    const here = waits.filter((wait) => slot(wait) === key);
    const full = overflow.find((group) => !group.own && Math.floor(group.at / SLOT_GROUP_MS) === key);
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
    if (last?.own && wait.at - last.at < SLOT_GROUP_MS) last.items.push(wait);
    else overflow.push({ id: `more-wait-${wait.id}`, at: wait.at, top: wait.at, items: [wait], own: true });
  }
  // a row of waits takes no card's width: it goes under whatever already stands at its time
  const taken = [
    ...shown.map((item) => ({ from: item.at, to: item.at + Math.max(15, item.durationMinutes) * 60_000 })),
    ...overflow.filter((group) => !group.own).map((group) => ({ from: group.at, to: group.at + SLOT_GROUP_MS })),
  ].sort((a, b) => a.from - b.from);
  for (const marker of overflow.filter((group) => group.own)) {
    for (const span of taken) if (span.from < marker.top + SLOT_GROUP_MS && marker.top < span.to) marker.top = span.to;
    taken.push({ from: marker.top, to: marker.top + SLOT_GROUP_MS });
    taken.sort((a, b) => a.from - b.from);
  }
  return { shown, overflow, layouts: packCalendarCollisions(shown), crowded };
}
