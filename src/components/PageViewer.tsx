import { PanelRetry } from "./page-mode-panels/PageModePanel";
// A published page, open (2026-10-28, the reference design's page view):
// over its conversation as a full panel (ChatView), or in a system window of
// its own (ArtifactStandaloneWindow). Where it opens is decided in one place,
// openPage (src/lib/open-page.ts), for the card, the Library, Settings and
// « Open in a window ». Never a window drawn inside Sagax. One surface for
// both, and one frame (PageFrame, also the card's thumbnail), so they show
// the same page and offer the same actions:
//   - click the title to rename the page;
//   - one round Options menu and Close (D-20261211-020). Active modes
//     show their icon and a check. Escape leaves the menu before the mode.
//   - the page itself, whole and interactive, in the app's theme.
// Earlier lots (Grok Bot parity R8, chat rows 31 to 34) are all still here:
// rename, versions, the person's own edit, comments, the annotation mode
// that sends numbered notes to the bot, and Present. Sharing is the Share
// popover (src/components/PageShare.tsx), the one place for it. A page that
// refreshes itself opens here too (D-20261211-001): Refresh now in Options,
// its refresh state under it, its new data handed to its frame in place
// (src/components/PageSource.tsx).
//
// The page uses the server's preview wrapper and sandboxed frame. When the
// catalogue only grants artifact visibility, PageArtifactFrame uses the
// artifact route and widget sandbox. Inside the app the wrapper
// draws no banner (the app's own frame names the page) and keeps the page's
// place: its frame reports how far down it is (a number, only from that very
// frame), and a redraw (the bot's new version) starts there again. In
// annotation mode the frame runs the server's annotation script, which only
// posts to this window; a message counts only when it comes from that very
// frame, and its fields are plain text (parseAnnotationMessage). Nothing
// reaches a bot until the person presses Send.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Download, Highlighter, History, Loader2, Maximize2, MessageSquare, Minimize2, Palette, PanelLeftClose, PanelLeftOpen, PanelsTopLeft, Pencil, Pin, PinOff, Play, RefreshCw, Share, XCircle } from "lucide-react";

import { cn } from "@/lib/cn";
import { fadeOwnWindow } from "@/lib/morph-transition";
import { t } from "@/lib/i18n";
import { formatTimeOfDay } from "@/lib/time-of-day";
import { relativeTime } from "@/lib/memory";
import { PageArtifactFrame } from "./PageArtifactFrame";
import { PageFrame, PageFrameSwap } from "./PageFrame";
import { PageGlyph, PageUnavailable } from "./PageUnavailable";
import { PageFullscreenButton, PageHeader } from "./PageHeader";
import { PageCanvasTools, PageModesBar, PageTabTrailing, paneBar, type PagePanelToggle } from "./PageTabParts";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { ChatBottomEdge } from "./ChatHeaderBar";
import { usePageBar } from "./artifacts/PageWindowChrome";
import { useOsFullscreen } from "@/hooks/use-os-fullscreen";
import { pagePlace, rememberPagePlace } from "@/lib/open-page";
import { acceptPageOpen } from "@/lib/sandboxed-open";
import { usePagePin } from "@/lib/web-panel-preferences";
import { api } from "@/state/store";
import { useStoreDispatch } from "@/state/store-selector";
import {
  PAGE_SCROLL_INSET_MESSAGE,
  PAGE_LIMITS,
  parseAnnotationMessage,
  parseScrollMessage,
  type PublishedPageSummary,
} from "../../shared/published-pages";
import { needsLinkConfirm, pageErrorText, pageGone, previewSrc, saveFile, usePagesPolicy } from "./page-controls";
import { parsePageModeExit, parsePageSelectionMessage } from "../../shared/page-selection";
import { PageOptions } from "./PageOptions";
import { PageModeStatus, type PageAction } from "./PageToolbar";
import {
  PAGE_MODE_LABEL,
  pageModeFullscreen,
  pageModePanel,
  type PageMode,
  type PageReadingPlace,
} from "./page-toolbar-mode";
import { usePageToolbarMode } from "./PageViewer.tsx-parts/usePageToolbarMode";
import { PageSharePopover } from "./PageShare";
import { PageModeSide } from "./page-mode-panels/PageModeSide";
import { designSwatches, MAX_ANNOTATIONS, republishBody, type Annotation, type DesignSystemEntry } from "./page-mode-panels/page-mode-data";
import { useWidgetTheme } from "./WidgetFrame";
import { usePageSkin } from "@/lib/page-look-sync";
import { PageCapabilityStrip, useCapabilityStripVisible, usePageCapabilityBroker } from "./PageCapabilityStrip";
import { PageSelectionAsk } from "./PageSelectionAsk";
import { followedVersion, PageEditUndo, PageUpdatedLine, undoEditPlan, type PageEdit } from "./PageEditUndo";
import { acceptTyping, pushPageData, usePageLiveUpdates } from "@/lib/page-live-updates";
import { shellCover, useMarkedRef } from "@/lib/shell-facts";
import { PageSourceLine, usePageSource } from "./PageSource";
import type { PageContextRef } from "../../shared/data-context";

