// Bot panel > Library: the conversation's files and the pages the bot made
// for this person in one list. A former artifact is one of those pages
// (D-20261209-036): it comes in the same catalogue (src/lib/page-catalog.ts),
// once, and keeps its own frame, refresh and window. What the person marked sits on top under "Favorites"; the rest is grouped
// by period ("This week", "Older"), each group in a rounded card, one line per
// item: the type's icon, the name and a short age. A file's favorite is the same
// pinned flag on the server per conversation; a former artifact's is its favorite flag, also on the server, so
// both follow the person to iOS. Skills live on the Personas page and the
// bot's Claude Code plugins in Connect apps, in that bot's scope. With the
// side-panel switch on (M-20261216-012, lot L1e, D-20261216-034 choice A),
// the claude.ai artifacts this bot published for this person come first, in
// a group of their own; a click reads one live in the panel.
// (docs/superpowers/specs/2026-10-16-artifacts-design.md)
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AppWindow, Columns2, Copy, Download, Globe, MessageSquare, MoreHorizontal, RefreshCw, RotateCcw, Share, SquareArrowOutUpRight, Star, Trash2, Users, X } from "lucide-react";

import { api, useStore, useStoreOptional, type Bot, type Group } from "@/state/store";
import { useStoreDispatch } from "@/state/store-selector";
import { groupThreadIds } from "@/lib/group-panel";
import { cn } from "@/lib/cn";
import { copyText } from "@/lib/copy-text";
import { t } from "@/lib/i18n";
import { useAdvancedMode } from "@/lib/interface-mode";
import { useArtifactsChanged, type ArtifactList } from "@/lib/artifacts";
import { classifyFile, threadFileUrl, type ThreadFile } from "@/lib/chat-files";
import { artifactsKeptForThreads, groupLibraryItems, libraryItems, OLDER_PREVIEW, type LibraryItem } from "@/lib/library-items";
import { AttachmentPreviewDialog, canonicalDownloadFilename } from "../AttachmentPreview";
import type { ArtifactSummary } from "../../../shared/artifacts";
import { ConfirmDialog } from "../ConfirmDialog";
import { FileGlyph, PageRowGlyph } from "./LibraryGlyph";
import { PageSharePopover } from "../PageShare";
import { pageReadingUrl, usePagesPolicy } from "../page-controls";
import { setLibraryPage } from "@/lib/library-page";
import { openExternalLink } from "@/lib/app-links";
import { useTrackedClaudeArtifacts, type TrackedClaudeArtifact } from "@/lib/claude-artifacts";
import { openSideArtifact } from "@/lib/open-page";
import { SIDE_PANEL_LIBRARY } from "@/lib/personalize-preferences";
import { armPageMorph } from "@/lib/morph-transition";
import { fetchPageCatalog, formerArtifactThumbnail, patchFormerArtifact } from "@/lib/page-catalog";
import { formerArtifactPage } from "../../../shared/page-catalog";
import type { PublishedPageSummary } from "../../../shared/published-pages";
import { ArtifactDialogs, artifactStatus, useArtifactActions, type ArtifactActions } from "../artifacts/ArtifactsSection";
import { canOpenArtifactInOwnWindow } from "../artifacts/artifact-windows";
import { copyablePath, downloadThreadFile, FileHover, FilePreviewCard, MediaPreviewDialog, MenuItem, PopoverMenu, useThreadFiles, type LibraryCardFooter } from "./FilesSection";
import { readableError } from "@/lib/plain-error";
import { useComposerFilePicker } from "../Composer.tsx-parts/composer-attach";
import { EmptyState } from "../EmptyState";
import { SkeletonRows, useArrivalFade } from "../Skeleton";
import { formatSize } from "@/lib/composer-attachments";
import { BotAvatar, type BotAvatarProps } from "../Avatar";
import { PageGlyph } from "../PageUnavailable";
import {
  libraryAge,
  libraryFileByline,
  libraryFileKind,
  libraryFileSourceLabel,
  libraryKindLabel,
  libraryPageByline,
  libraryPagePreviewSrc,
  libraryWhen,
  type LibraryBylineBot,
} from "@/lib/library-card";

type LibraryCardBot = BotAvatarProps["bot"] & LibraryBylineBot;

type LibraryCardContext = {
  cardBot: LibraryCardBot | null;
  bots: readonly LibraryCardBot[];
  now: number;
};

/** Opens Connect apps in this bot's install scope. */
export function openBotPlugins(dispatch: ReturnType<typeof useStore>["dispatch"], botId: string): void {
  dispatch({ type: "togglePlugins", open: true, botId });
}

type CatalogPages = {
  pages: PublishedPageSummary[] | null;
  patch(page: PublishedPageSummary): void;
  drop(id: string): void;
  /** The same list as the artifact actions change it: nothing to draw from
   * it, the rows are the pages. */
  list: ArtifactList;
};

/** The pages this bot made for this person, its former artifacts among them
 * (the catalogue), kept current while the tab is open. */
export function useBotPages(botId: string): CatalogPages {
  return usePagesWhere(botId, botId, (page) => page.botId === botId, botId);
}

/** The catalogue's pages that `keep` keeps, read again while the tab is open
 * and when the server says an artifact changed; `key` changes when `keep`
 * does, `owner` when the Library is another bot's or group's. */
