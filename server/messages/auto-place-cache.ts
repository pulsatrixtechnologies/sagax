import type { StatementSync } from "node:sqlite";
import type { WireMessage as Message } from "../../shared/wire.ts";
import { autoPlaceOf } from "../../shared/workspace-line.ts";
import { ContentKeyUnavailable } from "../encryption/content-keys.ts";
import type { StoredRow } from "./stored-row.ts";

export function createAutoPlaceCache(
  cached: (sql: string) => StatementSync,
  decodeRow: (row: StoredRow, threadId: string) => Message | null,
) {
  // A bot snapshot lists many threads. Walk only activity rows, newest first,
  // and retain just the answer until the transcript changes.
  const autoPlaces = new Map<string, ReturnType<typeof autoPlaceOf>>();

  function readLastAutoPlace(threadId: string) {
    const statement = cached("SELECT id, json, sealed, key_id FROM messages WHERE thread_id = ? AND kind = 'activity' ORDER BY rowid DESC");
    const known = autoPlaces.get(threadId);
    if (known !== undefined) return known;
    for (const row of statement.iterate(threadId)) {
      let message: Message | null;
      try { message = decodeRow(row as unknown as StoredRow, threadId); }
      catch (error) {
        if (error instanceof ContentKeyUnavailable) return null;
        throw error;
      }
      const place = message && autoPlaceOf(message);
      if (place) {
        autoPlaces.set(threadId, place);
        return place;
      }
    }
    autoPlaces.set(threadId, null);
    return null;
  }

  return {
    readLastAutoPlace,
    invalidate: (threadId: string) => autoPlaces.delete(threadId),
    clear: () => autoPlaces.clear(),
  };
}
