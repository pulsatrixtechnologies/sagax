import { addDays, groupCalendarSlots, packCalendarCollisions, SLOT_GROUP_MS, startOfDay, type CalendarCollisionItem } from "./routine-calendar";

/** `own`: a marker of waits alone, a row of its own at `top`; else the marker of a crowded half hour, beside its card. */
export type CalendarOverflow<T> = { id: string; at: number; top: number; items: T[]; own: boolean };

/**
 * One day's cards. Routines and calls are placed first, as if there were no
 * wait. A wait (#9814) never shares their width: it is drawn where nothing
 * stands, up to `maxColumns` waits side by side, else listed in a "+N".
 */
export function layoutCalendarDay<T extends CalendarCollisionItem & { kind: string }>(items: readonly T[], maxColumns: number) {
  const grouped = groupCalendarSlots(items.filter((item) => item.kind !== "wait"));
  const overflow: CalendarOverflow<T>[] = grouped.overflow.map((group) => ({ ...group, top: group.at, own: false }));
  const crowded = new Set(overflow.map((group) => group.id.slice("more-".length)));
  const shown = [...grouped.shown];
  const slot = (item: T) => Math.floor(item.at / SLOT_GROUP_MS);
  const waits = items.filter((item) => item.kind === "wait").sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  const hidden: T[] = [];
  const end = (item: T) => item.at + Math.max(15, item.durationMinutes) * 60_000;
  // where a routine or a call stands, a wait takes none of its width
  const busy = [
    ...grouped.shown.map((item) => ({ from: item.at, to: end(item) })),
    ...overflow.map((group) => ({ from: group.at, to: group.at + SLOT_GROUP_MS })),
  ];
  for (const wait of waits) {
    const full = overflow.find((group) => Math.floor(group.at / SLOT_GROUP_MS) === slot(wait));
    if (full) { full.items = [...full.items, wait]; continue; }
    const fits = !busy.some((span) => span.from < end(wait) && wait.at < span.to)
      && packCalendarCollisions([...shown, wait]).get(wait.id)!.columns <= maxColumns;
    if (fits) shown.push(wait); else hidden.push(wait);
  }
  // markers closer than a card's height become one
  for (const wait of hidden.sort((a, b) => a.at - b.at)) {
    const last = overflow.at(-1);
    if (last?.own && wait.at - last.at < SLOT_GROUP_MS) last.items.push(wait);
    else overflow.push({ id: `more-wait-${wait.id}`, at: wait.at, top: wait.at, items: [wait], own: true });
  }
  // a row of waits takes no card's width: it goes under whatever already stands at its time
  const taken = [
    ...shown.map((item) => ({ from: item.at, to: end(item) })),
    ...overflow.filter((group) => !group.own).map((group) => ({ from: group.at, to: group.at + SLOT_GROUP_MS })),
  ].sort((a, b) => a.from - b.from);
  for (const marker of overflow.filter((group) => group.own)) {
    for (const span of taken) if (span.from < marker.top + SLOT_GROUP_MS && marker.top < span.to) marker.top = span.to;
    // Near midnight use the last free row above the wait. If even that
    // is taken, the grid can scroll past its last hour.
    const start = startOfDay(marker.at);
    if (marker.top + SLOT_GROUP_MS > addDays(start, 1)) {
      let above = marker.at - SLOT_GROUP_MS;
      for (const span of taken.toReversed()) {
        if (span.from < above + SLOT_GROUP_MS && above < span.to) above = span.from - SLOT_GROUP_MS;
      }
      if (above >= start) marker.top = above;
    }
    taken.push({ from: marker.top, to: marker.top + SLOT_GROUP_MS });
    taken.sort((a, b) => a.from - b.from);
  }
  return { shown, overflow, layouts: packCalendarCollisions(shown), crowded };
}
