import { useMemoryManagerState } from "./useMemoryManagerState";
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { Brain, CircleCheck, FileText, FolderInput, Gauge, Network, Plus, RefreshCw, Tag, Trash2, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useStore } from "@/state/store";
import { canDecideRow } from "@/lib/memory-page";
import { useCaptionChrome } from "../DesktopCapabilities";
import { usePageHost } from "../page-host";
import { PAGE_ACTION_BUTTON, PAGE_HEADER_BUTTON, PAGE_MENU, PAGE_MENU_ITEM, PageHeader, PageSegment, PageTopStrip, useDismissMenus } from "../content-page";
import { MENU_FIT_ROW } from "../menu-look";
import { fetchCollections, MemoryCollections } from "./MemoryCollections";
import { MemoryMapView } from "./MemoryMapView";
import { MemoryNotesList } from "./MemoryNotesList";
import { MemoryQualityView } from "./MemoryQualityView";
import { RightRailStrip, useRightRailOpen } from "@/components/RightRail";
import { MemorySidebar } from "./MemorySidebar";
import { MemoryTagsView } from "./MemoryTagsView";
import { MemoryManagerReading } from "./MemoryManagerReading";
import { MemoryNotices } from "./memory-ui";

// Tools > Memory: a full page of the main column (Automations / Team map
// family), shaped like the Perspicax console's Memory (1.9.20, JC
// 2026-11-02: "la page des mémoires devrait être presque identique"). The
// header row is Automations' (content-page.tsx) with the views under the
// title: Notes | Map | Tags | Quality, "+ New note" and the ⋯ menu on the
// right. Notes puts the console's explorer in the page's RIGHT rail, the
// same piece as Automations' calendar rail (RightRail.tsx, JC 2026-11-03),
// and the list to its left (MemoryNotesList.tsx); a note, its preview or its
// page (MemoryNoteView.tsx), takes the list's place in the content, left of
// the rail, which stays usable. Every source shows: each bot's memory (a folder of
// My memory with its Topics and Logs), the team sections (General and its
// built-in groups as folders) and, on a Perspicax organization server, the
// Perspicax tiers. Every number is one Sagax reads; nothing is made up.

export { memoryScopeKey, readMemoryScope, writeMemoryScope } from "./memory-manager-scope";

