// The profile opens on the person's records. Notes, Map, Tags and Quality share the original
// navigation, forms and note reader, including direct links to individual notes.
import { Activity, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { ArrowLeft, Loader2 } from "lucide-react";

import { t } from "@/lib/i18n";
import { useStoreSelector } from "@/state/store-selector";
import { PageBody, PageEmpty } from "../content-page";
import { useProfileInnerBack } from "../my-profile/ProfileViewFrame";
import { fetchCollections, MemoryCollections } from "./MemoryCollections";
import { MemoryCreateForm, MemoryMoveForm } from "./MemoryForms";
import { MemoryImportDialog } from "./MemoryImportDialog";
import { MemoryMapView } from "./MemoryMapView";
import { MemoryOpening } from "./MemoryOpening";
import { MemoryProfileHeader } from "./MemoryProfileHeader";
import { MemoryProfileNote } from "./MemoryProfileNote";
import { MemoryProfileNotes } from "./MemoryProfileNotes";
import { MEMORY_QUIET_BUTTON } from "./MemoryProfileRow";
import { MemoryQualityView } from "./MemoryQualityView";
import { MemoryTagsView } from "./MemoryTagsView";
import { useMemoryManagerState } from "./useMemoryManagerState";
import { useMemoryProfileNav } from "./useMemoryProfileNav";

/** The frame's scroller: the list's place in it is kept while a note is read, so back finds the list as it was. */
function frameScroller(from: HTMLElement | null): HTMLElement | null {
  return from?.closest<HTMLElement>("[data-profile-frame-scroll]") ?? null;
}

export function MemoryProfilePage() {
  const nav = useMemoryProfileNav();
  const owner = useStoreSelector((state) => state.config?.viewer?.principalId);
  const [classic, setClassic] = useState<"views" | "switcher" | null>(() => nav.onNote || nav.view !== "notes" ? "views" : null);
  const opening = !classic && nav.view === "notes";
  const frame = useRef<HTMLDivElement>(null);
  const savedTop = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    const scroller = frameScroller(frame.current);
    if (!scroller || savedTop.current === undefined) return;
    scroller.scrollTop = nav.onNote ? 0 : savedTop.current;
    if (!nav.onNote) savedTop.current = undefined;
  }, [nav.onNote]);

  // Suspend the opening page's shortcuts, back handler and requests while the reader owns the frame.
  return (
    <div ref={frame} className="contents" onClickCapture={(event) => {
      if (opening && !nav.onNote && (event.target as Element).closest("[data-card-row-open]")) savedTop.current = frameScroller(frame.current)?.scrollTop;
    }}>
      {opening && (
        <Activity mode={nav.onNote ? "hidden" : "visible"}>
          <MemoryOpening key={owner} onView={(view, switcher) => { setClassic(switcher ? "switcher" : "views"); nav.setView(view); }} />
        </Activity>
      )}
      {(!opening || nav.onNote) && (
        <MemoryViews nav={nav} startWithSwitcher={classic === "switcher"} onHome={() => { setClassic(null); nav.setView("notes"); nav.setScreen({ kind: "list" }); }} />
      )}
    </div>
  );
}

