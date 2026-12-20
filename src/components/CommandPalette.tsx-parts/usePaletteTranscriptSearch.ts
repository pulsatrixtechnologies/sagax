// Transcript search of the ⌘K palette: the debounced /api/search per query
// and the older-messages pages behind the "go on" row (#8745, #8696). Lives
// outside CommandPalette.tsx so the component stays under the 400-line
// function guard (#1383).
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/state/store";
import { appendOlderHits, type SearchHit, type SearchPage } from "@/lib/search-hit";
import type { PaletteScope } from "@/lib/command-palette-open";

/** Transcript hits asked per page, the first one and each older one. */
const HITS_PAGE = 12;

export function usePaletteTranscriptSearch(open: boolean, q: string, scope: PaletteScope) {
  const [messageHits, setMessageHits] = useState<SearchHit[]>([]);
  // where a search of older messages starts; undefined: nothing older is left
  const [older, setOlder] = useState<number | undefined>(undefined);
  const [searching, setSearching] = useState(false);
  // one per query: an answer for an earlier query is dropped
  const searchTicket = useRef(0);

  // Same debounce pattern as the sidebar search: names answer instantly
  // from local state, transcript hits arrive a beat later, and a stale
  // response for an outdated query is dropped.
  useEffect(() => {
    searchTicket.current += 1;
    // the bots search reads names only: no transcript request
    if (!open || !q || scope === "bots") {
      setMessageHits([]);
      setOlder(undefined);
      setSearching(false);
      return;
    }
    // Results for the previous query must not remain clickable while the
    // debounce and request for this query are pending.
    setMessageHits([]);
    setOlder(undefined);
    setSearching(true);
    let alive = true;
    const timer = setTimeout(() => {
      api(`/api/search?q=${encodeURIComponent(q)}&limit=${HITS_PAGE}`)
        .then((result: SearchPage) => {
          if (!alive) return;
          setMessageHits(result.hits ?? []);
          setOlder(result.older);
        })
        .catch(() => alive && setMessageHits([]))
        .finally(() => alive && setSearching(false));
    }, 150);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [open, q, scope]);

  // The next page of the same search, from the oldest row shown. No floor
  // on the date and no ceiling on the count: it ends when the server says
  // nothing older is left. A failure keeps the row, to try again.
  const searchOlder = useCallback(() => {
    if (older === undefined || searching) return;
    const ticket = searchTicket.current;
    const before = older;
    setSearching(true);
    api(`/api/search?q=${encodeURIComponent(q)}&limit=${HITS_PAGE}&before=${before}`)
      .then((result: SearchPage) => {
        if (ticket !== searchTicket.current) return;
        const next = appendOlderHits(messageHits, result, before);
        setMessageHits(next.hits);
        setOlder(next.older);
      })
      .catch(() => undefined)
      .finally(() => ticket === searchTicket.current && setSearching(false));
  }, [messageHits, older, q, searching]);

  return { messageHits, older, searching, searchOlder };
}