function usePagesWhere(owner: string, key: string, keep: (page: PublishedPageSummary) => boolean, botId?: string): CatalogPages {
  const [pages, setPages] = useState<PublishedPageSummary[] | null>(null);
  const [error, setError] = useState(false);
  const keepRef = useRef(keep);
  keepRef.current = keep;
  const request = useRef(0);
  const load = useCallback(() => {
    const id = ++request.current;
    void fetchPageCatalog()
      .then((list) => { if (id === request.current) { setPages(list.filter((page) => keepRef.current(page))); setError(false); } })
      .catch(() => { if (id === request.current) { setPages((current) => current ?? []); setError(true); } });
  }, []);
  // another bot or group: never its predecessor's rows while the list loads
  useEffect(() => { setPages(null); }, [owner]);
  useEffect(() => {
    load();
    const timer = setInterval(() => { if (document.visibilityState !== "hidden") load(); }, 15_000);
    return () => { request.current++; clearInterval(timer); };
  }, [key, load]);
  useArtifactsChanged(load, botId);
  const failed = error && (pages?.length ?? 0) === 0;
  return {
    pages,
    patch: (page) => setPages((current) => (current ?? []).map((entry) => (entry.id === page.id ? page : entry))),
    drop: (id) => setPages((current) => (current ?? []).filter((entry) => entry.id !== id)),
    list: {
      artifacts: pages === null || failed ? null : [],
      error: failed,
      reload: load,
      patch: (id, change) => setPages((current) => current && patchFormerArtifact(current, id, change)),
    },
  };
}

export function LibraryTab({ bot }: { bot: Bot }) {
  const pages = useBotPages(bot.id);
  const files = useThreadFiles(bot);
  const claude = useTrackedClaudeArtifacts(bot.id, SIDE_PANEL_LIBRARY.choice.use() === "on");
  return <LibraryTabView botId={bot.id} pages={pages} files={files} cardBot={bot} claude={{ artifacts: claude, threadId: bot.threadId }} />;
}

/** A group's Library (2026-11-03): the files of the group's open
 * conversation, and the artifacts and pages its bots made in any of the
 * group's conversations. */
export function GroupLibraryTab({ group }: { group: Group }) {
  const threads = groupThreadIds(group);
  const threadKey = [...threads].sort().join(",");
  const memberKey = [...group.memberIds].sort().join(",");
  const bots = useMemo(() => new Set(memberKey.split(",").filter(Boolean)), [memberKey]);
  // a former artifact stays with the group as before (#5396); a page by its conversation
  const pages = usePagesWhere(`group:${group.id}`, `group:${group.id}:${threadKey}:${memberKey}`, (page) => page.artifact
    ? artifactsKeptForThreads([page.artifact], threads, bots).length > 0
    : threads.has(page.threadId));
  const files = useThreadFiles(group);
  return <LibraryTabView pages={pages} files={files} />;
}

const NO_ARTIFACTS: ArtifactList = { artifacts: [], error: false, reload: () => {}, patch: () => {} };
// A person's Library has files only: when they fail, the artifact side
// reads as failed too, so the Library shows its Retry instead of nothing.
const NO_ARTIFACTS_FAILED: ArtifactList = { ...NO_ARTIFACTS, artifacts: null, error: true };

/** The files the viewer and this person have together (GET /api/people/:id/library): null while the first load is in
 * flight. A person's Library tab and their profile page (D-20261207-003) read it. */
export function usePersonLibrary(personId: string) {
  const [files, setFiles] = useState<ThreadFile[] | null>(null);
  const [error, setError] = useState(false);
  const request = useRef(0);
  const load = useCallback(() => {
    const id = ++request.current;
    setError(false);
    void api<{ files: ThreadFile[] }>(`/api/people/${encodeURIComponent(personId)}/library`)
      .then((body) => { if (id === request.current) setFiles(Array.isArray(body.files) ? body.files : []); })
      .catch(() => { if (id === request.current) setError(true); });
  }, [personId]);
  useEffect(() => { setFiles(null); load(); }, [load]);
  return { files, setFiles, error, load };
}

/** A person's Library (#2117): the files of the rooms the viewer and this
 * person both belong to, their direct conversation included
 * (GET /api/people/:id/library, server/routes/person-library.ts). Each
 * file carries its conversation; Show in chat opens its room. */
export function PersonLibraryTab({ personId, emptyText }: { personId: string; emptyText?: string }) {
  const dispatch = useStoreDispatch();
  const { files, setFiles, error, load } = usePersonLibrary(personId);
  const [status, setStatus] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const advanced = useAdvancedMode();
  const setPinned = (file: ThreadFile, pinned: boolean) => {
    if (!file.threadId) return;
    const patch = (value: boolean) => setFiles((current) => (current ?? []).map((entry) => (entry.id === file.id && entry.threadId === file.threadId ? { ...entry, pinned: value } : entry)));
    patch(pinned);
    void api(`/api/threads/${encodeURIComponent(file.threadId)}/files/${encodeURIComponent(file.id)}/pin`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ pinned }),
    }).catch((reason: unknown) => {
      patch(!pinned);
      setStatus({ tone: "error", text: reason instanceof Error ? reason.message : t("botPanel.library.pinFailed") });
    });
  };
  return (
    <PersonLibraryBody
      files={files}
      filesError={error}
      onRetryFiles={load}
      onJump={(file) => { if (file.groupId) dispatch({ type: "select", id: file.groupId }); }}
      onPinFile={setPinned}
      advanced={advanced}
      status={status}
      emptyText={emptyText}
    />
  );
}

