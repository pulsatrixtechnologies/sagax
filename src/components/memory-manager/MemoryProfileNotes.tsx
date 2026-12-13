// Memory in My profile (#6183): the Notes list of the place shown, the approved mock-up's (version 12). The page's
// toolbar holds the search (its operators are today's: tag:, folder:, author:, tier:, has:) and, under "⋯", the named
// view, the filters, the order and Clear the filters. Then the proposals banner while some wait, one card of rows
// (MemoryProfileRow.tsx) and a grey line with the count. The bulk bar shows at the card's top on the first tick and
// offers what the selection allows: Select all, Move, Add to collection, Approve and Deny, Restore, Delete. The
// list's state is the one Tools > Memory uses (useMemoryList.ts).
import type { KeyboardEvent } from "react";
import { Check, CircleCheck, FolderInput, Plus, RotateCcw, Trash2, X } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { canDecideRow, LIST_VIEWS, NO_FILTERS, type ListSort, type ListView, type PageRow } from "@/lib/memory-page";
import { PAGE_PRIMARY_SMALL_BUTTON, PAGE_SELECT, PageBody, PageEmpty, PageMenuField, PageMenuItem, PageSearch } from "../content-page";
import { PROFILE_CARD_ROWS } from "../profile-card";
import { listViewLabels, MemoryChangedSelect, MemoryListFacets } from "./MemoryListFilters";
import { MemoryProfileHeader } from "./MemoryProfileHeader";
import { CollectionPicker, MEMORY_QUIET_BUTTON, MemoryProfileRow } from "./MemoryProfileRow";
import { teamPublishable } from "./memory-manager-helpers";
import { noteLocation } from "./memory-note-parts";
import type { MemoryManagerState } from "./useMemoryManagerState";
import { useMemoryList, type MemoryListState } from "./useMemoryList";

const BULK_BUTTON = cn(MEMORY_QUIET_BUTTON, "h-8");

/** The search's data attribute and its tooltip (the operators), which PageSearch puts on the field itself. */
const searchField = (hint: string) => ({ "data-memory-search": "", title: hint }) as { "data-memory-search": string };

function ListFilters({ list, fixedView, archived }: { list: MemoryListState; fixedView: boolean; archived: number }) {
  const viewLabel = listViewLabels();
  return (
    <>
      {!fixedView && (
        <PageMenuField label={t("memoryManager.view.label")}>
          <select value={list.view} onChange={(event) => list.setView(event.target.value as ListView)} className={PAGE_SELECT} data-memory-list-view="">
            {LIST_VIEWS.filter((entry) => entry !== "archived" || archived > 0 || list.view === "archived").map((entry) => <option key={entry} value={entry}>{viewLabel[entry]}</option>)}
          </select>
        </PageMenuField>
      )}
      <div className="grid grid-cols-2">
        <PageMenuField label={t("memoryManager.filter.changed")}>
          <MemoryChangedSelect list={list} className={PAGE_SELECT} />
        </PageMenuField>
        <PageMenuField label={t("memoryManager.sort")}>
          <select value={list.sort} onChange={(event) => list.setSort(event.target.value as ListSort)} className={PAGE_SELECT} data-memory-list-sort="">
            <option value="updated">{t("memoryManager.sort.updated")}</option>
            <option value="title">{t("memoryManager.sort.title")}</option>
            <option value="manual">{t("memoryManager.sort.manual")}</option>
          </select>
        </PageMenuField>
      </div>
      <MemoryListFacets list={list} compact />
    </>
  );
}

