import type { StatementSync } from "node:sqlite";
import type { WireMessage as Message } from "../../shared/wire.ts";
import { autoPlaceOf } from "../../shared/workspace-line.ts";
import { ContentKeyUnavailable } from "../encryption/content-keys.ts";
import { AUTO_PLACE_ROW, SEALED_UNPROJECTED } from "./message-db-sealed-schema.ts";
import type { StoredRow } from "./stored-row.ts";

/** #11380: a bot snapshot lists every thread, and a start remembers none of
 * them, so each read goes through an index and decodes only a row that names
 * a place, however long the transcript is. */
export function createAutoPlaceCache(
  cached: (sql: string) => StatementSync,
  decodeRow: (row: StoredRow, threadId: string) => Message | null,
) {
  const autoPlaces = new Map<string, ReturnType<typeof autoPlaceOf>>();
  /** Threads read while a newer row still waited for reprojectSealedRows. */
  const unsettled = new Set<string>();

  function readLastAutoPlace(threadId: string) {
    // prepared first: a database replaced under the server clears the cache
    const candidates = cached(`SELECT rowid, id, json, sealed, key_id FROM messages INDEXED BY messages_auto_places WHERE thread_id = ? AND ${AUTO_PLACE_ROW} ORDER BY rowid DESC`);
    const known = autoPlaces.get(threadId);
    if (known !== undefined) return known;
    let place: ReturnType<typeof autoPlaceOf> = null;
    let after = 0;
    for (const row of candidates.iterate(threadId)) {
      let message: Message | null;
      try { message = decodeRow(row as unknown as StoredRow, threadId); }
      catch (error) {
        if (error instanceof ContentKeyUnavailable) return null;
        throw error;
      }
      place = message && autoPlaceOf(message);
      if (place) { after = Number(row.rowid); break; }
    }
    // A sealed row from before the flag may name a later place: say nothing,
    // never a stale place, until the background pass has reached it.
    if (cached(`SELECT 1 FROM messages INDEXED BY messages_sealed_unprojected_v4 WHERE thread_id = ? AND rowid > ? AND kind = 'activity' AND ${SEALED_UNPROJECTED} LIMIT 1`).get(threadId, after)) {
      unsettled.add(threadId);
      return null;
    }
    autoPlaces.set(threadId, place);
    return place;
  }

  return {
    readLastAutoPlace,
    /** The threads read too early that have a place now: their bots are told once. */
    takeSettledAutoPlaces: () => {
      const threads = [...unsettled];
      unsettled.clear();
      return threads.filter((threadId) => readLastAutoPlace(threadId) !== null);
    },
    invalidate: (threadId: string) => autoPlaces.delete(threadId),
    clear: () => { autoPlaces.clear(); unsettled.clear(); },
  };
}