/** The person's Library as drawn, given the loaded files (tests render it). */
export function PersonLibraryBody(props: Omit<Parameters<typeof LibraryBody>[0], "threadId" | "list" | "pages">) {
  return <LibraryBody {...props} threadId="" list={props.files === null && props.filesError ? NO_ARTIFACTS_FAILED : NO_ARTIFACTS} pages={[]} emptyText={props.emptyText ?? t("personPanel.library.empty")} />;
}

function LibraryTabView({ botId, pages, files, cardBot = null, claude }: { botId?: string; pages: CatalogPages; files: ReturnType<typeof useThreadFiles>; cardBot?: LibraryCardBot | null; claude?: ClaudeGroup }) {
  const dispatch = useStoreDispatch();
  const advanced = useAdvancedMode();
  const [status, setStatus] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const setPinned = (file: ThreadFile, pinned: boolean) => {
    files.patch(file.id, { pinned });
    void api(`/api/threads/${encodeURIComponent(files.threadId)}/files/${encodeURIComponent(file.id)}/pin`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ pinned }),
    }).catch((reason: unknown) => {
      files.patch(file.id, { pinned: !pinned });
      setStatus({ tone: "error", text: reason instanceof Error ? reason.message : t("botPanel.library.pinFailed") });
    });
  };
  return (
    <LibraryBody
      key={files.threadId}
      threadId={files.threadId}
      files={files.files}
      filesError={files.error}
      onRetryFiles={files.reload}
      onJump={files.jump}
      onPinFile={setPinned}
      list={pages.list}
      pages={pages.pages}
      onPageChange={pages.patch}
      onPageRemoved={pages.drop}
      onAskRefresh={(page) => dispatch({ type: "send", botId: page.botId, text: t("pages.refreshPrompt", { title: page.title }), dataContext: { page: { pageId: page.id, title: page.title } } })}
      advanced={advanced}
      status={status}
      botId={botId}
      cardBot={cardBot}
      claude={claude}
    />
  );
}