/** Full-page Memory (main column). */
export function MemoryManagerPanel() {
  const { dispatch } = useStore();
  const { dragProps, noDragStyle, controlsShiftStyle } = useCaptionChrome();
  const close = useCallback(() => dispatch({ type: "toggleMemoryManager", open: false }), [dispatch]);
  // #4420, #4470: opened from the bot's profile page, Memory is drawn in
  // that page's modal: no window strip, and its own close closes the modal.
  const host = usePageHost();
  const [explorerOpen, setExplorerOpen] = useRightRailOpen();
  const memory = useMemoryManagerState({ onSwitcher: () => setExplorerOpen(true) });
  const {
    mac, view, setView, place, screen, setScreen, bodies, vocabulary, note, setNote, noteEntry, busy, error, notice, setNotice,
    pins, createTarget, setCreateTarget, createFolder, setCreateFolder, createTitle, setCreateTitle, newFolder,
    moveTopic, setMoveTopic, moveScope, setMoveScope, renaming, setRenaming, setSwitcherOpen, listQuery, setListQuery,
    mapFocus, setMapFocus, preview, setPreview, collections, setCollections, importOpen, setImportOpen, setCollectionItems,
    openCollection, setOpenCollection, refresh,
    pxSource, pxTiers, botSources, meTier, tiers, tierByKey, factsByBot, rowByKey, archivedRows, pxTrashRows, trashRows, counts, placeRows,
    goPlace, openPreview, previewKey, openNote, openKey, togglePin, saveNote,
    deleteKeys, decideKeys, restoreKeys, emptyTrash, targets, defaultTarget, startCreate, createNote, startMove,
    runMove, reorder, collect,
    lists, tidy, explorerTiers, switcher, explorerLoading, explorerFooter,
    listTitle, listLine, templates, fromTemplate, canNewHere, noteTier, noteLinks, previewLinks,
    scoped, scopeRows, scopeTiers, stats, scopeJournal, scopeReview, quality, active, writes, scopeLabel,
    importDestinations, importWriters, loading, createTargetRow,
  } = memory;
  const listScrollRef = useRef<HTMLDivElement | null>(null);
  const listScrollTop = useRef(0);
  const menuRef = useRef<HTMLDetailsElement | null>(null);
  useDismissMenus([menuRef]);

  useEffect(() => {
    if (!preview) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape" && !event.defaultPrevented) setPreview(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [preview, setPreview]);
  const readingPage = screen.kind === "note" && !preview;
  useEffect(() => {
    if (!readingPage) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      setScreen({ kind: "list" });
      setNote(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [readingPage, setScreen, setNote]);
  const listShown = screen.kind === "list" && !preview;
  useLayoutEffect(() => {
    if (listShown && listScrollRef.current) listScrollRef.current.scrollTop = listScrollTop.current;
  }, [listShown]);


  // ---- render ----------------------------------------------------------------------------

  // the host page is the <main>: hosted, this page is a section of it
  const Shell = host ? "section" : "main";

  const viewOptions = [
    { value: "notes" as const, label: t("memoryManager.viewNotes"), icon: FileText },
    { value: "map" as const, label: t("memoryManager.viewMap"), icon: Network },
    { value: "tags" as const, label: t("memoryManager.viewTags"), icon: Tag },
    { value: "quality" as const, label: t("memoryManager.viewQuality"), icon: Gauge },
  ];

  return (
    <Shell className="flex h-full min-w-0 flex-1 flex-col overflow-hidden bg-app text-ink" data-memory-manager-page="" data-memory-manager-panel="" data-memory-manager-presentation={host ? "modal" : undefined} aria-label={host ? t("memoryManager.title") : undefined}>
      {!host && <PageTopStrip />}
      <PageHeader
        name="memory"
        icon={Brain}
        title={t("memoryManager.title")}
        section={scoped ? scopeLabel : null}
        onRoot={() => goPlace({ kind: "all" })}
        count={counts.all === 1 ? t("memoryManager.noteCountOne") : t("memoryManager.noteCount", { count: counts.all })}
        subtitle={t("memoryManager.subtitle")}
        {...dragProps}
        topbar
        style={dragProps.style}
        actionsStyle={{ ...noDragStyle, ...controlsShiftStyle }}
        actions={<>
          {targets.length > 0 && (
            <button type="button" data-memory-create="" className={PAGE_ACTION_BUTTON} onClick={() => startCreate()} title={t("memoryManager.newNote")}>
              <Plus size={15} aria-hidden="true" /><span className="@max-[30rem]/page-header:sr-only">{t("memoryManager.newNote")}</span>
            </button>
          )}
          <details ref={menuRef} className="relative" data-memory-menu="">
            <summary aria-label={t("memoryManager.more")} title={t("memoryManager.more")} className={PAGE_HEADER_BUTTON}>
              <span aria-hidden="true" className="text-[16px] leading-none">⋯</span>
            </summary>
            <div role="menu" className={cn(PAGE_MENU, MENU_FIT_ROW)}>
              <button type="button" role="menuitem" className={PAGE_MENU_ITEM} onClick={() => { menuRef.current?.removeAttribute("open"); refresh(); }} data-memory-refresh="">
                <RefreshCw size={16} />{t("memoryManager.refresh")}
              </button>
              <button type="button" role="menuitem" className={PAGE_MENU_ITEM} onClick={() => { menuRef.current?.removeAttribute("open"); goPlace({ kind: "review" }, true); }}>
                <CircleCheck size={16} />{t("memoryManager.proposals")}
                {counts.review > 0 && <span className="ml-auto rounded-full bg-raised px-1.5 text-[11px] text-ink-secondary">{counts.review}</span>}
              </button>
              {importDestinations.length > 0 && (
                <button type="button" role="menuitem" className={PAGE_MENU_ITEM} onClick={() => { menuRef.current?.removeAttribute("open"); setImportOpen(true); }} data-memory-import-open="">
                  <FolderInput size={16} />{t("memoryManager.import.open")}
                </button>
              )}
              {(pxSource || trashRows.length > 0) && (
                <button type="button" role="menuitem" className={PAGE_MENU_ITEM} onClick={() => { menuRef.current?.removeAttribute("open"); goPlace({ kind: "trash" }, true); }}>
                  <Trash2 size={16} />{t("memoryManager.nav.trash")}
                </button>
              )}
            </div>
          </details>
          <button type="button" aria-label={t("memoryManager.close")} title={t("memoryManager.close")} className={PAGE_HEADER_BUTTON} onClick={host?.onClose ?? close}>
            <X size={16} />
          </button>
        </>}
        primaryStyle={noDragStyle}
        primary={<>
              <div className="flex" data-memory-views="">
                <PageSegment label={t("memoryManager.viewLabel")} value={view} onChange={(next) => { setView(next); if (next !== "map") setMapFocus(null); }} options={viewOptions} />
              </div>
              {scoped && (
                <span className="inline-flex h-7 min-w-0 max-w-full items-center gap-1 rounded-full border border-hairline/60 bg-raised pl-2.5 pr-1 text-[12.5px] text-ink" data-memory-scope-chip="">
                  <span className="truncate">{t("memoryManager.scope", { scope: scopeLabel })}</span>
                  <button type="button" aria-label={t("memoryManager.scopeClear")} title={t("memoryManager.scopeClear")} className="grid size-5 shrink-0 place-items-center rounded-full text-ink-secondary hover:bg-hover hover:text-ink" onClick={() => goPlace({ kind: "all" })} data-memory-scope-clear="">
                    <X size={12} aria-hidden="true" />
                  </button>
                </span>
              )}
        </>}
        below={<MemoryNotices error={error} notice={notice} onDismiss={() => setNotice(null)} style={noDragStyle} />}
      />

      <div data-memory-row="" className="relative flex min-h-0 min-w-0 flex-1">
        <div className="content-card-body flex min-h-0 min-w-0 flex-1">
          <section className="flex min-h-0 min-w-0 flex-1 flex-col" data-memory-content="">
            {view === "map" && (
              <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col", preview && "hidden")} data-memory-map-view="">
                <MemoryMapView rows={scopeRows} tiers={scopeTiers} bodies={bodies} review={scopeReview} focusKey={mapFocus} onOpen={previewKey} onOpenNote={(key) => openKey(key)} onNew={targets.length ? () => startCreate() : undefined} />
              </div>
            )}
            {view === "tags" && (
              <div className="min-h-0 flex-1 overflow-y-auto">
                <MemoryTagsView stats={stats} vocabulary={vocabulary} onTag={(tag) => { goPlace(place, true); setListQuery(`tag:${/\s/.test(tag) ? `"${tag}"` : tag}`); }} />
              </div>
            )}
            {view === "quality" && (
              <div className="min-h-0 flex-1 overflow-y-auto">
                <MemoryQualityView
                  stats={quality}
                  tiers={scopeTiers}
                  active={active}
                  writes={writes}
                  journal={scopeJournal}
                  botName={(botId) => botSources.find((source) => source.botId === botId)?.name ?? ""}
                  onOpenPath={(botId, path) => openKey(`bot:${botId}|${path}`)}
                />
              </div>
            )}
            {view === "notes" && (
              // The list stays mounted while a note is read, so Back finds it as it was.
              <div ref={listScrollRef} onScroll={(event) => { listScrollTop.current = event.currentTarget.scrollTop; }} className={cn("min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5", (screen.kind !== "list" || preview) && "hidden")} data-memory-list-scroll="">
                {place.kind === "collections" && (
                  <div data-memory-nav-view="collections">
                    <MemoryCollections
                      openId={openCollection?.id}
                      onOpenNote={(scope, id) => previewKey(`perspicax|${scope}/${id}`)}
                      onChanged={() => void fetchCollections().then(setCollections).catch(() => undefined)}
                      onSelect={(picked) => {
                        setOpenCollection(picked ? { id: picked.id, title: picked.title } : null);
                        if (picked) setCollectionItems((current) => ({ ...current, [picked.id]: picked.items }));
                      }}
                    />
                  </div>
                )}
                {place.kind !== "collections" && (
                  <div data-memory-nav-view={place.kind} data-memory-browse={place.kind === "folder" || place.kind === "tier" ? "" : undefined}>
                    <MemoryNotesList
                      key={JSON.stringify(place)}
                      title={listTitle}
                      line={listLine}
                      rows={placeRows}
                      archived={place.kind === "archived" || place.kind === "trash" ? [] : archivedRows.filter((entry) => place.kind === "all" || placeRows.some((row) => row.tier === entry.tier))}
                      tiers={tiers}
                      bodies={bodies}
                      fixedView={place.kind === "archived" || place.kind === "trash"}
                      canSelect={(entry) => (place.kind === "trash" ? entry.row.status !== "locked" : place.kind === "archived" ? true : place.kind === "review" ? canDecideRow(entry) : entry.source.mayWrite)}
                      canDecide={place.kind === "review" ? canDecideRow : undefined}
                      onDecide={place.kind === "review" ? (keys, decision) => void decideKeys(keys, decision) : undefined}
                      emptyText={loading ? t("memoryManager.loading") : place.kind === "trash" ? t("memoryManager.trashEmpty") : place.kind === "pinned" ? t("memoryManager.pinnedEmpty") : t("memoryManager.emptyView")}
                      onOpen={(entry) => { if (!entry.row.archived) void openPreview(entry); }}
                      onEdit={(entry) => void openNote(entry, true)}
                      onNewHere={canNewHere ? () => { const { target, folder } = defaultTarget(); startCreate(target, folder); } : undefined}
                      templates={templates}
                      onFromTemplate={canNewHere ? (template) => void fromTemplate(template) : undefined}
                      onDelete={place.kind === "archived" || place.kind === "trash" ? undefined : (keys) => void deleteKeys(keys)}
                      onMove={place.kind === "archived" || place.kind === "trash" || place.kind === "review" ? undefined : startMove}
                      onRestore={place.kind === "archived" || place.kind === "trash" ? (keys) => void restoreKeys(keys) : undefined}
                      headExtra={place.kind === "trash" && pxTrashRows.some((entry) => entry.row.status !== "locked") ? (
                        <button type="button" className="inline-flex h-8 items-center gap-1.5 rounded-full border border-hairline/60 px-2.5 text-[12.5px] text-ink hover:bg-hover" onClick={() => void emptyTrash()} data-memory-trash-empty="">
                          <Trash2 size={14} aria-hidden="true" />{t("memoryManager.emptyTrash")}
                        </button>
                      ) : undefined}
                      busy={busy}
                      loading={loading}
                      initialQuery={listQuery}
                      onReorder={place.kind === "folder" && place.folder.startsWith("px:") ? reorder : undefined}
                      collections={collections.filter((entry) => entry.may_edit)}
                      onAddToCollection={(keys, collection) => void collect(keys, collection)}
                    />
                    {place.kind === "trash" && <div data-memory-trash="" />}
                  </div>
                )}
              </div>
            )}
            <MemoryManagerReading
              view={view}
              screen={screen}
              preview={preview}
              note={note}
              noteEntry={noteEntry}
              busy={busy}
              pins={pins}
              targets={targets}
              createTarget={createTarget}
              createFolder={createFolder}
              createTitle={createTitle}
              newFolder={newFolder}
              createTargetRow={createTargetRow}
              moveScope={moveScope}
              moveTopic={moveTopic}
              pxTiers={pxTiers}
              meTier={meTier}
              importOpen={importOpen}
              importDestinations={importDestinations}
              importWriters={importWriters}
              noteTier={noteTier}
              noteLinks={noteLinks}
              previewLinks={previewLinks}
              factsByBot={factsByBot}
              tierByKey={tierByKey}
              rowByKey={rowByKey}
              setScreen={setScreen}
              setNote={setNote}
              setPreview={setPreview}
              setCreateTarget={setCreateTarget}
              setCreateFolder={setCreateFolder}
              setCreateTitle={setCreateTitle}
              setMoveScope={setMoveScope}
              setMoveTopic={setMoveTopic}
              setImportOpen={setImportOpen}
              setMapFocus={setMapFocus}
              setView={setView}
              setNotice={setNotice}
              togglePin={togglePin}
              saveNote={saveNote}
              deleteKeys={deleteKeys}
              decideKeys={decideKeys}
              startMove={startMove}
              createNote={createNote}
              runMove={runMove}
              openNote={openNote}
              openKey={openKey}
              previewKey={previewKey}
              refresh={refresh}
            />
          </section>

          {/* The right rail, after the content (RightRail.tsx, as Automations). */}
          {explorerOpen ? (
            <MemorySidebar
              shortcut={mac ? "⌘O" : "Ctrl+O"}
              onOpenSwitcher={() => setSwitcherOpen((open) => !open)}
              switcher={switcher}
              lists={lists}
              tiers={explorerTiers}
              tidy={tidy}
              renaming={renaming}
              onRenameDone={() => setRenaming(null)}
              loading={explorerLoading}
              footer={explorerFooter}
              onCollapse={() => setExplorerOpen(false)}
            />
          ) : (
            <RightRailStrip onOpen={() => setExplorerOpen(true)} showLabel={t("memoryManager.explorerShow")} icon={<Brain size={16} aria-hidden="true" />} text={t("memoryManager.sidebarLabel")} data-memory-explorer-show="" />
          )}
        </div>
      </div>
    </Shell>
  );
}