export { needsLinkConfirm, pageErrorText, PageFrame };

// the side panels' shapes and helpers live beside the panels
export { MAX_ANNOTATIONS, republishBody, designSwatches, type Annotation, type DesignSystemEntry };

/** A message from the preview: kept only when it comes from the frame inside
 * this viewer's wrapper and parses; the same number twice is one. Pure. */
export function acceptAnnotation(list: Annotation[], event: { source: unknown; data: unknown }, frame: Window | null): Annotation[] {
  if (!frame || event.source !== frame) return list;
  const parsed = parseAnnotationMessage(event.data);
  if (!parsed || list.length >= MAX_ANNOTATIONS || list.some((entry) => entry.n === parsed.n)) return list;
  const { n, ...anchor } = parsed;
  return [...list, { n, anchor, note: "" }];
}

/** A scroll report from the preview: kept only when it comes from the frame
 * inside this viewer's wrapper. Pure. */
export function acceptScroll(event: { source: unknown; data: unknown }, frame: Window | null): number | null {
  if (!frame || event.source !== frame) return null;
  return parseScrollMessage(event.data);
}

/** The version a page opens on: the one asked for, else the newest the bot
 * or the person made (the page as it is now), else none. Pure. */
export function pageVersionToShow(page: Pick<PublishedPageSummary, "versions" | "currentVersion"> | null, asked?: number | null): number | null {
  if (!page) return asked ?? null;
  if (asked && page.versions.some((entry) => entry.n === asked)) return asked;
  return page.versions.at(-1)?.n ?? page.currentVersion ?? null;
}

/** A newer version than the one on screen, when the conversation names one
 * (the bot changed the open page): the page is drawn again with it. Pure. */
export function newerVersion(shown: number | null, latest: number | undefined): number | null {
  return latest !== undefined && (shown === null || latest > shown) ? latest : null;
}

/** The title a rename sends: one line, trimmed; null for nothing to send
 * (empty, or the same title). Pure. */
export function renameTitle(draft: string, current: string): string | null {
  const title = draft.replace(/\s+/g, " ").trim().slice(0, PAGE_LIMITS.title);
  return title && title !== current ? title : null;
}

const errorText = pageErrorText;

// the page's glyph and its "cannot be drawn" view live beside this file
export { PageGlyph, PageUnavailable };

/** The title pill: a click turns it into a field; Enter saves, Escape or
 * leaving it without a change cancels. */
export function PageTitlePill({ title, busy, onRename, glyph, conversation }: { conversation?: string; title: string; busy?: boolean; onRename?(title: string): Promise<boolean> | boolean; glyph?: ReactNode }) {
  const [draft, setDraft] = useState<string | null>(null);
  const save = async () => {
    const next = draft === null ? null : renameTitle(draft, title);
    if (next === null) return setDraft(null);
    if (await onRename?.(next)) setDraft(null);
  };
  const pillClass = "flex h-9 min-w-0 max-w-full items-center gap-2 rounded-full border border-hairline/50 bg-raised px-3 text-[13px] font-medium text-ink shadow-sm";
  const label = <>{glyph ?? <PageGlyph size={18} />}<span data-morph-title="" className="min-w-0 truncate">{conversation || title || t("pages.untitled")}</span></>;
  if (!onRename) return <span className={pillClass}>{label}</span>;
  if (draft === null) {
    return (
      <button type="button" data-page-title aria-label={t("pages.rename")} title={t("pages.rename")} onClick={() => setDraft(title)}
        className={cn(pillClass, "hover:bg-raised-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent")}>
        {label}
      </button>
    );
  }
  return (
    <form data-page-title-edit className="flex h-9 min-w-0 max-w-full items-center gap-2 rounded-full border border-accent/60 bg-raised px-3 shadow-sm"
      onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <PageGlyph size={18} />
      <input autoFocus aria-label={t("pages.rename")} value={draft} maxLength={PAGE_LIMITS.title} disabled={busy}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setDraft(null); } }}
        onBlur={() => { if (renameTitle(draft, title) === null) setDraft(null); }}
        onFocus={(event) => event.currentTarget.select()}
        className="w-[min(40vw,320px)] min-w-0 bg-transparent text-[13px] font-medium text-ink outline-none" />
      <Pencil size={13} aria-hidden="true" className="shrink-0 text-ink-secondary" />
    </form>
  );
}