/** Everything the tab shows, given the loaded lists (tests render it). */
export function LibraryBody({ threadId, files, filesError = false, onRetryFiles = () => {}, onJump = () => {}, onPinFile = () => {}, list, pages = null, onPageChange = () => {}, onPageRemoved = () => {}, onAskRefresh, advanced = false, now, status = null, openMenus = false, emptyText, botId, onAddFile, cardBot = null, claude }: {
  /** The conversation of the files; a file that names its own (a person's
   * Library, several conversations) is served from that one. */
  threadId: string;
  /** null while the first load is in flight. */
  files: ThreadFile[] | null;
  filesError?: boolean;
  onRetryFiles?: () => void;
  onJump?: (file: ThreadFile) => void;
  onPinFile?: (file: ThreadFile, pinned: boolean) => void;
  list: ArtifactList;
  /** The bot's pages for this person; null while loading. */
  pages?: PublishedPageSummary[] | null;
  onPageChange?: (page: PublishedPageSummary) => void;
  onPageRemoved?: (id: string) => void;
  /** #3128: ask the bot to refresh a page someone shared. */
  onAskRefresh?: (page: PublishedPageSummary) => void;
  /** Advanced mode: a file's menu also offers Copy path. */
  advanced?: boolean;
  now?: number;
  status?: { tone: "ok" | "error"; text: string } | null;
  /** Tests: render every row menu already open. */
  openMenus?: boolean;
  /** The empty state's line; the bot's by default. */
  emptyText?: string;
  /** This Library's bot. The file picker action appears only while a composer for this bot and thread is mounted. */
  botId?: string;
  /** Add a file when there is no composer to open (a gallery, a person). */
  onAddFile?: () => void;
  /** The bot this Library belongs to, when the row has no bot of its own. */
  cardBot?: LibraryCardBot | null;
  /** The bot's claude.ai artifacts, first (the side-panel switch, lot L1e). */
  claude?: ClaudeGroup;
}) {
  const [error, setError] = useState("");
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [imageId, setImageId] = useState<string | null>(null);
  const [media, setMedia] = useState<{ file: ThreadFile; kind: "video" | "audio" } | null>(null);
  const actions = useArtifactActions(list, setError);
  const at = (file: ThreadFile) => file.threadId ?? threadId;
  const store = useStoreOptional();
  const cards: LibraryCardContext = {
    cardBot,
    bots: store?.state.bots ?? [],
    now: now ?? Date.now(),
  };

  const composerPicker = useComposerFilePicker(botId, threadId);
  const addFile = botId ? composerPicker : onAddFile;
  const loading = (files === null && !filesError) || (list.artifacts === null && !list.error);
  const arrive = useArrivalFade(loading);
  const failed = (files === null && filesError) && (list.artifacts === null && list.error);
  // #3128: pages shared in the bot's Library (the person's own and the ones
  // others shared) have a section of their own
  const isShared = (page: PublishedPageSummary) => page.botShared === true || page.sharedBy !== undefined;
  const items = libraryItems(files, list.artifacts, pages ? pages.filter((page) => !isShared(page)) : pages);
  const sharedItems = (pages ?? []).filter(isShared).sort((a, b) => b.updatedAt - a.updatedAt || a.title.localeCompare(b.title) || a.id.localeCompare(b.id))
    .map((page): LibraryItem => ({ kind: "page", key: `page:${page.id}`, at: page.updatedAt, pinned: false, page }));
  const policy = usePagesPolicy();
  const [deletingPage, setDeletingPage] = useState<PublishedPageSummary | null>(null);
  const [pageBusy, setPageBusy] = useState(false);
  const patchPage = (page: PublishedPageSummary, body: Record<string, unknown>) => {
    void api<{ page: PublishedPageSummary }>(`/api/pages/${encodeURIComponent(page.id)}`, { method: "PATCH", body: JSON.stringify(body) })
      .then((answer) => onPageChange(answer.page))
      .catch((reason: unknown) => setError(readableError(reason)));
  };
  const groups = groupLibraryItems(items, now ?? Date.now());
  const shownNote = note ?? status;
  // Pictures open in one viewer that steps through them, newest first.
  const pictures = (files ?? []).filter((file) => file.available && classifyFile(file) === "image").sort((a, b) => b.at - a.at || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const previews = pictures.map((file) => ({
    src: threadFileUrl(at(file), file.id, true),
    name: file.name,
    downloadUrl: threadFileUrl(at(file), file.id),
    downloadName: canonicalDownloadFilename({ fallback: file.name, source: file.name, mime: file.mime }),
  }));
  const imageIndex = imageId ? pictures.findIndex((file) => file.id === imageId) : -1;

  const download = (file: ThreadFile) => {
    setNote(null);
    void downloadThreadFile(at(file), file).catch((reason: unknown) =>
      setNote({ tone: "error", text: reason instanceof Error ? reason.message : t("attach.downloadFailed") }));
  };
  const open = (file: ThreadFile) => {
    if (!file.available) return;
    const kind = classifyFile(file);
    if (kind === "image") setImageId(file.id);
    else if (kind === "video" || kind === "audio") setMedia({ file, kind });
    else download(file);
  };
  const copyPath = (path: string) => {
    void copyText(path).then((result) => setNote(result === "copied"
      ? { tone: "ok", text: t("botPanel.files.copied") }
      : { tone: "error", text: t("attach.saveFailed") }));
  };

  const row = (item: LibraryItem): ReactNode => item.kind === "file"
    ? <FileRow key={item.key} threadId={at(item.file)} file={item.file} cards={cards} advanced={advanced} openMenus={openMenus} onOpen={open} onJump={onJump} onDownload={download} onCopyPath={copyPath} onPin={onPinFile} />
    : item.kind === "page"
      ? item.page.sharedBy !== undefined
        ? <SharedPageRow key={item.key} page={item.page} cards={cards} openMenus={openMenus} onDelete={setDeletingPage}
            onRefresh={(page) => {
              onAskRefresh?.(page);
              setNote({ tone: "ok", text: t("pages.refreshAsked") });
            }} />
        : <PageLibraryRow key={item.key} page={item.page} cards={cards} linkOff={!policy.linkSharing} openMenus={openMenus} onChange={onPageChange}
            onPin={(page) => patchPage(page, { pinned: page.pinned !== true })} onDelete={setDeletingPage} />
      : <ArtifactLibraryRow key={item.key} artifact={item.artifact} cards={cards} actions={actions} openMenus={openMenus} />;
  const [olderOpen, setOlderOpen] = useState(false);
  const card = (id: string, title: string, rows: LibraryItem[]) => {
    // Older starts at a few rows; "Show more" opens the rest.
    const capped = id === "older" && !olderOpen && rows.length > OLDER_PREVIEW;
    return (
      <section key={id} data-library-group={id} className="flex flex-col gap-1.5">
        <h3 className="px-0.5 text-[12px] font-medium text-ink-secondary">{title}</h3>
        <ul className="flex flex-col overflow-hidden rounded-2xl border border-hairline-weak bg-elevated">{(capped ? rows.slice(0, OLDER_PREVIEW) : rows).map(row)}</ul>
        {capped && (
          <button type="button" data-library-show-more="" onClick={() => setOlderOpen(true)}
            className="self-start rounded-md px-0.5 text-[12px] text-ink-secondary hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60">
            {t("botPanel.library.showMore")}
          </button>
        )}
      </section>
    );
  };

  return (
    <div className={cn("flex flex-col gap-4 px-4 pb-6 pt-2", arrive)} data-library="">
      {error && <p role="alert" className="text-[12px] text-danger">{error}</p>}
      {shownNote && (
        <p role={shownNote.tone === "error" ? "alert" : "status"} className={cn("text-[12px]", shownNote.tone === "error" ? "text-danger" : "text-success")}>{shownNote.text}</p>
      )}
      {loading ? (
        <SkeletonRows label={t("botPanel.library.loading")} rows={4} />
      ) : failed ? (
        <div className="flex flex-col items-center gap-2 py-10 text-center text-[13px] text-ink-secondary">
          <span role="alert">{t("botPanel.library.error")}</span>
          <button type="button" onClick={() => { onRetryFiles(); list.reload(); }} className="flex items-center gap-1.5 rounded-md border border-hairline-weak px-2.5 py-1 text-[12px] text-ink hover:bg-hover">
            <RotateCcw size={12} aria-hidden="true" /> {t("chat.retry")}
          </button>
        </div>
      ) : items.length === 0 && sharedItems.length === 0 && !claude?.artifacts.length ? (
        <EmptyState data-library-empty="" art="library" title={t("empty.library.title")} action={addFile ? { label: t("empty.library.action"), onClick: addFile } : undefined}>
          {emptyText ?? t("botPanel.library.empty")}
        </EmptyState>
      ) : (
        <>
          {botId && claude && claude.artifacts.length > 0 && (
            <ClaudeArtifactsGroup botId={botId} threadId={claude.threadId} artifacts={claude.artifacts} now={cards.now} openMenus={openMenus} />
          )}
          {groups.pinned.length > 0 && card("pinned", t("botPanel.library.pinned"), groups.pinned)}
          {sharedItems.length > 0 && card("shared", t("botPanel.library.sharedPages"), sharedItems)}
          {groups.periods.map((period) => card(period.id, t(`botPanel.library.period.${period.id}`), period.items))}
        </>
      )}
      {imageIndex >= 0 && <AttachmentPreviewDialog image={previews[imageIndex]!} images={previews} initialIndex={imageIndex} onClose={() => setImageId(null)} />}
      {media && <MediaPreviewDialog threadId={at(media.file)} file={media.file} kind={media.kind} onClose={() => setMedia(null)} />}
      <ArtifactDialogs state={actions} />
      <ConfirmDialog
        open={deletingPage !== null}
        title={t("pages.deleteTitle")}
        body={t("pages.deleteBody", { title: deletingPage?.title ?? "" })}
        confirmLabel={t("pages.delete")}
        tone="danger"
        icon={<Trash2 size={16} />}
        pending={pageBusy}
        onCancel={() => setDeletingPage(null)}
        onConfirm={() => {
          const page = deletingPage;
          if (!page) return;
          setPageBusy(true);
          void api(`/api/pages/${encodeURIComponent(page.id)}`, { method: "DELETE" })
            .then(() => { onPageRemoved(page.id); setDeletingPage(null); })
            .catch((reason: unknown) => setError(readableError(reason)))
            .finally(() => setPageBusy(false));
        }}
      />
    </div>
  );
}

const ROW_BUTTON = "flex size-7 shrink-0 items-center justify-center rounded-md text-ink-secondary transition-colors hover:bg-hover hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:cursor-not-allowed disabled:opacity-40";
/** Row actions show on hover and focus, and always on a touch screen. */
const REVEAL = "opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100 touch:opacity-100 motion-reduce:transition-none";

/** One line: the type's icon and the name, a short age, the menu and the star. */
function LibraryRow({ attr, icon, name, trail, age, pinned, pinLabel, onTogglePin, menuLabel, menu, openMenus, children }: {
  attr: Record<`data-${string}`, string>;
  icon: ReactNode;
  name: string;
  trail?: ReactNode;
  age: string;
  pinned: boolean;
  pinLabel: string;
  /** Absent: the row has no star (a page someone else shared). */
  onTogglePin?: () => void;
  menuLabel: string;
  menu: (close: () => void) => ReactNode;
  openMenus: boolean;
  /** Wrap the icon and name in a button only when the item opens. */
  children: (content: ReactNode) => ReactNode;
}) {
  return (
    <li {...attr} className="group flex min-w-0 items-center gap-1 border-b border-hairline-weak px-2.5 py-1.5 last:border-b-0">
      {children(
        <>
          <span data-morph-image="" className="flex size-6 shrink-0 items-center justify-center overflow-hidden text-ink-secondary">{icon}</span>
          <span data-morph-title="" className="min-w-0 flex-1 truncate text-[13px] text-ink" title={name}>{name}</span>
          {trail}
        </>,
      )}
      <span data-library-age="" className="shrink-0 text-[12px] tabular-nums text-ink-tertiary">{age}</span>
      <PopoverMenu className={REVEAL} buttonClass={ROW_BUTTON} label={menuLabel} icon={<MoreHorizontal size={14} />} menuLabel={name} defaultOpen={openMenus}>
        {menu}
      </PopoverMenu>
      {onTogglePin && (
        <button
          type="button"
          aria-pressed={pinned}
          aria-label={pinLabel}
          title={pinLabel}
          data-library-pin={pinned ? "on" : "off"}
          onClick={onTogglePin}
          className={cn(ROW_BUTTON, pinned ? "text-warning" : "text-ink-tertiary")}
        >
          <Star size={14} aria-hidden="true" fill={pinned ? "currentColor" : "none"} />
        </button>
      )}
    </li>
  );
}

const OPEN_BUTTON = "flex min-w-0 flex-1 items-center gap-2 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60";

function cardMascot(id: string | null, ctx: LibraryCardContext): LibraryCardBot | null {
  if (!id) return null;
  return ctx.bots.find((bot) => bot.id === id) ?? (ctx.cardBot?.id === id ? ctx.cardBot : null);
}

function LibraryByline({ bot, name }: { bot: LibraryCardBot | null; name: string }) {
  if (!name && !bot) return null;
  return (
    <span className="inline-flex min-w-0 items-center gap-1">
      {bot ? <BotAvatar bot={bot} size={18} /> : null}
      {name ? <span className="truncate">{name}</span> : null}
    </span>
  );
}

function LibraryPreview({ src }: { src: string | null }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return <PageGlyph size={48} />;
  return <img src={src} alt="" decoding="async" onError={() => setFailed(true)} className="size-full object-cover object-top" />;
}

function authorNode(name: string, bot: LibraryCardBot | null): ReactNode {
  if (!name && !bot) return null;
  return <LibraryByline bot={bot} name={name} />;
}

function fileFooter(file: ThreadFile, ctx: LibraryCardContext): LibraryCardFooter {
  const byline = libraryFileByline(file, ctx);
  return {
    kind: libraryKindLabel(libraryFileKind(file)),
    author: authorNode(byline.name, cardMascot(byline.botId, ctx)),
    when: libraryWhen(file.at),
  };
}

function namedFooter(botId: string | undefined, at: number, ctx: LibraryCardContext, sharedBy?: string): LibraryCardFooter {
  const byline = libraryPageByline({ botId, sharedBy }, ctx);
  return {
    kind: libraryKindLabel("page"),
    author: authorNode(byline.name, cardMascot(byline.botId, ctx)),
    when: libraryWhen(at),
  };
}

function pagePreviewAddress(page: PublishedPageSummary): string | null {
  if (page.artifact) return formerArtifactThumbnail(page.artifact, {});
  return libraryPagePreviewSrc(page);
}

function FileRow({ threadId, file, cards, advanced, openMenus, onOpen, onJump, onDownload, onCopyPath, onPin }: {
  threadId: string;
  file: ThreadFile;
  cards: LibraryCardContext;
  advanced: boolean;
  openMenus: boolean;
  onOpen: (file: ThreadFile) => void;
  onJump: (file: ThreadFile) => void;
  onDownload: (file: ThreadFile) => void;
  onCopyPath: (path: string) => void;
  onPin: (file: ThreadFile, pinned: boolean) => void;
}) {
  const pinned = file.pinned === true;
  const path = advanced && file.available ? copyablePath(file.localPath ?? file.path) : null;
  const pinLabel = pinned ? t("botPanel.library.unpin") : t("botPanel.library.pin");
  return (
    <LibraryRow
      attr={{ "data-library-file": file.id }}
      icon={<FileGlyph threadId={threadId} file={file} />}
      name={file.name}
      age={libraryAge(file.at, cards.now)}
      pinned={pinned}
      pinLabel={pinLabel}
      onTogglePin={() => onPin(file, !pinned)}
      menuLabel={t("botPanel.files.moreAria", { name: file.name })}
      openMenus={openMenus}
      menu={(close) => (
        <>
          <MenuItem icon={<MessageSquare size={14} />} label={t("botPanel.files.jump")} onClick={() => { close(); onJump(file); }} />
          {file.available && <MenuItem icon={<Download size={14} />} label={t("attach.download")} ariaLabel={t("botPanel.files.downloadAria", { name: file.name })} onClick={() => { close(); onDownload(file); }} />}
          {path && <MenuItem icon={<Copy size={14} />} label={t("botPanel.files.copyPath")} title={path} onClick={() => { close(); onCopyPath(path); }} />}
          <div role="group" aria-label={t("botPanel.library.details")} data-library-details="" className="mt-1 border-t border-hairline-weak px-2.5 py-1.5 text-[11.5px] leading-4 text-ink-tertiary">
            {file.size !== null && <div>{formatSize(file.size)}</div>}
            <div>{libraryFileSourceLabel(file.source)}</div>
          </div>
        </>
      )}
    >
      {(content) => !file.available ? (
        <span title={t("botPanel.files.unavailableHint")} className={cn(OPEN_BUTTON, "opacity-60")}>{content}</span>
      ) : (
        <FileHover threadId={threadId} file={file} card={() => (
          <FilePreviewCard threadId={threadId} file={file} library={fileFooter(file, cards)} />
        )}>{(anchor) => (
          <button
            type="button"
            {...(anchor ?? {})}
            onClick={(event) => { anchor?.onClick(event); if (!event.defaultPrevented) onOpen(file); }}
            aria-label={t("botPanel.files.openAria", { name: file.name })}
            className={OPEN_BUTTON}
          >
            {content}
          </button>
        )}</FileHover>
      )}
    </LibraryRow>
  );
}

/** A former artifact (D-20261209-036): a page like the others, with its own
 * frame, refresh and window. */
function ArtifactLibraryRow({ artifact, cards, actions, openMenus }: { artifact: ArtifactSummary; cards: LibraryCardContext; actions: ArtifactActions; openMenus: boolean }) {
  const opener = useRef<HTMLButtonElement>(null);
  const open = (fromRow = false) => {
    if (fromRow) armPageMorph("library", artifact.id, opener.current, null, false);
    if (artifact.popped) actions.closeWindow(artifact);
    setLibraryPage({ kind: "artifact", artifactId: artifact.id, botId: artifact.botId, title: artifact.title, threadId: artifact.threadId, opener: opener.current });
  };
  const status = artifactStatus(artifact, cards.now);
  const pinned = artifact.favorite;
  const pinLabel = pinned ? t("botPanel.library.unpin") : t("botPanel.library.pin");
  const footer = namedFooter(artifact.botId, artifact.updatedAt, cards);
  return (
    <LibraryRow
      attr={{ "data-artifact-row": artifact.id }}
      icon={<PageRowGlyph page={formerArtifactPage(artifact)} />}
      name={artifact.title}
      age={libraryAge(artifact.updatedAt, cards.now)}
      trail={status.tone === "muted" ? null : (
        <span data-artifact-status={artifact.refresh.state} title={status.detail ? `${status.text} ${status.detail}` : status.text} className={cn("size-1.5 shrink-0 rounded-full", status.tone === "danger" ? "bg-danger" : "bg-warning")} />
      )}
      pinned={pinned}
      pinLabel={pinLabel}
      onTogglePin={() => actions.toggleFavorite(artifact)}
      menuLabel={t("artifacts.moreAria", { title: artifact.title })}
      openMenus={openMenus}
      menu={(close) => (
        <>
          <MenuItem icon={<AppWindow size={14} />} label={t("pages.open")} onClick={() => { close(); open(); }} />
          <MenuItem icon={<Columns2 size={14} />} label={t("artifacts.openBeside")} onClick={() => { close(); actions.open(artifact); }} />
          <MenuItem icon={<AppWindow size={14} />} label={t("artifacts.openWindow")} onClick={() => { close(); actions.openWindow(artifact); }} />
          {artifact.popped && canOpenArtifactInOwnWindow() && (
            <MenuItem icon={<X size={14} />} label={t("artifacts.closeWindow")} onClick={() => { close(); actions.closeWindow(artifact); }} />
          )}
          {artifact.source && (
            <MenuItem icon={<RefreshCw size={14} />} label={t("artifacts.refreshNow")} disabled={actions.refreshing.has(artifact.id)} onClick={() => { close(); actions.refresh(artifact); }} />
          )}
          <MenuItem icon={<Trash2 size={14} />} label={t("artifacts.delete")} onClick={() => { close(); actions.remove(artifact); }} />
        </>
      )}
    >
      {(content) => (
        <FileHover card={() => (
          <FilePreviewCard title={artifact.title} preview={<LibraryPreview src={formerArtifactThumbnail(artifact, {})} />} library={footer} />
        )}>{(anchor) => (
          <button type="button" {...(anchor ?? {})}
            ref={(node) => { opener.current = node; anchor?.ref(node); }}
            onClick={(event) => { anchor?.onClick(event); if (!event.defaultPrevented) open(true); }} aria-label={t("artifacts.openAria", { title: artifact.title })} className={OPEN_BUTTON}>
            {content}
          </button>
        )}</FileHover>
      )}
    </LibraryRow>
  );
}

type ClaudeGroup = { artifacts: TrackedClaudeArtifact[]; threadId: string };

/** The bot's claude.ai artifacts (lot L1e): one row each, named with the chat
 * card's own title; a click reads it live in the panel, else the browser. */
function ClaudeArtifactsGroup({ botId, threadId, artifacts, now, openMenus }: { botId: string; threadId: string; artifacts: TrackedClaudeArtifact[]; now: number; openMenus: boolean }) {
  const browser = (url: string) => { void openExternalLink(url).catch(() => undefined); };
  const open = (artifact: TrackedClaudeArtifact, opener: HTMLElement) => {
    const title = artifact.title || t("rich.claudeArtifact.title");
    if (!openSideArtifact({ url: artifact.url, title, botId, threadId, opener })) browser(artifact.url);
  };
  return (
    <section data-library-group="claude" className="flex flex-col gap-1.5">
      <h3 className="px-0.5 text-[12px] font-medium text-ink-secondary">{t("rich.claudeArtifact.title")}</h3>
      <ul className="flex flex-col overflow-hidden rounded-2xl border border-hairline-weak bg-elevated">
        {artifacts.map((artifact) => {
          const name = artifact.title || t("rich.claudeArtifact.title");
          return (
            <LibraryRow key={artifact.url} attr={{ "data-claude-artifact-row": artifact.url }} icon={<Globe size={15} aria-hidden="true" />}
              name={name} age={artifact.seenAt ? libraryAge(artifact.seenAt, now) : ""} pinned={false} pinLabel=""
              menuLabel={t("artifacts.moreAria", { title: name })} openMenus={openMenus}
              menu={(close) => <MenuItem icon={<SquareArrowOutUpRight size={14} />} label={t("pages.share.browser")} onClick={() => { close(); browser(artifact.url); }} />}>
              {(content) => (
                <button type="button" data-claude-artifact-library-open="" aria-label={t("rich.artifact.aria", { title: name })}
                  onClick={(event) => open(artifact, event.currentTarget)} className={OPEN_BUTTON}>
                  {content}
                </button>
              )}
            </LibraryRow>
          );
        })}
      </ul>
    </section>
  );
}

/** #3184: the row's Share popover, drawn on top of the page (a portal under
 * the row, right-aligned) rather than inside the row's open button and the
 * list's clipped frame. Its events stop here: a click in it never opens the
 * page. */
function RowPopover({ children }: { children: ReactNode }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [style, setStyle] = useState<CSSProperties | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const row = anchor.current?.closest("li") ?? anchor.current;
      if (!row) return;
      const rect = row.getBoundingClientRect();
      const top = Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 160));
      setStyle({ position: "fixed", top, right: Math.max(8, window.innerWidth - rect.right), maxHeight: window.innerHeight - top - 8, overflowY: "auto" });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, []);
  const stop = (event: { stopPropagation(): void }) => event.stopPropagation();
  return (
    <span ref={anchor} data-library-share-anchor="" className="contents">
      {style && createPortal(
        <div data-library-share-layer="" style={style} className="z-[60] rounded-2xl" onClick={stop} onPointerDown={stop} onKeyDown={stop}>{children}</div>,
        document.body,
      )}
    </span>
  );
}