function BulkBar({ memory, list, restorable }: { memory: MemoryManagerState; list: MemoryListState; restorable: boolean }) {
  const { place, busy, collections, startMove, collect, decideKeys, restoreKeys, deleteKeys } = memory;
  const { selected, keys, allOn, toggleAll, clearPicked } = list;
  const movable = !restorable && place.kind !== "review" && selected.every((entry) => entry.source.kind === "perspicax");
  const decidable = selected.every(canDecideRow);
  const editable = collections.filter((entry) => entry.may_edit);
  return (
    <div className="flex flex-wrap items-center gap-2 bg-ink/[0.06] px-4 py-2.5 text-[14px] leading-5 text-ink" role="toolbar" aria-label={t("memoryManager.bulkBar")} data-memory-bulk="">
      <strong className="font-medium">{t("memoryManager.selected", { count: selected.length })}</strong>
      {!allOn && <button type="button" className={BULK_BUTTON} onClick={toggleAll} title={t("memoryManager.selectAll")} data-memory-select-all="">{t("memoryManager.profile.selectAll")}</button>}
      <span className="flex-1" />
      {movable && (
        <button type="button" className={BULK_BUTTON} onClick={() => startMove(keys)} data-memory-bulk-move="">
          <FolderInput size={14} aria-hidden="true" />{t("memoryManager.move")}
        </button>
      )}
      {movable && editable.length > 0 && <CollectionPicker collections={editable} onPick={(id) => void collect(keys, id)} className={BULK_BUTTON} data-memory-bulk-collection="" />}
      {decidable && (
        <>
          <button type="button" className={BULK_BUTTON} onClick={() => { void decideKeys(keys, "approve"); clearPicked(); }} disabled={busy} data-memory-bulk-approve="">
            <Check size={14} aria-hidden="true" />{t("memoryManager.reviewApprove")}
          </button>
          <button type="button" className={BULK_BUTTON} onClick={() => { void decideKeys(keys, "deny"); clearPicked(); }} disabled={busy} data-memory-bulk-deny="">
            <X size={14} aria-hidden="true" />{t("memoryManager.reviewDeny")}
          </button>
        </>
      )}
      {restorable && (
        <button type="button" className={BULK_BUTTON} onClick={() => void restoreKeys(keys)} disabled={busy} data-memory-bulk-restore="">
          <RotateCcw size={14} aria-hidden="true" />{t("memoryManager.restore")}
        </button>
      )}
      {!restorable && (
        <button type="button" className={cn(BULK_BUTTON, "text-danger")} onClick={() => void deleteKeys(keys)} disabled={busy} data-memory-bulk-delete="">
          <Trash2 size={14} aria-hidden="true" />{t("memoryManager.delete")}
        </button>
      )}
      <button type="button" className={cn(BULK_BUTTON, "w-8 justify-center px-0")} onClick={clearPicked} aria-label={t("memoryManager.bulkClear")} title={t("memoryManager.bulkClear")} data-memory-bulk-clear="">
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
}

export function MemoryProfileNotes({ memory, onNewCollection }: { memory: MemoryManagerState; onNewCollection?: () => void }) {
  const {
    place, placeRows, archivedRows, tiers, bodies, listQuery, busy, loading, pins, collections, counts, sources, pxReason, pxTiers, pxTrashRows, targets, listLine, scoped,
    reorder, openNote, togglePin, startMove, collect, deleteKeys, restoreKeys, decideKeys, emptyTrash, goPlace, startCreate, setMapFocus, setView,
  } = memory;
  // Trash and Archived: their rows only, ticked to be restored.
  const restorable = place.kind === "archived" || place.kind === "trash";
  const canSelect = (entry: PageRow) => (place.kind === "trash" ? entry.row.status !== "locked" : place.kind === "archived" ? true : entry.row.status === "proposed" ? canDecideRow(entry) : entry.source.mayWrite);
  const list = useMemoryList({
    rows: placeRows,
    archived: restorable ? [] : archivedRows.filter((entry) => place.kind === "all" || placeRows.some((row) => row.tier === entry.tier)),
    tiers,
    bodies,
    fixedView: restorable,
    canSelect,
    initialQuery: listQuery,
    onReorder: place.kind === "folder" && place.folder.startsWith("px:") ? reorder : undefined,
  });
  const { shown, inView, query, setQuery, active, picked, selected, tierName, tierColor, now, canReorder } = list;
  const editable = collections.filter((entry) => entry.may_edit);
  const listHint = shown.length === 1
    ? t(restorable ? "memoryManager.profile.listHintFixedOne" : "memoryManager.profile.listHintOne")
    : t(restorable ? "memoryManager.listHintFixed" : "memoryManager.profile.listHint", { n: shown.length });
  const filtered = Boolean(query.trim()) || active > 0;
  const emptyText = place.kind === "trash" ? t("memoryManager.trashEmpty") : place.kind === "pinned" ? t("memoryManager.pinnedEmpty") : t("memoryManager.emptyView");
  const canEmptyTrash = place.kind === "trash" && pxTrashRows.some((entry) => entry.row.status !== "locked");
  const noSources = sources !== null && sources.length === 0;

  const actionsOf = (entry: PageRow) => {
    const row = entry.row;
    const decide = row.status === "proposed" && canDecideRow(entry);
    if (row.archived) return { onOpen: () => {}, onRestore: canSelect(entry) ? () => void restoreKeys([entry.key]) : undefined };
    if (decide) return { onOpen: () => void openNote(entry), onDecide: (decision: "approve" | "deny") => void decideKeys([entry.key], decision) };
    const writable = entry.source.mayWrite !== false && !row.reviewId;
    const px = entry.source.kind === "perspicax";
    return {
      onOpen: () => void openNote(entry),
      onEdit: writable ? () => void openNote(entry, true) : undefined,
      onPin: () => togglePin(entry.key),
      onMove: (px && writable) || teamPublishable(entry, pxTiers) ? () => startMove([entry.key]) : undefined,
      onCollect: px && row.scope ? (collection: string) => void collect([entry.key], collection) : undefined,
      onShowOnMap: () => { setMapFocus(entry.key); setView("map"); },
      onDelete: writable ? () => void deleteKeys([entry.key]) : undefined,
    };
  };

  // Escape in the search clears it first (as today); the frame takes the next one
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape" || event.defaultPrevented || !query || !(event.target as HTMLElement).matches("[data-memory-search]")) return;
    event.preventDefault();
    setQuery("");
  };

  return (
    <div className="contents" onKeyDown={onKeyDown}>
      <MemoryProfileHeader
        memory={memory}
        onNewCollection={onNewCollection}
        search={<PageSearch value={query} onChange={setQuery} placeholder={t("memoryManager.search")} label={t("memoryManager.search")} {...searchField(t("memoryManager.searchPlaceholder"))} />}
        badge={active}
        onClearFilters={active > 0 ? () => list.setFilters(NO_FILTERS) : undefined}
        filters={<ListFilters list={list} fixedView={restorable} archived={archivedRows.length} />}
        extra={canEmptyTrash ? (close) => <PageMenuItem icon={Trash2} danger onClick={() => { close(); void emptyTrash(); }} data-memory-trash-empty="">{t("memoryManager.emptyTrash")}</PageMenuItem> : undefined}
      />
      <PageBody data-memory-list="" data-memory-nav-view={place.kind}>
        {counts.review > 0 && place.kind !== "review" && (
          <div className="flex flex-wrap items-center gap-3 rounded-[14px] bg-warning/[0.12] px-4 py-3" data-memory-proposals="">
            <CircleCheck size={16} className="shrink-0 text-warning" aria-hidden="true" />
            <div className="min-w-[180px] flex-1">
              <strong className="block text-[14px] font-medium leading-5 text-ink">{counts.review === 1 ? t("memoryManager.profile.proposalsOne") : t("memoryManager.profile.proposals", { count: counts.review })}</strong>
              <p className="text-[13px] leading-[18px] text-ink-secondary">{t("memoryManager.profile.proposalsHint")}</p>
            </div>
            <button type="button" className={PAGE_PRIMARY_SMALL_BUTTON} onClick={() => goPlace({ kind: "review" }, true)} data-memory-proposals-review="">{t("memoryManager.nav.review")}</button>
          </div>
        )}
        {scoped && <p className="mx-1 text-[13px] leading-[18px] text-ink-secondary" data-memory-list-line="">{listLine}</p>}
        {shown.length > 0 && (
          <div className={PROFILE_CARD_ROWS}>
            {selected.length > 0 && <BulkBar memory={memory} list={list} restorable={restorable} />}
            <div role="list" className="flex flex-col [&>:where(:not(:first-child))]:border-t [&>:where(:not(:first-child))]:border-hairline/50" data-memory-rows="">
              {shown.map((entry) => (
                <MemoryProfileRow
                  key={entry.key}
                  entry={entry}
                  place={noteLocation(tierName.get(entry.tier), entry.folderPath)}
                  color={tierColor.get(entry.tier) ?? "var(--color-ink-tertiary)"}
                  pinned={pins.includes(entry.key)}
                  picked={picked.has(entry.key)}
                  selectable={canSelect(entry)}
                  busy={busy}
                  reorder={canReorder}
                  dragging={list.dragKey === entry.key}
                  dropTarget={canReorder && list.overKey === entry.key && list.dragKey !== entry.key}
                  dragProps={list.dragProps(entry)}
                  collections={editable}
                  now={now}
                  onToggle={() => list.toggle(entry.key)}
                  actions={actionsOf(entry)}
                />
              ))}
            </div>
          </div>
        )}
        {shown.length === 0 && (noSources ? (
          <PageEmpty title={t("memoryManager.emptySources")}>
            {pxReason === "link" ? t("memoryManager.pxLinkHint") : pxReason === "sign_in" ? t("memoryManager.pxSignInHint") : null}
          </PageEmpty>
        ) : (
          <div data-memory-list-empty="">
            <PageEmpty
              title={loading ? t("memoryManager.loading") : filtered ? t("memoryManager.listNone") : emptyText}
              action={loading ? undefined : filtered
                ? <button type="button" className={MEMORY_QUIET_BUTTON} onClick={() => { setQuery(""); list.setFilters(NO_FILTERS); }}>{query.trim() ? t("memoryManager.clearSearch") : t("memoryManager.filter.clear")}</button>
                : !restorable && place.kind !== "pinned" && place.kind !== "review" && targets.length > 0
                  ? <button type="button" className={PAGE_PRIMARY_SMALL_BUTTON} onClick={() => startCreate()} data-memory-empty-new=""><Plus size={13} aria-hidden="true" />{t("memoryManager.newNote")}</button>
                  : undefined}
            >{null}</PageEmpty>
          </div>
        ))}
        {shown.length > 0 && (
          <p className="mx-1 flex flex-wrap items-center gap-x-2 text-[12px] leading-4 text-ink-tertiary" data-memory-list-hint="">
            <span>{listHint}</span>
            {shown.length !== inView.length && <span className="tabular-nums" data-memory-list-count="">{t("memoryManager.countOf", { n: shown.length, total: inView.length })}</span>}
            {canReorder && <span data-memory-reorder-hint="">{t("memoryManager.reorderHint")}</span>}
            {query.trim() && <button type="button" className="text-ink-secondary hover:text-ink hover:underline" onClick={() => setQuery("")}>{t("memoryManager.clearSearch")}</button>}
          </p>
        )}
      </PageBody>
    </div>
  );
}