/** The last refresh, in Options: relative, exact in the tooltip. */
function PageRefreshed({ at }: { at: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);
  const exact = new Date(at).toLocaleString();
  return (
    <span data-page-refreshed title={t("pages.lastRefreshAt", { at: exact })}
      className="block px-2 pt-1 text-[11.5px] leading-4 text-ink-tertiary">
      {t("pages.lastRefresh", { when: relativeTime(at, now) })}
    </span>
  );
}

export interface PageSurfaceProps {
  pageId: string;
  /** The version to show first; else the newest. */
  version?: number;
  /** The title the card knew, shown until the page answers. */
  initialTitle?: string;
  /** The newest version the conversation names for this page: when the bot
   * proposes a new one, the page is drawn again with it, at the same place. */
  latestVersion?: number;
  onClose(): void;
  /** The X's name: where it goes back to (Back to chat unless said). */
  closeLabel?: string;
  backToThread?: boolean;
  focusClose?: boolean;
  onChange?(page: PublishedPageSummary): void;
  /** Extra entries of « ⋯ » (Open in a window). */
  extraAction?: PageAction | null;
  /** "Install on this computer" in the bar, for an app of this person
   * (#6601, #6606): shown only where it can work. Absent: no action. */
  install?: PageAction | null;
  /** The page over its conversation: the top bar's chat toggle puts the
   * conversation beside the page and takes it away (#4099). Absent in a
   * window of its own, where no conversation is there to show. */
  chat?: PageChatToggle;
  /** Drawn over the page, at the bottom (the conversation's composer). */
  footer?: ReactNode;
  scrollEndInset?: number;
  /** Ask the bot about a selected passage, in place (#4099): the person's
   * own page over their conversation with its bot. Absent elsewhere (a
   * window of its own, a reading link). */
  ask?: PageAsk;
  /** A window of its own, with no conversation beside it: Options shows when
   * the page last changed. "quiet": no last-refresh caption (an app
   * open from My apps keeps the conversation's bar, D-20261207-005). Every
   * open page follows its new versions and data (usePageLiveUpdates). */
  follow?: boolean | "quiet";
  className?: string;
  /** The bot panel's reading (M-20261216-012): Back at the bar's start, and
   * Escape goes back one level instead of closing. */
  lead?: ReactNode;
  onEscape?(): void;
  /** The bot panel, at the pane's top right where the layout draws the head as a tab (lot D3c). */
  panel?: PagePanelToggle;
}

export interface PageChatToggle {
  /** The conversation is beside the page. */
  open: boolean;
  /** The host is too narrow to put it beside (the page then covers it):
   * the toggle is not drawn while the conversation is not beside. */
  disabled?: boolean;
  onToggle(): void;
}

export interface PageAsk {
  avatar: ReactNode;
  botName: string;
  /** The bot's conversation is working. */
  working: boolean;
  /** Send the words as the person's message in the bot's conversation, about
   * this page and its selected passage. */
  onSend(text: string, page: PageContextRef): void;
  /** Conversation that receives the cite chip on the main composer (#5464). */
  threadId?: string;
}