/** The row and its Open menu item resolve the same Library destination. Share uses the page popover. */
function PageLibraryRow({ page, cards, linkOff, openMenus, onChange, onPin, onDelete }: {
  page: PublishedPageSummary;
  cards: LibraryCardContext;
  linkOff: boolean;
  openMenus: boolean;
  onChange: (page: PublishedPageSummary) => void;
  onPin: (page: PublishedPageSummary) => void;
  onDelete: (page: PublishedPageSummary) => void;
}) {
  const [sharing, setSharing] = useState(false);
  const pinned = page.pinned === true;
  const pinLabel = pinned ? t("botPanel.library.unpin") : t("botPanel.library.pin");
  const opener = useRef<HTMLButtonElement>(null);
  const title = page.title || t("pages.untitled");
  const open = (fromRow = false) => {
    if (fromRow) armPageMorph("library", page.id, opener.current, null, false);
    setLibraryPage({ kind: "page", pageId: page.id, botId: page.botId, threadId: page.threadId, title: page.title, opener: opener.current });
  };
  const footer = namedFooter(page.botId, page.updatedAt, cards);
  return (
    <LibraryRow
      attr={{ "data-library-page": page.id }}
      icon={<PageRowGlyph page={page} />}
      name={title}
      age={libraryAge(page.updatedAt, cards.now)}
      trail={sharing || page.botShared === true ? (
        <span className="relative flex items-center">
          {page.botShared === true && <Users size={12} data-page-bot-shared="" className="text-ink-secondary" aria-label={t("pages.share.bot.shared")} />}
          {sharing && (
            <RowPopover>
              <PageSharePopover page={page} version={page.currentVersion ?? page.versions.at(-1)?.n ?? 1} linkOff={linkOff} onChange={onChange} onClose={() => setSharing(false)} />
            </RowPopover>
          )}
        </span>
      ) : null}
      pinned={pinned}
      pinLabel={pinLabel}
      onTogglePin={() => onPin(page)}
      menuLabel={t("pages.moreAria", { title: page.title })}
      openMenus={openMenus}
      menu={(close) => (
        <>
          <MenuItem icon={<AppWindow size={14} />} label={t("pages.open")} onClick={() => { close(); open(); }} />
          {!page.conversationOnly && <MenuItem icon={<Share size={14} />} label={t("pages.shareMenu")} onClick={() => { close(); setSharing(true); }} />}
          <MenuItem icon={<Trash2 size={14} />} label={t("pages.deleteMenu")} onClick={() => { close(); onDelete(page); }} />
        </>
      )}
    >
      {(content) => (
        <FileHover card={() => (
          <FilePreviewCard title={title} preview={<LibraryPreview src={pagePreviewAddress(page)} />} library={footer} />
        )}>{(anchor) => (
          <button type="button" data-page-open {...(anchor ?? {})}
            ref={(node) => { opener.current = node; anchor?.ref(node); }}
            onClick={(event) => { anchor?.onClick(event); if (!event.defaultPrevented) open(true); }} aria-label={t("pages.cardOpen", { title: page.title })} className={OPEN_BUTTON}>
            {content}
          </button>
        )}</FileHover>
      )}
    </LibraryRow>
  );
}

