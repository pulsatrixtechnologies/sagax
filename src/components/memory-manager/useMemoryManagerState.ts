// Memory's state, whichever page draws it: the sources and their notes, the place shown (a list, a tier, a folder),
// the note open, the create and move forms, the pins, the collections, the quick switcher, and every action on them
// (moved out of MemoryManagerPanel.tsx for My profile, #6183). Tools > Memory (MemoryManagerPanel.tsx) keeps the tab
// and the screen in the page; inside My profile (MemoryProfilePage.tsx) they are the profile's views, so the page
// passes them in (`nav`).
import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";

import { isMacPlatform } from "@/lib/keyboard-shortcuts";
import type { MemoryJournalRow } from "@/lib/memory";
import type { LinkBot } from "@/lib/memory-folders";
import type { MemoryBrowse, MemoryManagerSource, MemoryNoteDetail, MemoryNoteRow, MemoryVocabulary } from "@/lib/memory-manager";
import type { PageRow } from "@/lib/memory-page";
import { useStoreFields } from "@/state/store-selector";
import type { CollectionItem, CollectionSummary } from "./MemoryCollections";
import { readPins } from "./memory-manager-helpers";
import { memoryScopeKey, readMemoryScope, writeMemoryScope, type MemoryView } from "./memory-manager-scope";
import type { Place, TrashRow } from "./memory-manager-types";
import type { MemorySearchRequest } from "./useMemoryList";
import { useMemoryExplorer } from "./useMemoryExplorer";
import { useMemoryManagerActions } from "./useMemoryManagerActions";
import { useMemoryManagerDerived } from "./useMemoryManagerDerived";
import { useMemoryManagerLoad } from "./useMemoryManagerLoad";
import { useMemoryRows } from "./useMemoryRows";

export type MemoryScreen =
  | { kind: "list" }
  | { kind: "note"; key: string; edit?: boolean }
  | { kind: "create" }
  | { kind: "move"; keys: string[] };

export interface MemoryNotice {
  text: string;
  undo?: () => Promise<void>;
}

/** Which tab and which screen show, and how to change them. */
export interface MemoryNav {
  view: MemoryView;
  setView: Dispatch<SetStateAction<MemoryView>>;
  screen: MemoryScreen;
  setScreen: Dispatch<SetStateAction<MemoryScreen>>;
}

export function useMemorySwitcherShortcut(open: () => void) {
  const mac = useMemo(() => isMacPlatform(), []);
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.shiftKey || event.altKey || !(mac ? event.metaKey : event.ctrlKey) || event.key.toLowerCase() !== "o") return;
      event.preventDefault();
      latest.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mac]);
  return mac;
}