export function PageSurface({ pageId, version: initialVersion, initialTitle = "", latestVersion, onClose, closeLabel, backToThread, focusClose, onChange, extraAction, install, chat, footer, scrollEndInset, ask, follow = false, className, lead, onEscape, panel: botPanel }: PageSurfaceProps) {
  const dispatch = useStoreDispatch();
  const layoutPage = useInterfaceLayout().page;
  const policy = usePagesPolicy();
  const [page, setPage] = useState<PublishedPageSummary | null>(null);
  const [version, setVersion] = useState<number | null>(initialVersion ?? null);
  const [mode, setMode] = useState<PageMode | null>(null);
  const panel = pageModePanel(mode);
  const [preview, setPreview] = useState<{ path: string; version: number } | null>(null);
  const previewPath = preview?.path;
  const copy = page && preview ? new Date(page.versions.find(entry => entry.n === preview.version)?.createdAt ?? page.updatedAt) : null;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [sent, setSent] = useState(false);
  const [reloads, setReloads] = useState(0);
  const [sharing, setSharing] = useState(false);
  // the page was deleted (or is not this person's): said once, no spinner
  const [gone, setGone] = useState(false);
  // the page or its version could not be asked: no endless spinner either
  const [failed, setFailed] = useState(false);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const coverRef = useMarkedRef(rootRef, shellCover);
  const selectionRef = useRef<PageReadingPlace["selection"]>(null);
  useLayoutEffect(() => { fadeOwnWindow(rootRef.current); }, []);
  const look = useWidgetTheme(rootRef);
  const theme = look.scheme;
  // OS fullscreen of the page's window (#2043): Electron setFullScreen or the
  // Fullscreen API; the label follows enter/leave-full-screen.
  const { fullscreen, set: setFullscreen } = useOsFullscreen();
  // the person's skin goes with the theme: the page's default theme takes it
  const skin = usePageSkin(look);

  // own desktop window only: always-on-top via the narrow preload (#2046)
  const windowSelf = typeof window !== "undefined" ? window.artifactWindowSelf : undefined;
  const [alwaysOnTop, setAlwaysOnTop] = useState(false);
  useEffect(() => {
    if (!follow || !windowSelf) return;
    let live = true;
    void windowSelf.isAlwaysOnTop().then((on) => { if (live) setAlwaysOnTop(on === true); }).catch(() => undefined);
    return () => { live = false; };
  }, [follow, windowSelf]);
  const toggleAlwaysOnTop = useCallback(() => {
    if (!windowSelf) return;
    const next = !alwaysOnTop;
    setAlwaysOnTop(next);
    void windowSelf.setAlwaysOnTop(next).then((ok) => {
      if (!ok) setAlwaysOnTop(!next);
    }).catch(() => setAlwaysOnTop(!next));
  }, [alwaysOnTop, windowSelf]);

  // the caller's handler may change on every render: read it from a ref, so
  // loading the page never runs again because of it
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const [refreshedAt, setRefreshedAt] = useState<number | null>(null);
  const update = useCallback((next: PublishedPageSummary) => {
    setRefreshedAt(Date.now());
    setPage(next);
    onChangeRef.current?.(next);
  }, []);

  const [retry, setRetry] = useState(0);
  const load = useCallback((asked?: number | null) => {
    let live = true;
    api<{ page: PublishedPageSummary }>(`/api/pages/${encodeURIComponent(pageId)}`)
      .then((answer) => {
        if (!live) return;
        update(answer.page);
        setVersion((current) => pageVersionToShow(answer.page, asked ?? current));
      })
      .catch((cause) => {
        if (!live) return;
        if (pageGone(cause)) setGone(true);
        else { setError(errorText(cause)); setFailed(true); }
      });
    return () => { live = false; };
  }, [pageId, update]);
  useEffect(() => load(initialVersion ?? null), [load, initialVersion, retry]);

  // a new version of this page, as the app's live stream says (D-20261210-026):
  // the newest one this person is given, asked with their own rights
  const [followed, setFollowed] = useState<number | undefined>(undefined);
  const askNewest = useCallback(() => {
    api<{ page: PublishedPageSummary }>(`/api/pages/${encodeURIComponent(pageId)}`)
      .then((answer) => { update(answer.page); setFollowed(answer.page.versions.at(-1)?.n); })
      .catch(() => { /* the next change asks again */ });
  }, [pageId, update]);
  // the person typed in the page and did not save it: a new drawing waits for their click
  const typingRef = useRef(false);
  const [held, setHeld] = useState<"version" | "redraw" | null>(null);

  // the bot or the person changed this page: show its new version, at the same place
  // (a version the person sent back with Undo is not drawn again)
  const skippedRef = useRef(0);
  const newer = followedVersion(newerVersion(version, Math.max(latestVersion ?? 0, followed ?? 0) || undefined), skippedRef.current);
  // the version the person last asked about from the page, and what the bot
  // answered with: the one line that says so, with Undo
  const askedFromRef = useRef<number | null>(null);
  const [edited, setEdited] = useState<PageEdit | null>(null);
  useEffect(() => {
    if (newer === null || !page) return;
    if (typingRef.current) {
      setHeld("version");
      return;
    }
    const from = askedFromRef.current;
    if (from !== null && newer > from) {
      askedFromRef.current = null;
      setEdited({ from, to: newer });
    }
    return load(newer);
  }, [newer, page === null, load]);
  const undoEdit = async () => {
    if (!edited || !page) return;
    const plan = undoEditPlan(page, edited);
    skippedRef.current = Math.max(skippedRef.current, edited.to, latestVersion ?? 0, followed ?? 0);
    if (plan.republish) {
      const answer = await call<{ page: PublishedPageSummary }>("/publish", { method: "POST", body: JSON.stringify(republishBody(page, edited.from)) });
      if (!answer) return;
      update(answer.page);
    } else if (plan.decline) {
      const answer = await call<{ page: PublishedPageSummary }>("/decline", { method: "POST", body: JSON.stringify({ version: edited.to }) });
      if (answer) update(answer.page);
    }
    setVersion(edited.from);
    setEdited(null);
  };

  const artifactPreview = page?.artifactPreview === true;
  useEffect(() => {
    if (version === null || artifactPreview) return;
    let live = true;
    api<{ version: { previewPath: string } }>(`/api/pages/${encodeURIComponent(pageId)}/versions/${version}`)
      .then((answer) => {
        if (!live) return;
        // only the page's own preview address is ever framed (previewSrc)
        if (previewSrc(answer.version.previewPath)) { setPreview({ path: answer.version.previewPath, version }); setFailed(false); }
        else setFailed(true);
      })
      .catch((cause) => {
        // a deleted page is said by the page's own answer (gone wins)
        if (live) { setError(errorText(cause)); setFailed(true); }
      });
    return () => { live = false; };
  }, [pageId, version, reloads, artifactPreview, retry]);

  const annotating = panel === "annotate";
  const ownWindow = follow && Boolean(windowSelf);
  // in its own window the bar is a row above the app, never over it (M-20261207-027)
  // the layout's pane is beside the conversation; in its own window the bar keeps the window's row and its inset
  const bar = paneBar(usePageBar(ownWindow), layoutPage.header === "tab" && !ownWindow);
  const innerFrame = useCallback(() => {
    // the page's own frame, inside this viewer's wrapper, and nothing else
    try {
      return frameRef.current?.contentWindow?.frames[0] ?? null;
    } catch {
      return null;
    }
  }, []);
  const sendScrollEndInset = useCallback(() => {
    if (scrollEndInset !== undefined) {
      innerFrame()?.postMessage({ type: PAGE_SCROLL_INSET_MESSAGE, v: 1, pixels: scrollEndInset }, "*");
    }
  }, [innerFrame, scrollEndInset]);
  useEffect(sendScrollEndInset, [sendScrollEndInset]);
  // what the page may ask of Sagax (#3413): the same broker as the reading link's
  const broker = usePageCapabilityBroker({ pageId, drawn: `${version ?? ""}:${reloads}`, ...(version !== null ? { version } : {}), preview: () => frameRef.current, frame: innerFrame });
  const capsShown = useCapabilityStripVisible(broker);
  // a page that refreshes itself: its refresh, its lease, its new data through its wrapper (D-20261211-001)
  const source = usePageSource(page, useCallback(() => frameRef.current, []));
  // new data: into the frame when the page watches it, else drawn again at the same place
  usePageLiveUpdates(pageId, {
    onVersion: askNewest,
    onData: (frame) => {
      if (source) return source.dataChanged();
      if (pushPageData(frame, broker)) return;
      if (typingRef.current) setHeld((what) => what ?? "redraw");
      else setReloads((count) => count + 1);
    },
  });
  const reloadHeld = () => {
    typingRef.current = false;
    setHeld(null);
    if (held === "version" && newer !== null) load(newer);
    else setReloads((count) => count + 1);
  };
  // Mode enter, leave, place restore and Escape live beside this file so it
  // stays under its line pin (D-20261210-029). The OS path that ends full
  // screen does not clear the sent flag.
  const { applyMode, leaveMode, restoreFramePlace } = usePageToolbarMode({
    pageId,
    mode,
    setMode,
    selectionRef,
    innerFrame,
    fullscreen,
    setFullscreen,
    rootRef,
    onClose: onEscape ?? onClose,
    onApplied: (next) => {
      setSent(false);
      if (next !== "annotate") setAnnotations([]);
    },
    onLeft: () => setSent(false),
  });

  useEffect(() => {
    const listen = (event: MessageEvent) => {
      void broker.onMessage(event);
      // a frame that read data opens only the links its data named without a question
      if (broker.guardOpen(event)) return;
      if (acceptPageOpen(event)) return;
      const frame = innerFrame();
      const typing = acceptTyping(event, frame);
      if (typing !== null) { typingRef.current = typing; return; }
      const y = acceptScroll(event, frame);
      if (y !== null) rememberPagePlace(pageId, y);
      else if (annotating) setAnnotations((list) => acceptAnnotation(list, event, frame));
      if (!frame || event.source !== frame) return;
      const selection = parsePageSelectionMessage(event.data);
      if (selection) selectionRef.current = selection.anchor;
      if (mode && parsePageModeExit(event.data) && !rootRef.current?.closest("[inert]")) leaveMode();
    };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, [annotating, pageId, broker, innerFrame, mode, leaveMode]);

  const call = async <T,>(path: string, init: RequestInit): Promise<T | null> => {
    setBusy(true);
    setError("");
    try {
      return await api<T>(`/api/pages/${encodeURIComponent(pageId)}${path}`, init);
    } catch (cause) {
      setError(errorText(cause));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const rename = async (title: string) => {
    const answer = await call<{ page: PublishedPageSummary }>("", { method: "PATCH", body: JSON.stringify({ title }) });
    if (answer) update(answer.page);
    return Boolean(answer);
  };

  const exportVersion = async () => {
    if (!shown) return;
    const answer = await call<{ filename: string; html: string }>(`/versions/${shown.n}/export?theme=${theme === "dark" ? "dark" : "light"}`, { method: "GET" });
    if (answer) saveFile(answer.filename, answer.html);
  };

  const shown = page?.versions.find((entry) => entry.n === version);
  // the place is read once per drawing: scrolling never reloads the frame
  const src = useMemo(
    () => (previewPath ? previewSrc(previewPath, { annotate: annotating, bare: true, theme, skin, y: pagePlace(pageId), appearance: page?.appearance === "own" ? "own" : "application" }) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [previewPath, annotating, theme, skin, pageId, reloads, page?.appearance],
  );
  const title = page?.title ?? initialTitle;
  // Top-bar pin (#5463): separate from Library page.pinned.
  const pin = usePagePin(
    { pageId, botId: page?.botId ?? "", threadId: page?.threadId ?? "" },
    title,
  );
  const inFullscreen = fullscreen || pageModeFullscreen(mode);
  const canPin = Boolean(page?.botId && page?.threadId);
  const commentsLabel = `${t("pages.comments.title")}${page?.comments ? ` (${page.comments})` : ""}`;
  const proposed = !artifactPreview && page && shown && shown.state === "proposed" && page.currentVersion !== shown.n;
  // the layout's pane (Claude's, lot D3c): the head as a tab (its modes in the tab's "…" menu, #8703), the floating tools
  const pane = layoutPage.header === "tab";
  const canShare = !artifactPreview && page && !page.conversationOnly && version !== null;

  return (
    // The embedded page masks the conversation's drag regions before
    // adding its own strip and control exclusions in DOM order.
    <div ref={coverRef} data-page-surface={pageId} className={cn(!ownWindow && "window-no-drag", "relative flex h-full min-h-0 w-full min-w-0 flex-col bg-app text-ink", className)}>
      <span role="status" className="sr-only">{mode ? t(PAGE_MODE_LABEL[mode]) : ""}</span>
      <PageHeader className={bar.header} fade={bar.fade} onClose={ownWindow ? undefined : onClose} closeLabel={closeLabel} backToThread={backToThread} lead={lead}
        closeAfterActions focusClose={focusClose} variant={layoutPage.header}
        trailing={pane ? <PageTabTrailing panel={botPanel} fullscreen={<PageFullscreenButton fullscreen={inFullscreen} toggle={() => (inFullscreen ? leaveMode() : applyMode("fullscreen"))} />} /> : undefined}
        title={<PageTitlePill title={title} {...(backToThread && ask ? { glyph: ask.avatar, conversation: ask.botName } : {})} busy={busy} onRename={artifactPreview ? undefined : rename} />}
        actions={<>
          {mode && (
            <PageModeStatus mode={mode} label={t(PAGE_MODE_LABEL[mode])} done={t("pages.mode.done")}
              doneLabel={t("pages.mode.leave", { name: t(PAGE_MODE_LABEL[mode]) })} onDone={leaveMode} />
          )}
          {page && <PageOptions mode={mode} actions={[
            chat && (!chat.disabled || chat.open) && {
              id: "chat-toggle", Icon: chat.open ? PanelLeftClose : PanelLeftOpen, checked: chat.open,
              label: t(chat.open ? "pages.hideConversation" : "pages.showConversation"), run: () => chat.onToggle(),
            },
            !artifactPreview && { id: "comments", Icon: MessageSquare, label: commentsLabel, checked: panel === "comments", run: () => applyMode("comments") },
            !!source?.summary.source && !source.refreshing && { id: "source-refresh", Icon: RefreshCw, label: t("artifacts.refreshNow"), run: () => source.refresh() },
            canPin && !pin.full && {
              id: "pin-bar", Icon: pin.pinned ? PinOff : Pin, checked: pin.pinned,
              label: t(pin.pinned ? "pages.unpinFromBar" : "pages.pinToBar"), title: t(pin.pinned ? "pages.unpinFromBarHint" : "pages.pinToBarHint"),
              run: () => pin.toggle(),
            },
            { id: "fullscreen", Icon: inFullscreen ? Minimize2 : Maximize2, checked: inFullscreen,
              label: t(inFullscreen ? "pages.exitFullscreen" : "pages.fullscreen"), run: () => inFullscreen ? leaveMode() : applyMode("fullscreen") },
            page.versions.length > 1 && { id: "versions", Icon: History, label: t("pages.versions", { count: String(page.versions.length) }), checked: mode === "versions", run: () => applyMode("versions") },
            !artifactPreview && { id: "annotate", Icon: Highlighter, label: annotating ? t("pages.annotate.exit") : t("pages.annotate.start"), checked: mode === "annotate", run: () => applyMode("annotate") },
            { id: "present", Icon: Play, label: t("pages.present"), checked: mode === "present", run: () => applyMode("present") },
            shown && !artifactPreview && { id: "edit", Icon: Pencil, label: t("pages.edit"), checked: mode === "edit", run: () => applyMode("edit") },
            !artifactPreview && shown?.kind === "design" && { id: "design-system", Icon: Palette, label: t("pages.designSystem"), checked: mode === "design", run: () => applyMode("design") },
            !artifactPreview && !page.conversationOnly && version !== null && { id: "share", Icon: Share, label: t("pages.share"), run: () => setSharing(true) },
            shown && !artifactPreview && { id: "download-item", Icon: Download, label: t("pages.download"), run: () => void exportVersion() },
            proposed && { id: "decline", Icon: XCircle, label: t("pages.decline"), run: () => {
              void call<{ page: PublishedPageSummary }>("/decline", { method: "POST", body: JSON.stringify({ version: shown.n }) }).then((answer) => { if (answer) update(answer.page); });
            } },
            install,
            follow && windowSelf && { id: "always-on-top", Icon: PanelsTopLeft, label: t("pages.alwaysOnTop"), checked: alwaysOnTop, run: toggleAlwaysOnTop },
            extraAction,
          ]}>
            {follow === true && refreshedAt !== null && <PageRefreshed at={refreshedAt} />}
          </PageOptions>}
          {sharing && page && !artifactPreview && !page.conversationOnly && version !== null && (
            <PageSharePopover page={page} version={version} linkOff={!policy.linkSharing} onChange={update} onClose={() => setSharing(false)}
              className="absolute right-3 top-[52px]" />
          )}
        </>}
      />
      {layoutPage.tools === "bar" && page && !artifactPreview && (
        <PageModesBar page={page} version={version} design={shown?.kind === "design"} mode={mode} onMode={applyMode} onShare={canShare ? () => setSharing(true) : undefined} />
      )}
      {/* The embedded body box starts behind the bar because its columns
          reserve space with padding. Reset the inherited no-drag here so
          this later box leaves the strip intact. The detached body starts
          below the bar and excludes the app from the window's drag regions. */}
      <div data-page-body className={cn("flex min-h-0 flex-1", ownWindow ? "window-no-drag" : "[-webkit-app-region:initial]")} style={bar.bodyStyle}>
        <div className={cn("relative flex min-h-0 min-w-0 flex-1 flex-col", bar.column)}>
          {(error || capsShown) && !gone && !(failed && !src) && (
            <div>
              <PageCapabilityStrip broker={broker} />
              {failed && src && copy ? <div role="alert" className="flex items-center justify-between gap-2 rounded-lg bg-warning/10 px-3 py-2 text-xs text-ink">
                {t("page.savedCopy", { time: formatTimeOfDay(copy.getHours() * 60 + copy.getMinutes()) })}
                <PanelRetry onRetry={() => { setError(""); setFailed(false); setRetry(n => n + 1); }} />
              </div> : error && <p role="alert" className="px-3 py-1.5 text-[12px] text-danger">{error}</p>}
            </div>
          )}
          {!gone && <PageSourceLine source={source} />}
          {gone ? (
            <PageUnavailable kind="gone" pageId={pageId} onClose={onClose} />
          ) : artifactPreview && page && version !== null ? (
            <PageArtifactFrame key={page.id} botId={page.botId} id={page.id} history={version === page.versions.at(-1)?.n ? null : version}
              title={t("pages.previewTitle", { title })} look={look} onClose={onClose} />
          ) : failed && !src ? (
            <PageUnavailable kind="failed" detail={error} onClose={onClose} />
          ) : src ? (
            <PageFrameSwap src={src} draw={reloads} frameRef={frameRef} onLoad={() => { typingRef.current = false; sendScrollEndInset(); restoreFramePlace(); }} title={t("pages.previewTitle", { title })} theme={theme} className={cn("min-h-0 w-full flex-1", bar.fade && "mb-[var(--page-bottom-fade)]")} />
          ) : (
            <div className="flex flex-1 items-center justify-center"><Loader2 size={16} className="animate-spin text-ink-secondary" /></div>
          )}
          {/* the in-place ask about a selected passage (#4099); annotation
              mode keeps the selection for its own notes */}
          {ask && src && !artifactPreview && !annotating && !gone && (
            <PageSelectionAsk
              frame={innerFrame}
              frameElement={frameRef}
              drawn={src}
              avatar={ask.avatar}
              botName={ask.botName}
              working={ask.working}
              threadId={ask.threadId}
              pageId={pageId}
              pageTitle={title}
              pageVersion={version}
              onSend={(text, selection) => {
                askedFromRef.current = version;
                setEdited(null);
                ask.onSend(text, { pageId, title, ...(version !== null ? { version } : {}), selection });
              }}
            />
          )}
          {pane && src && !artifactPreview && !gone && !footer && <PageCanvasTools mode={mode} onMode={applyMode} onLeave={leaveMode} botName={ask?.botName} />}
          {held && !gone && <PageUpdatedLine onReload={reloadHeld} onClose={() => setHeld(null)} />}
          {ask && edited && !gone && <PageEditUndo botName={ask.botName} busy={busy} onUndo={() => void undoEdit()} onClose={() => setEdited(null)} />}
          {/* the page's foot as a bot chat's (M-20261207-049): the docked
              composer sits below the frame's fade clearance. Without a
              composer, the fade rises above the bottom edge. */}
          {bar.fade ? <ChatBottomEdge className="z-[3]">{footer}</ChatBottomEdge> : footer}
        </div>
        {/* The panel has no close of its own (M-20261212-007): Done in the
            bar, Escape and the ways that exist end the mode. */}
        <PageModeSide panel={panel} page={page} pageId={pageId} title={title} version={version} shown={shown} busy={busy} call={call} className={bar.column}
          annotations={annotations} setAnnotations={setAnnotations} sent={sent} onPage={update}
          onSendNotes={(text) => { if (page) dispatch({ type: "send", botId: page.botId, threadId: page.threadId, text }); setSent(true); setAnnotations([]); }}
          onPick={(n) => { setVersion(n); setAnnotations([]); }}
          onSaved={(next, n) => { update(next); setVersion(n); setReloads((count) => count + 1); }} />
      </div>
    </div>
  );
}
