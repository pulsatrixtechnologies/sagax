// Published pages, a full page of the content frame (activeView "pages";
// store action showPublishedPages, from the account menu and from Connect
// apps > Pages). A back arrow and the title, then sections of large cards
// (a still preview of the page, its name, one line, a "⋯"):
//   Not published yet: the person's drafts and the samples, each sample
//     marked "Sample" (Open, Use as a start);
//   Published: what is online, or an empty state.
//   Shared: pages others shared with this person, opened through their reading link.
// A former artifact of the person is one of their apps (D-20261209-036, the
// catalogue of src/lib/page-catalog.ts): a card under "Not published yet"
// with a still of its own frame, opened in place in the page reader like any
// page, with Share, Refresh and its versions there (D-20261211-001).
// A card of the person's own page opens it in place of the list, in the main
// area, through the same surface and bar as from a conversation (PageSurface,
// src/components/PageViewer.tsx; M-20261207-004, D-20261207-004,
// D-20261207-005): the open app covers the list, which stays mounted under
// it, so its X goes back to the list where it was left (M-20261207-006).
// Its "⋯" holds Open, Share, Manage and Delete. Manage and Delete open the
// page's Manage window, Share the Share popover
// (src/components/PageManageDialog.tsx): every control a page had in
// Connect apps > Pages, once. Where the desktop app can install
// an app on this computer (#6601), the "⋯" also holds Install on this
// computer or Uninstall, and the card's line says it is installed here.
// The samples and their copy are src/components/PageSamplesGallery.tsx.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppWindow, CopyPlus, FolderInput, Loader2, Maximize2, MonitorDown, MonitorX, Settings2, Share, Trash2 } from "lucide-react";

import { isBackShortcut } from "@/lib/back-shortcut";
import { historyTakesBack } from "@/lib/place-history";
import { cachedDateFormat } from "@/lib/schedule-label";
import { t } from "@/lib/i18n";
import { installApp, useBrowserInstall, useInstallState } from "@/lib/browser-app-install";
import { syncInstalledAppName } from "@/lib/installed-apps";
import { fetchPageCatalog, formerArtifactThumbnail, patchFormerArtifact } from "@/lib/page-catalog";
import { encodeSkinTokens } from "@/lib/page-theme";
import { ApiError } from "@/state/store";
import { useStoreFields, useStoreDispatch } from "@/state/store-selector";
import { PAGE_PREVIEW_PREFIX, type PublishedPageSummary } from "../../shared/published-pages";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { LibraryConversations, LibraryHead, LibraryMakeNew, LibraryProjectRows, useLibraryProjects, LibraryRecents, LibraryScheduled, libraryLook, libraryMatch, useLibraryTabs } from "./LibraryView";
import { moveToSection } from "./PlacesOrganizer";
import { PageFrame } from "./PageFrame";
import { PageBody, PageEmpty, PageHeader, PageMenuItem, PageSection, PageTopStrip, RowMenu } from "./content-page";
import { useCaptionChrome } from "./DesktopCapabilities";
import { pageErrorText, pageFrameAppearance, previewSrc, usePagesPolicy } from "./page-controls";
import { SampleWindow, sampleWords, useSamples } from "./PageSamplesGallery";
import { PageManageDialog, PageShareLayer, shownVersion, type PageLook as Look } from "./PageManageDialog";
import { pageOpenWindowAction } from "./PageOpenWindowItem";
import { refreshPageRead, usePagesSession } from "./pages-session";
import { PageSurface } from "./PageViewer";
import { ArtifactDialogs, useArtifactActions } from "./artifacts/ArtifactsSection";
import { focusSyncDetail, PageSyncView, SyncEntry, SyncMenu } from "./PageSyncView";
import { usePageSync, type Sync } from "./usePageSync";
import { useWidgetTheme } from "./WidgetFrame";

/** What a card's "⋯" opened over the page: the Manage window (on its delete
 * question for Delete), or the Share popover. */
type Managed = { id: string; intent: "manage" | "share" | "delete" };

const GRID = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,260px),1fr))] gap-4";

/** A card's day, without the hour. Pure. */
export function pageDay(at: number): string {
  return cachedDateFormat({ dateStyle: "medium" }).format(at);
}

/** The one line under a page's name: who made it (the person who shared it,
 * else its bot), what its link became when that is not plain, and its day.
 * Pure. */