export function useMemoryManagerState(options: {
  startWithSwitcher?: boolean;
  /** My profile: the tab and the note open are the profile's views. */
  nav?: MemoryNav;
  /** Cmd+O (Ctrl+O) was pressed, before the switcher opens: the page shows where it draws it. */
  onSwitcher?: () => void;
} = {}) {
  const state = useStoreFields("bots", "routines", "config");
  const linkBots = state.bots as unknown as LinkBot[];
  const linkRoutines = state.routines;

  const scopeKey = memoryScopeKey(state.config?.viewer?.principalId);
  const [initialScope] = useState(() => readMemoryScope(scopeKey));
  const [ownView, setOwnView] = useState<MemoryView>(initialScope.view);
  const [place, setPlace] = useState<Place>(initialScope.place);
  const [ownScreen, setOwnScreen] = useState<MemoryScreen>({ kind: "list" });
  const view = options.nav?.view ?? ownView;
  const setView = options.nav?.setView ?? setOwnView;
  const screen = options.nav?.screen ?? ownScreen;
  const setScreen = options.nav?.setScreen ?? setOwnScreen;
  const scopeKeyRef = useRef(scopeKey);
  useEffect(() => {
    if (scopeKeyRef.current === scopeKey) return;
    scopeKeyRef.current = scopeKey;
    const mine = readMemoryScope(scopeKey);
    setOwnView(mine.view);
    setPlace(mine.place);
  }, [scopeKey]);
  useEffect(() => { writeMemoryScope(scopeKeyRef.current, view, place); }, [view, place]);
  const [sources, setSources] = useState<MemoryManagerSource[] | null>(null);
  const [overviews, setOverviews] = useState<Record<string, MemoryBrowse>>({});
  const [overviewsReady, setOverviewsReady] = useState(false);
  const [journals, setJournals] = useState<Record<string, MemoryJournalRow[]>>({});
  const [bodies, setBodies] = useState<Record<string, string>>({});
  const [archivedRaw, setArchivedRaw] = useState<MemoryNoteRow[]>([]);
  const [vocabulary, setVocabulary] = useState<MemoryVocabulary | null>(null);
  const [trashRaw, setTrashRaw] = useState<TrashRow[]>([]);
  const [pxReason, setPxReason] = useState<string | undefined>();
  const [note, setNote] = useState<MemoryNoteDetail | null>(null);
  const [noteEntry, setNoteEntry] = useState<PageRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<MemoryNotice | null>(null);
  const [pins, setPins] = useState<string[]>(() => (typeof window === "undefined" ? [] : readPins()));
  const [createTarget, setCreateTarget] = useState("");
  const [createFolder, setCreateFolder] = useState("");
  const [createTitle, setCreateTitle] = useState("");
  const [createBody, setCreateBody] = useState("");
  const [newFolder, setNewFolder] = useState(false);
  const [moveTopic, setMoveTopic] = useState("notes");
  const [moveScope, setMoveScope] = useState("me");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [switcherOpen, setSwitcherOpen] = useState(options.startWithSwitcher ?? false);
  const [switcherQuery, setSwitcherQuery] = useState("");
  const [listQuery, setListQuery] = useState<MemorySearchRequest>();
  const [mapFocus, setMapFocus] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ entry: PageRow; detail: MemoryNoteDetail | null } | null>(null);
  const [collections, setCollections] = useState<CollectionSummary[]>([]);
  const [importOpen, setImportOpen] = useState(false);
  const [collectionItems, setCollectionItems] = useState<Record<string, CollectionItem[]>>({});
  const [openCollection, setOpenCollection] = useState<{ id: string; title: string } | null>(null);
  const switcherRef = useRef<HTMLInputElement | null>(null);
  const bodiesRequested = useRef(new Set<string>());
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const { loadSources, refresh } = useMemoryManagerLoad({
    setSources, setOverviews, setOverviewsReady, setJournals, setArchivedRaw, setVocabulary,
    setTrashRaw, setCollections, setPxReason, setError, bodiesRequested,
  }, sources);
  useEffect(() => { void loadSources(); }, [loadSources]);

  const rowsModel = useMemoryRows({ sources, overviews, journals, bodies, archivedRaw, trashRaw, pins, place, openCollection, collections, collectionItems, overviewsReady, setBodies, bodiesRequested, mounted, setCollectionItems, setOpenCollection });
  const { pxSource, pxTiers, botSources, teamSources, meTier, tiers, tierByKey, pxTierKey, rows, rowByKey, archivedRows, pxTrashRows, trashRows, counts, placeRows, reviewRows } = rowsModel;

  const actions = useMemoryManagerActions({
    sources, overviews, pxSource, pxTiers, botSources, teamSources, meTier, rows, rowByKey,
    archivedRows, trashRows, pxTrashRows, reviewRows, place, screen, note, noteEntry, createTarget, createFolder,
    createTitle, createBody, moveTopic, moveScope, collections, pxTierKey, refresh,
    setPlace, setScreen, setView, setPreview, setNote, setNoteEntry, setBusy, setError, setNotice,
    setPins, setBodies, setCreateTarget, setCreateFolder, setCreateTitle, setCreateBody, setNewFolder,
    setMoveTopic, setMoveScope, setListQuery, setCollectionItems, setCollections,
  });
  const { goPlace, openNote, targets, defaultTarget, startCreate, renamePxFolder, deletePxFolder, deleteBotFolder, folderMenu, linkTitle } = actions;

  const mac = useMemorySwitcherShortcut(() => {
    setView("notes");
    options.onSwitcher?.();
    setSwitcherOpen(true);
  });
  useEffect(() => {
    if (switcherOpen) requestAnimationFrame(() => switcherRef.current?.focus());
    else setSwitcherQuery("");
  }, [switcherOpen]);

  const explorer = useMemoryExplorer({
    sources, overviews, overviewsReady, pxSource, pxTiers, botSources, teamSources, meTier, tiers, tierByKey,
    rows, counts, archivedRows, trashRows, collections, place, pins, targets, switcherOpen, switcherQuery,
    switcherRef, linkBots, linkRoutines, pxReason, goPlace, startCreate, setRenaming, setImportOpen,
    setSwitcherOpen, setSwitcherQuery, openNote, renamePxFolder, deletePxFolder, deleteBotFolder, folderMenu, linkTitle,
  });
  const derived = useMemoryManagerDerived({
    place, tiers, tierByKey, rows, botSources, rowByKey, defaultTarget, startCreate, setError,
    note, noteEntry, preview, bodies, placeRows, vocabulary, journals, pxSource, pxTiers,
    archivedRows, counts, openCollection, targets, sources, overviewsReady, createTarget,
  });

  return {
    ...rowsModel, ...actions, ...explorer, ...derived,
    mac, view, setView, place, screen, setScreen, sources, bodies, vocabulary, pxReason, note, setNote, noteEntry, busy, error, notice, setNotice,
    pins, createTarget, setCreateTarget, createFolder, setCreateFolder, createTitle, setCreateTitle, newFolder,
    moveTopic, setMoveTopic, moveScope, setMoveScope, renaming, setRenaming, switcherOpen, setSwitcherOpen,
    listQuery, mapFocus, setMapFocus, preview, setPreview, collections, setCollections,
    importOpen, setImportOpen, setCollectionItems, openCollection, setOpenCollection, refresh,
  };
}

export type MemoryManagerState = ReturnType<typeof useMemoryManagerState>;