/** A page someone else shared in this bot's Library (#3128): you read it
 * through the reader on the main stage and ask the bot to refresh it; its creator and the
 * bot's owner remove it. */
function SharedPageRow({ page, cards, openMenus, onRefresh, onDelete }: {
  page: PublishedPageSummary;
  cards: LibraryCardContext;
  openMenus: boolean;
  onRefresh: (page: PublishedPageSummary) => void;
  onDelete: (page: PublishedPageSummary) => void;
}) {
  const name = page.title || t("pages.untitled");
  const link = pageReadingUrl(page.url);
  const opener = useRef<HTMLButtonElement>(null);
  const open = () => {
    if (link) setLibraryPage({ kind: "reader", title: name, path: `${new URL(link).pathname}?library=1`, opener: opener.current });
  };
  const footer = namedFooter(page.botId, page.updatedAt, cards, page.sharedBy);
  return (
    <LibraryRow
      attr={{ "data-library-page": page.id, "data-library-shared-page": page.id }}
      icon={<PageRowGlyph page={page} />}
      name={name}
      age={libraryAge(page.updatedAt, cards.now)}
      trail={page.sharedBy ? <span className="shrink-0 truncate text-[11.5px] text-ink-tertiary" data-page-shared-by="">{t("pages.sharedBy", { name: page.sharedBy })}</span> : null}
      pinned={false}
      pinLabel=""
      menuLabel={t("pages.moreAria", { title: page.title })}
      openMenus={openMenus}
      menu={(close) => (
        <>
          {link && <MenuItem icon={<AppWindow size={14} />} label={t("pages.open")} onClick={() => { close(); open(); }} />}
          <MenuItem icon={<RefreshCw size={14} />} label={t("pages.refreshShared")} onClick={() => { close(); onRefresh(page); }} />
          {page.canRemove === true && <MenuItem icon={<Trash2 size={14} />} label={t("pages.deleteMenu")} onClick={() => { close(); onDelete(page); }} />}
        </>
      )}
    >
      {(content) => !link ? (
        <span className={cn(OPEN_BUTTON, "opacity-60")}>{content}</span>
      ) : (
        <FileHover card={() => (
          <FilePreviewCard title={name} preview={<LibraryPreview src={pagePreviewAddress(page)} />} library={footer} />
        )}>{(anchor) => (
          <button type="button" data-page-open {...(anchor ?? {})}
            ref={(node) => { opener.current = node; anchor?.ref(node); }}
            onClick={(event) => { anchor?.onClick(event); if (!event.defaultPrevented) open(); }} aria-label={t("pages.cardOpen", { title: page.title })} className={OPEN_BUTTON}>
            {content}
          </button>
        )}</FileHover>
      )}
    </LibraryRow>
  );
}
