// Data-change events (#8509): a page's data source says "what you read just
// changed", and the pages that declare that source get their data frame
// (shared/page-changed.ts), so their open pages read again in place. No
// model turn and no timer of its own: the event is the trigger. Sources are
// wired one at a time; GitHub first (server/team-board/github-board.ts says
// so when a repository's snapshot changes since its last read).
//
// Debounced per source and topic: a burst of changes sends one announcement,
// the last of them. Nothing is stored; a bus with no subscriber does nothing.
import type { PageDataSource } from "../../shared/page-capabilities.ts";

export interface PageDataChange {
  /** The page data source whose data changed. */
  source: PageDataSource;
  /** What changed within it (a repository), when the source names one. */
  topic?: string;
}

export interface PageDataEvents {
  emit(change: PageDataChange): void;
  /** Called once per debounced change. Returns the unsubscribe. */
  subscribe(handler: (change: PageDataChange) => void): () => void;
}

const DEBOUNCE_MS = 2_000;

export function createPageDataEvents(options: { debounceMs?: number } = {}): PageDataEvents {
  const debounceMs = options.debounceMs ?? DEBOUNCE_MS;
  const handlers = new Set<(change: PageDataChange) => void>();
  const pending = new Map<string, { change: PageDataChange; timer: ReturnType<typeof setTimeout> }>();
  return {
    emit(change) {
      const slot = `${change.source}\u0000${change.topic ?? ""}`;
      const held = pending.get(slot);
      if (held) { held.change = change; return; }
      const entry = { change, timer: setTimeout(() => {
        pending.delete(slot);
        handlers.forEach((handler) => handler(entry.change));
      }, debounceMs) };
      entry.timer.unref?.();
      pending.set(slot, entry);
    },
    subscribe(handler) {
      handlers.add(handler);
      return () => { handlers.delete(handler); };
    },
  };
}
