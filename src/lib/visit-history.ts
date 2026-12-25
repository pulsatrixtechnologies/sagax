// The places opened in this window, in the order they were visited, with the
// one the person is at: back and forward walk it as a browser's history does.
// A place is a conversation (#8697), or a thread or a page too (#9858,
// src/lib/place-history.ts). Kept in memory for the window's life only.

export interface VisitHistory {
  readonly entries: readonly string[];
  readonly index: number;
}

export const NO_VISITS: VisitHistory = { entries: [], index: -1 };
const MAX_VISITS = 100;

/** Opening `id`: what was ahead is dropped, as in a browser. Opening the
 * entry the person is already on (a back or forward step lands there)
 * changes nothing. */
export function visit(history: VisitHistory, id: string): VisitHistory {
  if (!id || history.entries[history.index] === id) return history;
  const entries = [...history.entries.slice(0, history.index + 1), id].slice(-MAX_VISITS);
  return { entries, index: entries.length - 1 };
}

/** One step back (-1) or forward (1) to the nearest entry that still
 * exists and is another place; null at either end. */
export function stepVisit(
  history: VisitHistory,
  delta: -1 | 1,
  exists: (id: string) => boolean,
): { history: VisitHistory; id: string } | null {
  const current = history.entries[history.index];
  for (let index = history.index + delta; index >= 0 && index < history.entries.length; index += delta) {
    const id = history.entries[index]!;
    if (id !== current && exists(id)) return { history: { entries: history.entries, index }, id };
  }
  return null;
}