function MemoryViews({ nav, startWithSwitcher, onHome }: { nav: ReturnType<typeof useMemoryProfileNav>; startWithSwitcher: boolean; onHome: () => void }) {
  // Cmd+O from a note's page: the switcher is under the chip of the Notes toolbar, so the list shows first
  const memory = useMemoryManagerState({ nav, startWithSwitcher, onSwitcher: () => { if (nav.onNote) nav.setScreen({ kind: "list" }); } });
  const {
    view, place, screen, setScreen, note, noteEntry, busy, loading, lookup, openNote, openKey, goPlace, targets, pxSource,
    scopeRows, scopeTiers, bodies, scopeReview, mapFocus, startCreate, stats, vocabulary, openTag, quality, active, writes, scopeJournal, botSources,
    createTarget, setCreateTarget, createFolder, setCreateFolder, createTitle, setCreateTitle, newFolder, createTargetRow, createNote,
    moveScope, setMoveScope, moveTopic, setMoveTopic, pxTiers, runMove, importOpen, setImportOpen, importDestinations, importWriters, meTier, setNotice, refresh,
    openCollection, setOpenCollection, setCollections, setCollectionItems, switcherOpen, setSwitcherOpen,
  } = memory;
  const { onNote, noteKey } = nav;
  const root = useRef<HTMLDivElement>(null);
  const [collectionDraft, setCollectionDraft] = useState(0);
  const backFromEdit = useRef<(() => boolean) | null>(null);
  useProfileInnerBack(() => {
    if (switcherOpen) {
      setSwitcherOpen(false);
      return true;
    }
    if (screen.kind === "create" || screen.kind === "move") {
      setScreen({ kind: "list" });
      return true;
    }
    return backFromEdit.current?.() ?? false;
  });

  // A note named by the profile (a link from the profile page, an address) and not open yet: open it once its row
  // is known. A row pressed here is already being opened (its entry is set before the view changes).
  const wanted = onNote && noteKey && noteEntry?.key !== noteKey ? noteKey : null;
  const wantedRow = wanted && !loading ? lookup(wanted) : undefined;
  useEffect(() => {
    if (wantedRow) void openNote(wantedRow);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the row to open is the trigger; openNote changes each render
  }, [wantedRow?.key]);
  const open = Boolean(note && noteEntry && noteEntry.key === noteKey);
  const gone = onNote && !open && !loading && !busy && !wantedRow;

  // The list's scroll, kept across a note: saved when the note opens, put back when the list shows again.
  const listShown = view === "notes" && screen.kind === "list";
  // Knowledge's Search pill opens Memory with the caret in the search. Once, when the field is on screen.
  const focusSearch = useStoreSelector((state) => state.profileView.view === "memory" && state.profileView.focusSearch === true);
  const searchFocused = useRef(false);
  useEffect(() => {
    if (!focusSearch || !listShown || searchFocused.current) return;
    const field = root.current?.querySelector<HTMLInputElement>("[data-memory-search]");
    if (!field) return;
    field.focus();
    searchFocused.current = true;
  }, [focusSearch, listShown]);
  const listTop = useRef(0);
  const wasList = useRef(listShown);
  useLayoutEffect(() => {
    const scroller = frameScroller(root.current);
    if (scroller && listShown !== wasList.current) scroller.scrollTop = listShown ? listTop.current : 0;
    wasList.current = listShown;
  }, [listShown]);
  const rememberScroll = () => { if (listShown) listTop.current = frameScroller(root.current)?.scrollTop ?? 0; };

  // Escape in a form's field stays in the form (as today); the frame takes every other Escape (back one view).
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    const target = event.target as HTMLElement;
    if (target.closest("[data-memory-create-form], [data-memory-move], [data-memory-collection-form]") && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) event.preventDefault();
  };

  const newCollection = pxSource ? () => {
    goPlace({ kind: "collections" }, true);
    setOpenCollection(null);
    setCollectionDraft((count) => count + 1);
  } : undefined;
  const header = <MemoryProfileHeader memory={memory} onNewCollection={newCollection} />;
  const toList = () => setScreen({ kind: "list" });

  return (
    <div ref={root} className="flex min-w-0 flex-col" data-memory-manager-page="" data-memory-profile={onNote ? "note" : view} onKeyDown={onKeyDown} onClickCapture={rememberScroll}>
      {!onNote && screen.kind === "list" && (
        <button type="button" data-memory-home="" className={`${MEMORY_QUIET_BUTTON} mt-4 self-start`} onClick={onHome}>
          <ArrowLeft size={14} />{t("memoryManager.records.home")}
        </button>
      )}
      {/* Keep the Notes state while a tab, form or note is open. */}
      <div hidden={!listShown || onNote || place.kind === "collections"} data-memory-notes="">
        <MemoryProfileNotes key={JSON.stringify(place)} memory={memory} onNewCollection={newCollection} />
      </div>
      {view === "notes" && onNote && (
        <>
          {note && noteEntry && noteEntry.key === noteKey ? (
            <MemoryProfileNote key={`${noteEntry.key}:${screen.kind === "note" && screen.edit ? "edit" : "read"}`} memory={memory} entry={noteEntry} detail={note} startEditing={screen.kind === "note" && screen.edit} backFromEdit={backFromEdit} />
          ) : gone ? (
            <div className="pt-6" data-memory-note-gone="">
              <PageEmpty title={t("memoryManager.noteMissing")} action={<button type="button" className={MEMORY_QUIET_BUTTON} onClick={toList} data-memory-note-back="">{t("memoryManager.profile.backToNotes")}</button>}>{null}</PageEmpty>
            </div>
          ) : (
            <div className="flex min-h-[160px] items-center justify-center pt-6 text-ink-secondary"><Loader2 size={18} className="animate-spin" aria-label={t("memoryManager.loading")} /></div>
          )}
        </>
      )}
      {view === "notes" && !onNote && screen.kind === "list" && place.kind === "collections" && (
        <>
          {header}
          <PageBody data-memory-nav-view="collections">
            <MemoryCollections
              key={collectionDraft}
              startCreating={collectionDraft > 0}
              openId={openCollection?.id}
              onOpenNote={(scope, id) => openKey(`perspicax|${scope}/${id}`)}
              onChanged={() => void fetchCollections().then(setCollections).catch(() => undefined)}
              onSelect={(picked) => {
                setOpenCollection(picked ? { id: picked.id, title: picked.title } : null);
                if (picked) setCollectionItems((current) => ({ ...current, [picked.id]: picked.items }));
              }}
            />
          </PageBody>
        </>
      )}
      {view === "notes" && !onNote && (screen.kind === "create" || screen.kind === "move") && (
        <>
          {header}
          <PageBody data-memory-reading="">
            {screen.kind === "create" && (
              <MemoryCreateForm newFolder={newFolder} targets={targets} createTarget={createTarget} createFolder={createFolder} createTitle={createTitle} createTargetRow={createTargetRow} busy={busy}
                setCreateTarget={setCreateTarget} setCreateFolder={setCreateFolder} setCreateTitle={setCreateTitle} onCancel={toList} onCreate={() => void createNote()} />
            )}
            {screen.kind === "move" && (
              <MemoryMoveForm count={screen.keys.length} moveScope={moveScope} moveTopic={moveTopic} pxTiers={pxTiers} busy={busy}
                setMoveScope={setMoveScope} setMoveTopic={setMoveTopic} onCancel={toList} onMove={() => void runMove()} />
            )}
          </PageBody>
        </>
      )}
      {view !== "notes" && (
        <>
          {header}
          {/* Map, Tags and Quality: today's views, until their own lot (L12). */}
          {view === "map" && (
            <div className="flex h-[min(640px,calc(100dvh-260px))] min-h-[360px] min-w-0 flex-col" data-memory-map-view="">
              <MemoryMapView rows={scopeRows} tiers={scopeTiers} bodies={bodies} review={scopeReview} focusKey={mapFocus} onOpen={(key) => openKey(key)} onOpenNote={(key) => openKey(key)} onNew={targets.length ? () => startCreate() : undefined} />
            </div>
          )}
          {view === "tags" && <MemoryTagsView stats={stats} vocabulary={vocabulary} onTag={openTag} />}
          {view === "quality" && (
            <MemoryQualityView
              stats={quality}
              tiers={scopeTiers}
              active={active}
              writes={writes}
              journal={scopeJournal}
              botName={(botId) => botSources.find((source) => source.botId === botId)?.name ?? ""}
              onOpenPath={(botId, path) => openKey(`bot:${botId}|${path}`)}
            />
          )}
        </>
      )}
      {importOpen && importDestinations.length > 0 && (
        <MemoryImportDialog
          destinations={importDestinations}
          defaultId={importDestinations.find((entry) => entry.target.kind === "perspicax" && entry.target.scope === meTier?.scope)?.id ?? importDestinations[0]!.id}
          writers={importWriters}
          onClose={() => setImportOpen(false)}
          onImported={(count) => { setNotice({ text: t("memoryManager.importedNotice", { count }) }); refresh(); }}
        />
      )}
    </div>
  );
}