export function pageTileLine(page: Pick<PublishedPageSummary, "sharedBy" | "status" | "expired" | "updatedAt">, bot: string | null, installed = false): string {
  const state = page.status === "published" && page.expired ? t("pages.status.expired") : page.status === "revoked" ? t("pages.status.revoked") : null;
  return [page.sharedBy ?? bot, state, installed ? t("pages.installed") : null, pageDay(page.updatedAt)].filter(Boolean).join(" · ");
}

/** One large card: the drawing, the name, one line, the "⋯". The drawing is
 * an image of the page's sandboxed preview; a press on it opens the page. */
function PageTile({ id, sample, title, hint, line, src, drawing, openLabel, onOpen, disabled = false, menu }: {
  id: string;
  sample: boolean;
  title: string;
  hint?: string;
  line: ReactNode;
  src: string | null;
  /** The page's own sandboxed drawing, inert, where no still can be made (the library). */
  drawing?: { src: string; theme: "light" | "dark" } | null;
  openLabel: string;
  onOpen(): void;
  disabled?: boolean;
  menu(close: () => void): ReactNode;
}) {
  const [failedSrc, setFailedSrc] = useState<string>();
  const [loadedSrc, setLoadedSrc] = useState<string>();
  const showing = src && src !== failedSrc;
  return (
    <li {...{ [sample ? "data-page-sample" : "data-page-app"]: id }} className="relative flex min-w-0 flex-col rounded-2xl border border-hairline/50 bg-card shadow-sm transition-shadow hover:shadow-md">
      <div data-page-thumb className="relative aspect-[16/10] overflow-hidden rounded-t-2xl bg-app">
        {!showing && drawing && <span aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden"><PageFrame src={drawing.src} theme={drawing.theme} thumbnail className="absolute left-0 top-0 h-[560px] w-[250%] origin-top-left scale-[0.4]" /></span>}
        {!(drawing && !showing) && (!showing || loadedSrc !== src) && <div data-page-thumb-unavailable className="flex h-full items-center justify-center text-[12px] text-ink-tertiary">{t("pages.previewUnavailableShort")}</div>}
        {showing && (
          <img key={src} src={src} alt="" loading="lazy" decoding="async" referrerPolicy="same-origin" width={1280} height={800}
            className="pointer-events-none absolute inset-0 size-full object-cover"
            onLoad={() => setLoadedSrc(src)}
            onError={() => setFailedSrc(src)} />
        )}
        <button type="button" data-page-tile-open aria-label={openLabel} title={hint} disabled={disabled || (sample && !src)} onClick={onOpen}
          className="absolute inset-0 rounded-t-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent" />
      </div>
      <div className="flex items-start gap-2 border-t border-hairline/40 px-3 pb-2.5 pt-2.5">
        <div className="min-w-0 flex-1">
          <span data-page-tile-title className="block truncate text-[13.5px] font-medium leading-5 text-ink">{title}</span>
          <span data-page-tile-line className="block truncate text-[12px] leading-[18px] text-ink-secondary">{line}</span>
        </div>
        <RowMenu fit={!sample} kind="page-tile" menu={{ name: title, items: menu }} />
      </div>
    </li>
  );
}

/** A page of the person as a card: its shown version as a still preview. */
function OwnTile({ page, bot, look, library, sync, compare, menuOnly, onOpen: open, onManage, onInstall }: { page: PublishedPageSummary; bot: string | null; look: Look; library: boolean; sync: Sync; compare(): void; menuOnly: boolean; onOpen(): void; onManage(intent: Managed["intent"]): void; onInstall(on: boolean): void }) {
  const version = shownVersion(page);
  // whether the app is installed here, and whether it can be (#6601, #6606)
  const { where, installed: installedHere } = useInstallState(page.id);
  const installed = where === null ? null : installedHere;
  const former = page.artifact;
  const items = (close: () => void) => {
    const pick = (run: () => void) => () => { close(); run(); };
    // a former artifact: what it had, Open and Delete (its Share comes with the shared bar)
    const section = library && <PageMenuItem icon={FolderInput} data-page-tile-action="section" onClick={pick(() => moveToSection("file:" + page.id))}>{t("sidebar.places.move")}</PageMenuItem>;
    if (former) return <>
      <PageMenuItem icon={Maximize2} data-page-tile-action="open" onClick={pick(open)}>{t("pages.apps.open")}</PageMenuItem>
      {section}
      <PageMenuItem icon={Trash2} danger data-page-tile-action="delete" onClick={pick(() => onManage("delete"))}>{t("pages.delete")}</PageMenuItem>
    </>;
    return <>
      <PageMenuItem icon={Maximize2} data-page-tile-action="open" onClick={pick(open)}>{t("pages.apps.open")}</PageMenuItem>
      {!page.conversationOnly && <PageMenuItem icon={Share} data-page-tile-action="share" onClick={pick(() => onManage("share"))}>{t("pages.shareMenu")}</PageMenuItem>}
      <PageMenuItem icon={Settings2} data-page-tile-action="manage" onClick={pick(() => onManage("manage"))}>{t("pages.apps.manage")}</PageMenuItem>
      {section}
      {installed !== null && <PageMenuItem icon={installed ? MonitorX : MonitorDown} data-page-tile-action={installed ? "uninstall" : "install"}
        onClick={pick(() => onInstall(!installed))}>
        {t(installed ? "pages.uninstall" : "pages.install")}
      </PageMenuItem>}
      {!page.conversationOnly && <SyncMenu sync={sync} id={page.id} compare={pick(compare)} inView={menuOnly} />}
      <PageMenuItem icon={Trash2} danger data-page-tile-action="delete" onClick={pick(() => onManage("delete"))}>{t("pages.delete")}</PageMenuItem>
    </>;
  };
  if (menuOnly) return <RowMenu fit kind="sync-page" menu={{ name: page.title, items }} />;
  return (
    <PageTile
      id={page.id}
      sample={false}
      title={page.title}
      line={pageTileLine(page, bot, installed === true)}
      src={former ? formerArtifactThumbnail(former, look) : tileThumbnail(page, version, look)}
      drawing={library && !former && version !== null ? drawingOf(page, version, look) : null}
      openLabel={t("pages.cardOpen", { title: page.title })}
      onOpen={open}
      menu={items}
    />
  );
}

function tileThumbnail(page: PublishedPageSummary, version: number | null, look: Look) {
  return version === null ? null : previewSrc(`${PAGE_PREVIEW_PREFIX}${page.id}/${version}`, {
    ...look, appearance: pageFrameAppearance(page), thumbnail: true,
  });
}

function drawingOf(page: PublishedPageSummary, version: number, look: Look) {
  const src = previewSrc(`${PAGE_PREVIEW_PREFIX}${page.id}/${version}`, { ...look, appearance: pageFrameAppearance(page), bare: true });
  return src ? { src, theme: look.theme } : null;
}

function SharedTile({ page, look }: { page: PublishedPageSummary; look: Look }) {
  const title = page.title || t("pages.untitled");
  const at = page.sharedAt ?? page.updatedAt;
  const byline = t("pages.sharedBy", { name: page.sharedBy ?? "" });
  const open = () => { if (page.url) window.open(page.url, "_blank", "noopener,noreferrer"); };
  return (
    <PageTile
      id={page.id}
      sample={false}
      title={title}
      line={
        <span className="flex min-w-0 items-baseline gap-1">
          <span className="truncate" title={byline}>{byline}</span>
          <span aria-hidden="true">·</span>
          <time className="shrink-0" dateTime={new Date(at).toISOString()}>{pageDay(at)}</time>
        </span>
      }
      src={tileThumbnail(page, page.currentVersion, look)}
      openLabel={t("pages.cardOpen", { title })}
      onOpen={open}
      disabled={!page.url}
      menu={(close) => (
        <PageMenuItem icon={Maximize2} data-page-tile-action="open" disabled={!page.url} onClick={() => { close(); open(); }}>{t("pages.apps.open")}</PageMenuItem>
      )}
    />
  );
}

export function PublishedPagesPage() {
  const cache = usePagesSession();
  return <PublishedPagesList key={cache.principal ?? ""} cache={cache} />;
}

function PublishedPagesList({ cache }: { cache: ReturnType<typeof usePagesSession> }) {
  const state = useStoreFields("bots");
  const dispatch = useStoreDispatch();
  const { dragProps, noDragStyle, controlsShiftStyle } = useCaptionChrome();
  const policy = usePagesPolicy();
  const [pages, setPagesState] = useState<PublishedPageSummary[] | null>(cache.pages.value ?? null);
  const setPages = (update: (pages: PublishedPageSummary[]) => PublishedPageSummary[]) => {
    const next = update(cache.pages.value ?? []);
    cache.pages.value = next;
    setPagesState(next);
  };
  // A cached own app can paint immediately. A received share first needs
  // revalidation because its owner can revoke access between visits.
  const [sharesChecked, setSharesChecked] = useState(false);
  const [error, setError] = useState("");
  // the Claude layout's library: this page with its tabs (LibraryView.tsx, #10941)
  const library = useInterfaceLayout().toolPages === true;
  const { tab } = useLibraryTabs();
  const libraryLayout = libraryLook.use();
  const [query, setQuery] = useState("");
  const projects = useLibraryProjects(library ? query : "");
  const [managed, setManaged] = useState<Managed | null>(null);
  // the app open in place of the list (its id), or none
  const [openApp, setOpenApp] = useState<string | null>(null);
  // on this computer (#6601 desktop, #6606 the browser): the action shows
  // only where it can work, so it is read per app, in its own card
  const browser = useBrowserInstall();
  const gallery = useSamples(cache.samples, (page) => setPages((current) => [...current, page]));
  const mainRef = useRef<HTMLElement>(null);
  const widget = useWidgetTheme(mainRef);
  const look = useMemo<Look>(() => ({ theme: widget.scheme, skin: encodeSkinTokens(widget.tokens) }), [widget]);

  useEffect(() => {
    let live = true;
    const previous = cache.pages.value;
    refreshPageRead(cache.pages, async () => {
      const answer = { pages: await fetchPageCatalog(true) };
      const current = cache.pages.value;
      if (current && current !== previous) {
        // Keep local changes to own apps while accepting the server's fresh access decisions.
        cache.pages.value = [...current.filter((page) => page.sharedBy === undefined),
          ...answer.pages.filter((page) => page.sharedBy !== undefined)];
      }
      return answer.pages;
    })
      .then(() => {
        if (live) {
          setPagesState(cache.pages.value ?? []);
          setSharesChecked(true);
        }
      })
      .catch((cause) => {
        if (cause instanceof ApiError && (cause.status === 401 || cause.status === 403)) {
          delete cache.pages.value;
          cache.previews.clear();
        }
        if (live) { setPagesState(cache.pages.value ?? []); setError(pageErrorText(cause)); }
      });
    return () => { live = false; };
  }, [cache]);
  // The page takes focus so Escape and Cmd/Ctrl+[ work at once.
  useEffect(() => { mainRef.current?.focus({ preventScroll: true }); }, []);
  // a window closed: the focus goes back to the "⋯" of its card (the page
  // itself when the card left with its page)
  const lastManaged = useRef<string | null>(null);
  useEffect(() => {
    if (managed) { lastManaged.current = managed.id; return; }
    if (lastManaged.current === null) return;
    const more = mainRef.current?.querySelector<HTMLElement>(`[data-page-app="${CSS.escape(lastManaged.current)}"] [data-page-tile-more]`);
    lastManaged.current = null;
    (more ?? mainRef.current)?.focus({ preventScroll: true });
  }, [managed]);

  // the X of an open app: back to the list, the focus on its card, as the
  // conversation gives it back to the card that opened the page
  const lastOpen = useRef<{ id: string; sample: boolean } | null>(null);
  useEffect(() => {
    if (gallery.opened) { lastOpen.current = { id: gallery.opened.id, sample: true }; return; }
    if (openApp) { lastOpen.current = { id: openApp, sample: false }; return; }
    const previous = lastOpen.current;
    lastOpen.current = null;
    if (previous === null) return;
    const frame = requestAnimationFrame(() => {
      const card = mainRef.current?.querySelector<HTMLElement>(`[${previous.sample ? "data-page-sample" : "data-page-app"}="${CSS.escape(previous.id)}"] [data-page-tile-open]`);
      (card ?? mainRef.current?.querySelector<HTMLElement>("[data-sync-proposal]") ?? mainRef.current)?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [openApp, gallery.opened]);

  const filtering = library && query.trim() !== "";
  const back = () => dispatch({ type: "showChat" });
  const botName = (id: string) => state.bots?.find((bot) => bot.id === id)?.name ?? null;
  const online = (page: PublishedPageSummary) => page.status === "published" && !page.expired;
  // My apps holds the person's own: a former artifact someone else asked the
  // bot for stays in that bot's Library, where it always was
  const theirs = (page: PublishedPageSummary) => Boolean(page.artifact?.ownerPrincipalId && cache.principal
    && page.artifact.ownerPrincipalId.toLowerCase() !== cache.principal.toLowerCase());
  const ownPages = (pages ?? []).filter((page) => page.sharedBy === undefined && !theirs(page));
  const artifactActions = useArtifactActions({
    artifacts: [], error: false, reload: () => {},
    patch: (id, change) => setPages((current) => patchFormerArtifact(current, id, change)),
  }, setError);
  const found = (page: PublishedPageSummary) => !library || projects.includes(page) || libraryMatch(query, page.title, botName(page.botId) ?? undefined, page.sharedBy);
  const published = ownPages.filter((page) => online(page) && found(page));
  const unpublished = ownPages.filter((page) => !online(page) && found(page));
  const shared = sharesChecked ? (pages ?? []).filter((page) => page.sharedBy !== undefined && online(page) && found(page)) : [];
  const samples = (gallery.samples ?? []).filter((sample) => !library || libraryMatch(query, sampleWords(sample).title));
  const sampleSrc = (path: string) => previewSrc(path, { bare: true, ...look });
  const openedSrc = gallery.opened ? sampleSrc(gallery.opened.previewPath ?? "") : null;

  // A rename while the app is installed rewrites its entry's name and letter
  // (#6603); the sync itself skips an app with no launcher on this computer.
  useEffect(() => {
    for (const page of ownPages) void syncInstalledAppName({ appId: page.id, title: page.title });
  }, [ownPages]);

  const [syncId, setSyncId] = useState<string | null>(null);
  const sync = usePageSync(syncId !== null);
  // A choice, or a pass on the server, can change a page's title: with each
  // status of the open view, read the pages again.
  useEffect(() => {
    if (syncId === null || !sync.status) return;
    let live = true;
    const before = cache.pages.value;
    void fetchPageCatalog(true).then((next) => {
      // a change made here meanwhile wins; the next status reads again
      if (!live || cache.pages.value !== before || JSON.stringify(next) === JSON.stringify(before)) return;
      cache.pages.value = next;
      setPagesState(next);
    }, () => { /* the status says what failed */ });
    return () => { live = false; };
  }, [cache, sync.status, syncId === null]);
  // the control that opened the view: a card's "⋯", or the GitHub button ("")
  const syncFrom = useRef("");
  const openSync = (id: string) => { syncFrom.current = id; setSyncId(id); };
  const closeSync = () => {
    setSyncId(null);
    requestAnimationFrame(() => {
      const more = syncFrom.current && mainRef.current?.querySelector<HTMLElement>(`[data-page-app="${CSS.escape(syncFrom.current)}"] [data-page-tile-more]`);
      (more || mainRef.current?.querySelector<HTMLElement>("[data-sync-entry]") || mainRef.current)?.focus();
    });
  };
  const choose = (id: string) => {
    setSyncId(id);
    // the view picks a first page by itself when it opens on none
    if (!syncId) return;
    requestAnimationFrame(() => focusSyncDetail(mainRef.current)?.scrollIntoView?.({ block: "nearest" }));
  };
  const tile = (page: PublishedPageSummary, menuOnly = false) => (
    <OwnTile key={page.id} page={page} bot={botName(page.botId)} look={look} library={library} menuOnly={menuOnly} sync={sync} compare={() => (syncId === null ? openSync : choose)(page.id)}
      onOpen={() => setOpenApp(page.id)}
      onManage={(intent) => (page.artifact ? artifactActions.remove(page.artifact) : setManaged({ id: page.id, intent }))}
      onInstall={(on) => { setError(""); void installApp(page.id, page.title, on, browser.install).then((failed) => { if (failed) setError(t("pages.installFailed")); }); }} />
  );
  const managedPage = managed ? (pages ?? []).find((entry) => entry.id === managed.id) : undefined;
  const closeManaged = () => setManaged(null);
  const changed = (next: PublishedPageSummary) => setPages((current) => current.map((entry) => (entry.id === next.id ? next : entry)));
  const opened = openApp ? (pages ?? []).find((entry) => entry.id === openApp) : undefined;
  const loading = <div className="py-2"><Loader2 size={14} className="animate-spin text-ink-secondary" /></div>;

  const sampleTiles = samples.map((sample) => {
    const words = sampleWords(sample);
    return (
      <PageTile
        key={sample.id}
        id={sample.id}
        sample
        title={words.title}
        hint={words.summary}
        line={<span data-page-sample-mark>{t("pages.apps.sample")}</span>}
        src={previewSrc(sample.previewPath ?? "", { ...look, thumbnail: true })}
        drawing={library && sampleSrc(sample.previewPath ?? "") ? { src: sampleSrc(sample.previewPath ?? "")!, theme: look.theme } : null}
        openLabel={t("pages.apps.openSample", { title: words.title })}
        onOpen={() => gallery.open(sample.id)}
        menu={(close) => <>
          <PageMenuItem icon={Maximize2} data-page-sample-open="" disabled={!sampleSrc(sample.previewPath ?? "")} onClick={() => { close(); gallery.open(sample.id); }}>{t("pages.apps.open")}</PageMenuItem>
          <PageMenuItem icon={CopyPlus} data-page-sample-copy="" disabled={gallery.busy !== null} onClick={() => { close(); void gallery.start(sample); }}>{t("pages.apps.useAsStart")}</PageMenuItem>
        </>}
      />
    );
  });

  return (
    <main
      ref={mainRef}
      tabIndex={-1}
      data-published-pages-page=""
      data-frame-main=""
      className="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden bg-app text-ink outline-none"
      onKeyDown={(event) => {
        // Escape closes what is open on the page first (an app, a sample, a
        // menu, a popover and the Manage window take their own), then goes
        // back; over an open app Cmd/Ctrl+[ does what it does over a
        // conversation's page: nothing
        if (event.defaultPrevented || opened || gallery.opened) return;
        if (event.key === "Escape" && document.querySelector("[data-published-pages-page] [role=menu], [data-published-pages-page] [role=dialog]")) return;
        if (managed) return;
        // a menu drawn outside the page (New) closes on its own Escape
        if (event.key === "Escape" && mainRef.current?.querySelector("[data-library-head] [aria-expanded=true]")) return;
        if (event.key === "Escape" || isBackShortcut(event)) { event.preventDefault(); if (syncId !== null) closeSync(); else if (!historyTakesBack(event.nativeEvent)) back(); }
      }}
    >
      <PageTopStrip />
      {/* under an open app the list stays mounted (its scroll kept) and inert */}
      <div className="contents" data-my-apps-list="" inert={opened || gallery.opened ? true : undefined}>
      {syncId !== null ? <PageSyncView home={t(library ? "botPanel.tab.library" : "settings.section.pages")} sync={sync} back={closeSync} pages={ownPages} selected={syncId} select={choose} open={setOpenApp} bar={dragProps} menu={page => tile(page, true)} /> : <>
      {library ? <LibraryHead query={query} onQuery={setQuery} dragProps={dragProps} /> : <PageHeader
        name="published-pages"
        icon={AppWindow}
        title={t("settings.section.pages")}
        subtitle={t("pages.apps.intro")}
        onBack={back}
        backLabel={t("breadcrumb.back")}
        {...dragProps}
        topbar
        primaryStyle={noDragStyle}
        actionsStyle={{ ...noDragStyle, ...controlsShiftStyle }}
      />}
      {library && tab !== "pages" ? <PageBody data-published-pages-body="" data-library-panel={tab}>
        {tab === "recents" ? <LibraryRecents projects={projects} query={query} pages={[...ownPages, ...shared]} onOpenPage={(page) => (page.sharedBy !== undefined ? page.url && window.open(page.url, "_blank", "noopener,noreferrer") : setOpenApp(page.id))} />
          : tab === "chats" ? <LibraryConversations query={query} /> : <LibraryScheduled query={query} />}
      </PageBody> : <PageBody data-published-pages-body="" data-library-panel={library ? tab : undefined} data-library-look={library ? libraryLayout : undefined}>
        <SyncEntry open={() => openSync("")} make={library && !query.trim() && <LibraryMakeNew />} />
        {error && <p role="alert" className="text-[13px] text-danger">{error}</p>}
        {projects.entries.length > 0 && <div className="@container/library -mx-2.5 flex flex-col"><LibraryProjectRows entries={projects.entries} /></div>}
        {filtering && !projects.entries.length && pages !== null && gallery.samples !== null && !unpublished.length && !samples.length && !published.length && !shared.length && <p role="status" data-library-no-match="" className="text-[14px] text-ink-secondary">{t("palette.typed.none")}</p>}
        {(!filtering || unpublished.length + samples.length > 0) && <PageSection title={t("pages.apps.unpublished")} data-pages-section="unpublished">
          <p className="text-[12px] text-ink-secondary">{t("pages.apps.unpublishedHint")}</p>
          {(pages === null || gallery.samples === null) && loading}
          {pages !== null && gallery.samples !== null && unpublished.length + samples.length === 0 && !error && !gallery.error && (
            <PageEmpty icon={AppWindow}>{t("pages.apps.emptyUnpublished")}</PageEmpty>
          )}
          {unpublished.length + samples.length > 0 && (
            <ul data-page-tiles className={GRID}>
              {unpublished.map(page => tile(page))}
              {sampleTiles}
            </ul>
          )}
          {gallery.done && <p role="status" data-page-sample-done className="text-[12px] text-success">{gallery.done}</p>}
          {gallery.error && <p role="alert" className="text-[12px] text-danger">{gallery.error}</p>}
        </PageSection>}
        {(!filtering || published.length > 0) && <PageSection title={t("pages.apps.published")} data-pages-section="published">
          <p className="text-[12px] text-ink-secondary">{t("pages.apps.publishedHint")}</p>
          {pages === null && loading}
          {pages !== null && published.length === 0 && !error && (
            <PageEmpty icon={AppWindow}>{t("pages.apps.none")}</PageEmpty>
          )}
          {published.length > 0 && <ul data-page-tiles className={GRID}>{published.map(page => tile(page))}</ul>}
        </PageSection>}
        {shared.length > 0 && (
          <PageSection title={t("pages.apps.shared")} data-pages-section="shared">
            <ul data-page-tiles className={GRID}>
              {shared.map((page) => <SharedTile key={page.id} page={page} look={look} />)}
            </ul>
          </PageSection>
        )}
      </PageBody>}
      </>}
      </div>
      {opened && (
        // the conversation's page surface and bar, over the list (stage, as
        // over a conversation): its X comes back here. What needs the
        // conversation it was opened from (the chat toggle, the docked
        // composer, ask about a passage) is not drawn. It follows the bot's
        // new versions as the app's own window did, quietly: the bar stays
        // the conversation's.
        <div data-my-apps-open-app={opened.id} className="absolute inset-0 z-[6] flex min-h-0 min-w-0 flex-col bg-app">
          <PageSurface
            key={opened.id}
            pageId={opened.id}
            initialTitle={opened.title}
            follow="quiet"
            closeLabel={t("settings.subPage.back", { section: t("settings.section.pages") })}
            onClose={() => setOpenApp(null)}
            onChange={(next) => setPages((current) => current.map((entry) => (entry.id === next.id ? { ...entry, ...next } : entry)))}
            className="h-full min-h-0"
            extraAction={pageOpenWindowAction({ pageId: opened.id, botId: opened.botId, threadId: opened.threadId, title: opened.title })}
          />
        </div>
      )}
      {gallery.opened && openedSrc && (
        <SampleWindow sample={gallery.opened} src={openedSrc} theme={look.theme} busy={gallery.busy === gallery.opened.id} onStart={() => void gallery.start(gallery.opened!)} onClose={gallery.close} />
      )}
      {managed && managedPage && (managed.intent === "share" ? (
        <PageShareLayer page={managedPage} linkOff={!policy.linkSharing} onChange={changed} onClose={closeManaged} />
      ) : (
        <PageManageDialog key={`${managedPage.id}:${managed.intent}`} page={managedPage} look={look} linkOff={!policy.linkSharing}
          initial={managed.intent === "delete" ? "delete" : undefined}
          onChange={changed}
          onRemoved={(id) => { setManaged(null); setPages((current) => current.filter((entry) => entry.id !== id)); }}
          onClose={closeManaged} />
      ))}
      <ArtifactDialogs state={artifactActions} />
    </main>
  );
}
