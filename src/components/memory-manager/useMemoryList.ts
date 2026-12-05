// The Notes list's state, whichever page draws it (moved out of MemoryNotesList.tsx for My profile, #6183): the
// named view, the search with its operators, the filters and their facets, the order, the ticked rows, and the
// drag of a Perspicax folder in Manual order. Tools > Memory draws it as a card with its own toolbar
// (MemoryNotesList.tsx); My profile puts the search and the filters in the page's toolbar (MemoryProfileNotes.tsx).
import { useEffect, useMemo, useState, type DragEvent } from "react";

import {
  applyFilters,
  applyListView,
  facetCounts,
  filterCount,
  matchesQuery,
  NO_FILTERS,
  parseMemoryQuery,
  sortPageRows,
  type ListFilters,
  type ListSort,
  type ListView,
  type PageRow,
  type PageTier,
} from "@/lib/memory-page";

/** Each navigation to a search can reapply it after the person edits the field, even for the same text. */
export type MemorySearchRequest = { query: string };

export function useMemoryList({ rows, archived, tiers, bodies, fixedView, canSelect, initialQuery, onReorder }: {
  /** The place's notes, before the view, the search and the filters. */
  rows: PageRow[];
  /** Archived Perspicax notes (the views All and Archived). */
  archived: PageRow[];
  tiers: PageTier[];
  bodies: Record<string, string>;
  /** Trash and Archived: their rows only, no named view. */
  fixedView?: boolean;
  canSelect: (entry: PageRow) => boolean;
  initialQuery?: MemorySearchRequest;
  /** A Perspicax folder in Manual order: the new order of its notes (their ids), by dragging. */
  onReorder?: (ids: string[]) => Promise<void>;
}) {
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [overKey, setOverKey] = useState<string | null>(null);
  const [view, setView] = useState<ListView>("active");
  const [query, setQuery] = useState(initialQuery?.query ?? "");
  const [filters, setFilters] = useState<ListFilters>(NO_FILTERS);
  const [sort, setSort] = useState<ListSort>("updated");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  useEffect(() => { if (initialQuery) setQuery(initialQuery.query); }, [initialQuery]);

  const now = Date.now();
  const tierName = useMemo(() => new Map(tiers.map((tier) => [tier.key, tier.name])), [tiers]);
  const tierColor = useMemo(() => new Map(tiers.map((tier) => [tier.key, tier.color])), [tiers]);
  const inView = useMemo(() => (fixedView ? rows : applyListView(rows, view, archived, now)), [rows, view, archived, fixedView, now]);
  const parsed = useMemo(() => parseMemoryQuery(query), [query]);
  const shown = useMemo(() => {
    const searched = inView.filter((entry) => matchesQuery(entry, parsed, tierName.get(entry.tier) ?? "", bodies[entry.key]));
    return sortPageRows(applyFilters(searched, filters, now), sort);
  }, [inView, parsed, tierName, bodies, filters, sort, now]);
  const visibleKeys = useMemo(() => new Set(shown.map((entry) => entry.key)), [shown]);
  const selected = shown.filter((entry) => picked.has(entry.key));
  const selectable = shown.filter(canSelect);
  const allOn = selectable.length > 0 && selectable.every((entry) => picked.has(entry.key));
  useEffect(() => {
    setPicked((current) => {
      const next = new Set([...current].filter((key) => visibleKeys.has(key)));
      return next.size === current.size ? current : next;
    });
  }, [visibleKeys]);

  const tierFacet = facetCounts(inView, (entry) => [entry.tier]);
  const tagFacet = facetCounts(inView, (entry) => entry.row.tags ?? []).slice(0, 24);
  const authorFacet = facetCounts(inView, (entry) => (entry.row.author ? [entry.row.author] : []));
  const active = filterCount(filters);
  const toggleIn = (field: "tiers" | "tags" | "authors", value: string) => setFilters((current) => ({
    ...current,
    [field]: current[field].includes(value) ? current[field].filter((entry) => entry !== value) : [...current[field], value],
  }));

  const toggle = (key: string) => setPicked((current) => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  });
  const toggleAll = () => setPicked(allOn ? new Set() : new Set(selectable.map((entry) => entry.key)));
  const clearPicked = () => setPicked(new Set());
  const keys = selected.map((entry) => entry.key);
  // The console's rule: Manual order, one Perspicax folder, nothing archived, more than one note.
  const canReorder = Boolean(onReorder) && sort === "manual" && shown.length > 1 && !query.trim() && active === 0
    && shown.every((entry) => entry.source.kind === "perspicax" && !entry.row.archived && entry.row.scope === shown[0]!.row.scope && entry.row.folder === shown[0]!.row.folder);
  const dropOn = (target: string) => {
    if (!dragKey || dragKey === target || !onReorder) return;
    const moving = shown.find((entry) => entry.key === dragKey);
    if (!moving) return;
    const rest = shown.filter((entry) => entry.key !== dragKey);
    const at = rest.findIndex((entry) => entry.key === target);
    rest.splice(at < 0 ? rest.length : at, 0, moving);
    void onReorder(rest.map((entry) => entry.row.id));
  };
  /** A row's drag handlers while the list can be reordered; nothing otherwise. */
  const dragProps = (entry: PageRow) => (canReorder ? {
    draggable: true,
    onDragStart: (event: DragEvent<HTMLElement>) => { setDragKey(entry.key); event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", entry.row.title); },
    onDragOver: (event: DragEvent<HTMLElement>) => { event.preventDefault(); setOverKey(entry.key); },
    onDrop: (event: DragEvent<HTMLElement>) => { event.preventDefault(); dropOn(entry.key); setDragKey(null); setOverKey(null); },
    onDragEnd: () => { setDragKey(null); setOverKey(null); },
  } : { draggable: false });

  return {
    view, setView, query, setQuery, filters, setFilters, sort, setSort, picked, now, tierName, tierColor, inView, shown,
    selected, selectable, allOn, tierFacet, tagFacet, authorFacet, active, toggleIn, toggle, toggleAll, clearPicked, keys,
    canReorder, dragKey, overKey, dragProps,
  };
}

export type MemoryListState = ReturnType<typeof useMemoryList>;
