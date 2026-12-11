// A published page, open (2026-10-28, the reference design's page view):
// over its conversation as a full panel (ChatView), or in a system window of
// its own (ArtifactStandaloneWindow). Where it opens is decided in one place,
// openPage (src/lib/open-page.ts), for the card, the Library, Settings and
// « Open in a window ». Never a window drawn inside Sagax. One surface for
// both, and one frame (PageFrame, also the card's thumbnail), so they show
// the same page and offer the same actions:
//   - top left, a round × that closes it (back to the conversation, at the
//     same place: the conversation stays mounted under the panel);
//   - top centre, the title pill: a click turns it into a field (pencil),
//     Enter renames, Escape cancels;
//   - top right, one round button that opens sideways into the same icon
//     actions, in the same order: the chat toggle (over a conversation on
//     a wide enough host only), comments when the bar shows them, the pin,
//     « ⋯ » (versions, annotate, present, edit, download, comments when
//     the bar does not show them, decline a proposed version, Always on
//     top in an own desktop window) and Full screen. Share stays beside
//     that button. Download is only in « ⋯ » (M-20261207-079); the pin is
//     only the bar icon, never a second row of the menu. A mode (comments,
//     annotate, versions, edit, design, full screen, present) shows its
//     name and Done, and Escape leaves it (D-20261210-029);
//   - the page itself, whole and interactive, in the app's theme.
// Earlier lots (Grok Bot parity R8, chat rows 31 to 34) are all still here:
// rename, versions, the person's own edit, comments, the annotation mode
// that sends numbered notes to the bot, and Present. Sharing is the Share
// popover (src/components/PageShare.tsx), the one place for it.
//
// The page is always the server's preview wrapper and its sandboxed frame
// (shared/published-pages.ts): never a srcdoc. Inside the app the wrapper
// draws no banner (the app's own frame names the page) and keeps the page's
// place: its frame reports how far down it is (a number, only from that very
// frame), and a redraw (the bot's new version) starts there again. In
// annotation mode the frame runs the server's annotation script, which only
// posts to this window; a message counts only when it comes from that very
// frame, and its fields are plain text (parseAnnotationMessage). Nothing
// reaches a bot until the person presses Send.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, Download, Ellipsis, Highlighter, History, Loader2, MessageSquare, Palette, PanelLeftClose, Pencil, Pin, PinOff, Play, Save, Send, Share, Trash2, X, XCircle } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { relativeTime } from "@/lib/memory";
import { PageFrame, PageFrameSwap } from "./PageFrame";
import { PageGlyph, PageUnavailable } from "./PageUnavailable";
import { PAGE_ROUND_BUTTON as ROUND, PageFullscreenButton, PageHeader, pageHandlesEscape } from "./PageHeader";
import { ChatBottomEdge } from "./ChatHeaderBar";
import { useHoverChrome, usePageBar } from "./artifacts/PageWindowChrome";
import { useOsFullscreen } from "@/hooks/use-os-fullscreen";
import { pagePlace, rememberPagePlace } from "@/lib/open-page";
import { acceptPageOpen } from "@/lib/sandboxed-open";
import { MAX_WEB_PANELS } from "@/lib/web-panels";
import { usePagePin } from "@/lib/web-panel-preferences";
import { api, useStore } from "@/state/store";
import {
  annotationPrompt,
  PAGE_KINDS,
  PAGE_SCROLL_INSET_MESSAGE,
  PAGE_LIMITS,
  parseAnnotationMessage,
  parseScrollMessage,
  type PageAnchor,
  type PageComment,
  type PageKind,
  type PublishedPageSummary,
  type ReaderComment,
} from "../../shared/published-pages";
import { ACCESS_LABEL, needsLinkConfirm, pageErrorText, pageGone, previewSrc, saveFile, usePagesPolicy, when } from "./page-controls";
import { pageSelectionRequest, parsePageSelectionMessage } from "../../shared/page-selection";
import { PageActionCluster, PageModeStatus } from "./PageToolbar";
import {
  PAGE_MODE_LABEL,
  enterPageMode,
  isPageModeField,
  pageModeFullscreen,
  pageModePanel,
  pageScrollCommand,
  stepPageMode,
  type PageMode,
  type PageReadingPlace,
} from "./page-toolbar-mode";
import { PageSharePopover } from "./PageShare";
import { SwitchRow } from "./SettingsPrimitives";
import { useWidgetTheme } from "./WidgetFrame";
import { encodeSkinTokens } from "@/lib/page-theme";
import { MenuItem, PopoverMenu } from "./bot-settings/FilesSection";
import { PageCapabilityStrip, useCapabilityStripVisible, usePageCapabilityBroker } from "./PageCapabilityStrip";
import { PageSelectionAsk } from "./PageSelectionAsk";
import { followedVersion, PageEditUndo, PageUpdatedLine, undoEditPlan, type PageEdit } from "./PageEditUndo";
import { acceptTyping, pushPageData, usePageLiveUpdates } from "@/lib/page-live-updates";
import type { PageContextRef } from "../../shared/data-context";

export { needsLinkConfirm, pageErrorText, PageFrame };

/** The viewer keeps at most this many annotations (and sends no more). */
export const MAX_ANNOTATIONS = PAGE_LIMITS.annotations;

export interface Annotation {
  n: number;
  anchor: PageAnchor;
  note: string;
}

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

/** Publish a version the person just saved with the page's own access, and
 * its expiry while still ahead. Pure. */
export function republishBody(page: Pick<PublishedPageSummary, "access" | "expiresAt">, version: number, now = Date.now()) {
  return { version, access: page.access, expiresAt: page.expiresAt !== null && page.expiresAt > now ? page.expiresAt : null };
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

const KIND_LABEL: Record<PageKind, "pages.kind.html" | "pages.kind.markdown" | "pages.kind.presentation" | "pages.kind.design"> = {
  html: "pages.kind.html",
  markdown: "pages.kind.markdown",
  presentation: "pages.kind.presentation",
  design: "pages.kind.design",
};

/** A design system as the server lists it (#2717): built in, or the person's own. */
export interface DesignSystemEntry { id: string; name: string; summary?: string; tokens: Record<string, string>; own: boolean }

/** The few colors a design system's row shows: its ground, text, accent. */
export function designSwatches(tokens: Record<string, string>): string[] {
  return ["--bg", "--surface", "--fg", "--accent"].map((name) => tokens[name]).filter((value): value is string => typeof value === "string");
}

const BUTTON = "inline-flex items-center gap-1.5 rounded-lg border border-hairline/60 px-2.5 py-1 text-[12.5px] text-ink hover:bg-raised disabled:opacity-40";
const PRIMARY = "inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-[12.5px] font-medium text-accent-ink disabled:opacity-40";
const PILL = "inline-flex h-9 items-center gap-1.5 rounded-full border border-hairline/50 bg-raised px-3.5 text-[13px] font-medium text-ink shadow-sm hover:bg-raised-hover disabled:opacity-40";

const errorText = pageErrorText;

// the page's glyph and its "cannot be drawn" view live beside this file
export { PageGlyph, PageUnavailable };

/** The title pill: a click turns it into a field; Enter saves, Escape or
 * leaving it without a change cancels. */
export function PageTitlePill({ title, busy, onRename }: { title: string; busy?: boolean; onRename(title: string): Promise<boolean> | boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const save = async () => {
    const next = draft === null ? null : renameTitle(draft, title);
    if (next === null) return setDraft(null);
    if (await onRename(next)) setDraft(null);
  };
  if (draft === null) {
    return (
      <button type="button" data-page-title aria-label={t("pages.rename")} title={t("pages.rename")} onClick={() => setDraft(title)}
        className="flex h-9 min-w-0 max-w-full items-center gap-2 rounded-full border border-hairline/50 bg-raised px-3 text-[13px] font-medium text-ink shadow-sm hover:bg-raised-hover">
        <PageGlyph size={18} />
        <span className="min-w-0 truncate">{title || t("pages.untitled")}</span>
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

/** The last refresh, left of the hover header: relative, exact in the tooltip. */
function PageRefreshed({ at }: { at: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);
  const exact = new Date(at).toLocaleString();
  return (
    <span data-page-refreshed title={t("pages.lastRefreshAt", { at: exact })}
      className="window-no-drag pointer-events-auto hidden min-w-0 shrink-0 truncate rounded-full border border-hairline/50 bg-raised px-3 py-2 text-[12px] text-ink-secondary shadow-sm @min-[48rem]/pagehead:block">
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
  focusClose?: boolean;
  commentButton?: boolean;
  onChange?(page: PublishedPageSummary): void;
  /** Extra entries of « ⋯ » (Open in a window). */
  moreItems?(close: () => void): ReactNode;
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
  /** A window of its own, with no conversation beside it: its bar shows when
   * the page last changed. "quiet": no last-refresh line in the bar (an app
   * open from My apps keeps the conversation's bar, D-20261207-005). Every
   * open page follows its new versions and data (usePageLiveUpdates). */
  follow?: boolean | "quiet";
  className?: string;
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

export function PageSurface({ pageId, version: initialVersion, initialTitle = "", latestVersion, onClose, closeLabel, focusClose, commentButton, onChange, moreItems, chat, footer, scrollEndInset, ask, follow = false, className }: PageSurfaceProps) {
  const { dispatch } = useStore();
  const policy = usePagesPolicy();
  const [page, setPage] = useState<PublishedPageSummary | null>(null);
  const [version, setVersion] = useState<number | null>(initialVersion ?? null);
  const [mode, setMode] = useState<PageMode | null>(null);
  const [actionsOpen, setActionsOpen] = useState(false);
  const panel = pageModePanel(mode);
  const [previewPath, setPreviewPath] = useState<string | null>(null);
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
  const selectionRef = useRef<PageReadingPlace["selection"]>(null);
  const placeRef = useRef<PageReadingPlace | null>(null);
  const sawFullscreen = useRef(false);
  const look = useWidgetTheme(rootRef);
  const theme = look.scheme;
  // OS fullscreen of the page's window (#2043): Electron setFullScreen or the
  // Fullscreen API; the label follows enter/leave-full-screen.
  const { fullscreen, set: setFullscreen } = useOsFullscreen();
  // the person's skin goes with the theme: the page's default theme takes it
  const skin = useMemo(() => encodeSkinTokens(look.tokens), [look]);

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
  useEffect(() => load(initialVersion ?? null), [load, initialVersion]);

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

  useEffect(() => {
    if (version === null) return;
    let live = true;
    api<{ version: { previewPath: string } }>(`/api/pages/${encodeURIComponent(pageId)}/versions/${version}`)
      .then((answer) => {
        if (!live) return;
        // only the page's own preview address is ever framed (previewSrc)
        if (previewSrc(answer.version.previewPath)) { setPreviewPath(answer.version.previewPath); setFailed(false); }
        else setFailed(true);
      })
      .catch((cause) => {
        // a deleted page is said by the page's own answer (gone wins)
        if (live) { setError(errorText(cause)); setFailed(true); }
      });
    return () => { live = false; };
  }, [pageId, version, reloads]);

  const annotating = panel === "annotate";
  // Hidden only in the desktop window (it has no native title bar there); in a
  // browser tab the browser's own chrome stays and so does the header.
  const hideChrome = follow && Boolean(windowSelf);
  const chrome = useHoverChrome(hideChrome, sharing || panel !== null, windowSelf?.onPointer);
  // in its own window the bar is a row above the app, never over it (M-20261207-027)
  const bar = usePageBar(hideChrome, chrome.shown);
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
  // new data: into the frame when the page watches it, else drawn again at the same place
  usePageLiveUpdates(pageId, {
    onVersion: askNewest,
    onData: (frame) => {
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
      const selection = parsePageSelectionMessage(event.data);
      if (selection && event.source === frame) selectionRef.current = selection.anchor;
    };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, [annotating, pageId, broker]);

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

  const livePlace = useCallback((): PageReadingPlace => ({ y: pagePlace(pageId), selection: selectionRef.current }), [pageId]);
  const restorePlace = useCallback((place: PageReadingPlace) => {
    rememberPagePlace(pageId, place.y);
    selectionRef.current = place.selection;
    const frame = innerFrame();
    const scroll = pageScrollCommand(place.y);
    if (frame && scroll) frame.postMessage(scroll, "*");
    frame?.postMessage(pageSelectionRequest(place.selection), "*");
  }, [innerFrame, pageId]);
  // One mode at a time. Entering holds the place; leaving puts it back.
  const commitMode = useCallback((next: PageMode | null) => {
    const step = stepPageMode(mode, next, placeRef.current, livePlace());
    if (step.restore) restorePlace(step.restore);
    placeRef.current = step.held;
    setMode(step.mode);
    const want = pageModeFullscreen(step.mode);
    if (want !== fullscreen) setFullscreen(want);
  }, [mode, fullscreen, livePlace, restorePlace, setFullscreen]);
  const applyMode = useCallback((next: PageMode) => {
    setActionsOpen(false);
    commitMode(enterPageMode(mode, next));
    setSent(false);
    if (next !== "annotate") setAnnotations([]);
  }, [commitMode, mode]);
  const leaveMode = useCallback(() => { commitMode(null); setSent(false); }, [commitMode]);
  // Full screen can end from the OS. Drop the mode only after it was really on,
  // so asking for it does not clear itself before the window has entered.
  useEffect(() => {
    if (fullscreen) { sawFullscreen.current = true; return; }
    if (!sawFullscreen.current || (mode !== "fullscreen" && mode !== "present")) return;
    sawFullscreen.current = false;
    const step = stepPageMode(mode, null, placeRef.current, livePlace());
    if (step.restore) restorePlace(step.restore);
    placeRef.current = step.held;
    setMode(null);
  }, [fullscreen, mode, livePlace, restorePlace]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (rootRef.current?.closest("[inert]")) return;
      if (isPageModeField(event.target)) {
        if (event.target instanceof HTMLElement) event.target.blur();
        event.preventDefault();
        return;
      }
      if (actionsOpen) { setActionsOpen(false); event.preventDefault(); return; }
      if (mode) { leaveMode(); event.preventDefault(); return; }
      if (fullscreen || !pageHandlesEscape(event)) return;
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, fullscreen, mode, actionsOpen, leaveMode]);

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
  const canPin = Boolean(page?.botId && page?.threadId);
  const commentsLabel = `${t("pages.comments.title")}${page?.comments ? ` (${page.comments})` : ""}`;
  const proposed = page && shown && shown.state === "proposed" && page.currentVersion !== shown.n;

  return (
    // The embedded page masks the conversation's drag regions before
    // adding its own strip and control exclusions in DOM order.
    <div ref={rootRef} data-page-surface={pageId} data-page-chrome={hideChrome ? (chrome.shown ? "shown" : "hidden") : undefined} {...chrome.rootProps} className={cn(!hideChrome && "window-no-drag", "relative flex h-full min-h-0 w-full min-w-0 flex-col bg-app text-ink", className)}>
      <PageHeader className={bar.header} fade={bar.fade} onClose={hideChrome ? undefined : onClose} closeLabel={closeLabel}
        focusClose={focusClose}
        leading={follow === true && refreshedAt !== null ? <PageRefreshed at={refreshedAt} /> : undefined}
        title={<PageTitlePill title={title} busy={busy} onRename={rename} />}
        actions={<>
          {mode && (
            <PageModeStatus mode={mode} label={t(PAGE_MODE_LABEL[mode])} done={t("pages.mode.done")}
              doneLabel={t("pages.mode.leave", { name: t(PAGE_MODE_LABEL[mode]) })} onDone={leaveMode} />
          )}
          <PageActionCluster label={t("pages.actions")} open={actionsOpen} onOpenChange={setActionsOpen}>
          {/* a narrow host can only cover: the toggle is hidden there, never
              greyed (an option that cannot work is not shown) */}
          {chat && !(chat.disabled === true && !chat.open) && (
            <button
              type="button"
              data-page-chat-toggle=""
              aria-pressed={chat.open}
              aria-label={chat.open ? t("pages.hideConversation") : t("pages.showConversation")}
              title={chat.open ? t("pages.hideConversation") : t("pages.showConversation")}
              className={cn(ROUND, "window-no-drag")}
              onClick={chat.onToggle}
            >
              {chat.open ? <PanelLeftClose size={17} /> : <MessageSquare size={17} />}
            </button>
          )}
          {commentButton && page && (
            <button type="button" data-page-comments="" aria-label={commentsLabel} title={commentsLabel}
              aria-pressed={panel === "comments"} className={cn(ROUND, "window-no-drag")} onClick={() => applyMode("comments")}>
              <MessageSquare size={17} aria-hidden="true" />
            </button>
          )}
          {canPin && (
            <button
              type="button"
              data-page-pin-bar=""
              aria-pressed={pin.pinned}
              aria-label={t(pin.pinned ? "pages.unpinFromBar" : "pages.pinToBar")}
              title={
                pin.full
                  ? t("pages.pinToBarFull", { max: String(MAX_WEB_PANELS) })
                  : t(pin.pinned ? "pages.unpinFromBarHint" : "pages.pinToBarHint")
              }
              disabled={pin.full}
              className={cn(ROUND, "window-no-drag disabled:opacity-40", pin.pinned && "bg-raised-hover")}
              onClick={pin.toggle}
            >
              {pin.pinned ? <PinOff size={17} /> : <Pin size={17} />}
            </button>
          )}
          {page && (
            <PopoverMenu label={t("pages.more")} menuLabel={t("pages.more")} icon={<Ellipsis size={17} />} buttonClass={cn(ROUND, "window-no-drag")} data-page-more="">
              {(close) => (
                <>
                  {page.versions.length > 1 && <MenuItem icon={<History size={14} />} label={t("pages.versions", { count: String(page.versions.length) })} data-page-versions="" onClick={() => { close(); setActionsOpen(false); applyMode("versions"); }} />}
                  <MenuItem icon={<Highlighter size={14} />} label={annotating ? t("pages.annotate.exit") : t("pages.annotate.start")} data-page-annotate="" onClick={() => { close(); setActionsOpen(false); applyMode("annotate"); }} />
                  <MenuItem icon={<Play size={14} />} label={t("pages.present")} data-page-present="" onClick={() => { close(); setActionsOpen(false); applyMode("present"); }} />
                  <MenuItem icon={<Pencil size={14} />} label={t("pages.edit")} data-page-edit="" onClick={() => { close(); setActionsOpen(false); applyMode("edit"); }} />
                  {shown?.kind === "design" && <MenuItem icon={<Palette size={14} />} label={t("pages.designSystem")} data-page-design-system="" onClick={() => { close(); setActionsOpen(false); applyMode("design"); }} />}
                  {/* Download saves the shown version: the page's export (#4099).
                      One row of « ⋯ », wide or narrow (M-20261207-079). No
                      version yet: the row stays out, it is not greyed. The
                      pin is the bar icon only, so it is not repeated here. */}
                  {shown && <MenuItem icon={<Download size={14} />} label={t("pages.download")} data-page-download-item="" onClick={() => { close(); setActionsOpen(false); void exportVersion(); }} />}
                  {!commentButton && <MenuItem icon={<MessageSquare size={14} />} label={commentsLabel} onClick={() => { close(); setActionsOpen(false); applyMode("comments"); }} />}
                  {proposed && (
                    <MenuItem icon={<XCircle size={14} />} label={t("pages.decline")} onClick={() => {
                      close();
                      setActionsOpen(false);
                      void call<{ page: PublishedPageSummary }>("/decline", { method: "POST", body: JSON.stringify({ version: shown.n }) }).then((answer) => { if (answer) update(answer.page); });
                    }} />
                  )}
                  {follow && windowSelf && (
                    <MenuItem
                      icon={<Pin size={14} />}
                      label={t("pages.alwaysOnTop")}
                      checked={alwaysOnTop}
                      data-page-always-on-top=""
                      onClick={() => { close(); setActionsOpen(false); toggleAlwaysOnTop(); }}
                    />
                  )}
                  {moreItems?.(() => { close(); setActionsOpen(false); })}
                </>
              )}
            </PopoverMenu>
          )}
          <PageFullscreenButton fullscreen={fullscreen || pageModeFullscreen(mode)} disabled={!page} toggle={() => (fullscreen || pageModeFullscreen(mode) ? leaveMode() : applyMode("fullscreen"))} />
          </PageActionCluster>
          {!page?.conversationOnly && <button type="button" data-page-share aria-expanded={sharing} aria-haspopup="dialog" disabled={!page || version === null} className={cn(PILL, "window-no-drag @max-[34rem]/pagehead:px-2.5")} onClick={() => setSharing((open) => !open)}>
            <Share size={14} /><span className="@max-[34rem]/pagehead:sr-only">{t("pages.share")}</span>
          </button>}
          {sharing && page && !page.conversationOnly && version !== null && (
            <PageSharePopover page={page} version={version} linkOff={!policy.linkSharing} onChange={update} onClose={() => setSharing(false)}
              className="absolute right-3 top-[52px]" />
          )}
        </>}
      />
      {/* The embedded body box starts behind the bar because its columns
          reserve space with padding. Reset the inherited no-drag here so
          this later box leaves the strip intact. The detached body starts
          below the bar and excludes the app from the window's drag regions. */}
      <div data-page-body className={cn("flex min-h-0 flex-1", hideChrome ? "window-no-drag" : "[-webkit-app-region:initial]")} style={bar.bodyStyle}>
        <div className={cn("relative flex min-h-0 min-w-0 flex-1 flex-col", bar.column)}>
          {(annotating || error || capsShown) && !gone && !(failed && !src) && (
            <div>
              <PageCapabilityStrip broker={broker} />
              {annotating && <p role="status" className="border-y border-hairline/30 bg-accent/10 px-3 py-1.5 text-[12px] text-ink">{t("pages.annotate.hint")}</p>}
              {error && <p role="alert" className="px-3 py-1.5 text-[12px] text-danger">{error}</p>}
            </div>
          )}
          {gone ? (
            <PageUnavailable kind="gone" pageId={pageId} onClose={onClose} />
          ) : failed && !src ? (
            <PageUnavailable kind="failed" detail={error} onClose={onClose} />
          ) : src ? (
            <PageFrameSwap src={src} draw={reloads} frameRef={frameRef} onLoad={() => { typingRef.current = false; sendScrollEndInset(); }} title={t("pages.previewTitle", { title })} theme={theme} className={cn("min-h-0 w-full flex-1", bar.fade && "mb-[var(--page-bottom-fade)]")} />
          ) : (
            <div className="flex flex-1 items-center justify-center"><Loader2 size={16} className="animate-spin text-ink-secondary" /></div>
          )}
          {/* the in-place ask about a selected passage (#4099); annotation
              mode keeps the selection for its own notes */}
          {ask && src && !annotating && !gone && (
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
          {held && !gone && <PageUpdatedLine onReload={reloadHeld} onClose={() => setHeld(null)} />}
          {ask && edited && !gone && <PageEditUndo botName={ask.botName} busy={busy} onUndo={() => void undoEdit()} onClose={() => setEdited(null)} />}
          {/* the page's foot as a bot chat's (M-20261207-049): the docked
              composer sits below the frame's fade clearance. Without a
              composer, the fade rises above the bottom edge. */}
          {bar.fade ? <ChatBottomEdge className="z-[3]">{footer}</ChatBottomEdge> : footer}
        </div>
        {page && panel && (
          <aside data-page-side={panel} className={cn("flex w-[min(380px,40vw)] shrink-0 flex-col gap-3 overflow-y-auto border-l border-hairline/40 bg-panel p-3 text-[12.5px]", bar.column)}>
            {panel === "annotate" && (
              <AnnotationPanel annotations={annotations} setAnnotations={setAnnotations} sent={sent} busy={busy}
                message={annotationPrompt({ title, version: version ?? 0, items: annotations, lang: document.documentElement.lang.startsWith("en") ? "en" : "fr" })}
                onSend={() => {
                  const text = annotationPrompt({ title, version: version ?? 0, items: annotations, lang: document.documentElement.lang.startsWith("en") ? "en" : "fr" });
                  dispatch({ type: "send", botId: page.botId, threadId: page.threadId, text });
                  setSent(true);
                  setAnnotations([]);
                }}
                onComment={async (item) => {
                  const answer = await call<{ comment: PageComment }>("/comments", { method: "POST", body: JSON.stringify({ text: item.note || item.anchor.text || item.anchor.tag, version, anchor: item.anchor }) });
                  if (answer) update({ ...page, comments: (page.comments ?? 0) + 1 });
                  return Boolean(answer);
                }} />
            )}
            {panel === "versions" && (
              <VersionsPanel page={page} version={version} onPick={(n) => { setVersion(n); setAnnotations([]); }} />
            )}
            {panel === "edit" && shown && (
              <PageEditor pageId={pageId} version={shown.n} page={page} busy={busy} call={call}
                onSaved={(next, n) => { update(next); setVersion(n); setReloads((count) => count + 1); }} />
            )}
            {panel === "design" && shown && (
              <DesignSystemPanel version={shown.n} page={page} busy={busy} call={call}
                onSaved={(next, n) => { update(next); setVersion(n); setReloads((count) => count + 1); }} />
            )}
            {panel === "comments" && <CommentsPanel pageId={pageId} version={version} call={call} onCount={(count) => update({ ...page, comments: count })} />}
          </aside>
        )}
      </div>
    </div>
  );
}

function VersionsPanel({ page, version, onPick }: { page: PublishedPageSummary; version: number | null; onPick(n: number): void }) {
  return (
    <section aria-label={t("pages.versionPick")} className="flex flex-col gap-1">
      <h3 className="mb-1 text-[13px] font-medium text-ink">{t("pages.versions", { count: String(page.versions.length) })}</h3>
      {page.versions.slice().reverse().map((entry) => (
        <button key={entry.n} type="button" aria-pressed={entry.n === version} onClick={() => onPick(entry.n)}
          className={cn("flex items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-hover", entry.n === version && "bg-raised")}>
          <Check size={13} aria-hidden="true" className={entry.n === version ? "text-ink" : "invisible"} />
          <span className="flex-1 text-ink">{t("pages.versionN", { n: String(entry.n) })}</span>
          <span className="text-ink-tertiary">{when(entry.createdAt)}</span>
          {page.currentVersion === entry.n && <span className="text-success">{t("pages.status.published")}</span>}
          {entry.state === "declined" && <span className="text-ink-tertiary">{t("pages.status.declined")}</span>}
        </button>
      ))}
    </section>
  );
}

function AnnotationPanel({ annotations, setAnnotations, sent, busy, message, onSend, onComment }: {
  annotations: Annotation[];
  /** Exactly what Send writes in the conversation, shown before it goes. */
  message: string;
  setAnnotations(update: (list: Annotation[]) => Annotation[]): void;
  sent: boolean;
  busy: boolean;
  onSend(): void;
  onComment(item: Annotation): Promise<boolean>;
}) {
  return (
    <section aria-label={t("pages.annotate.start")} className="flex flex-col gap-2">
      <h3 className="text-[13px] font-medium text-ink">{t("pages.annotate.count", { count: String(annotations.length) })}</h3>
      {sent && <p role="status" className="text-success">{t("pages.annotate.sent")}</p>}
      {annotations.length === 0 && !sent && <p className="text-ink-secondary">{t("pages.annotate.empty")}</p>}
      <ol className="flex flex-col gap-2">
        {annotations.map((item) => (
          <li key={item.n} data-page-annotation={item.n} className="space-y-1 rounded-lg bg-raised/45 p-2">
            <div className="flex items-start gap-2">
              <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1 text-[11px] font-semibold text-accent-ink">{item.n}</span>
              <span className="min-w-0 flex-1 truncate text-ink-secondary" title={item.anchor.path}>
                &lt;{item.anchor.tag}&gt; {item.anchor.text}
              </span>
              <button type="button" className="table-action" aria-label={t("pages.annotate.remove")} title={t("pages.annotate.remove")}
                onClick={() => setAnnotations((list) => list.filter((entry) => entry.n !== item.n))}><X size={13} /></button>
            </div>
            <textarea aria-label={t("pages.annotate.note", { n: String(item.n) })} placeholder={t("pages.annotate.placeholder")} value={item.note} rows={2} maxLength={2000}
              onChange={(event) => { const note = event.target.value; setAnnotations((list) => list.map((entry) => (entry.n === item.n ? { ...entry, note } : entry))); }}
              className="w-full rounded-md border border-hairline/50 bg-panel px-2 py-1 text-[12.5px]" />
            <button type="button" disabled={busy} className="text-[12px] text-accent hover:underline disabled:opacity-40" onClick={() => void onComment(item)}>
              {t("pages.annotate.asComment")}
            </button>
          </li>
        ))}
      </ol>
      {annotations.length >= MAX_ANNOTATIONS && <p className="text-warning">{t("pages.annotate.full", { max: String(MAX_ANNOTATIONS) })}</p>}
      {annotations.length > 0 && (
        <details open className="rounded-lg border border-hairline/40 p-2">
          <summary className="cursor-pointer text-ink-secondary">{t("pages.annotate.messagePreview")}</summary>
          <pre data-page-annotation-message className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words font-sans text-[12px] text-ink">{message}</pre>
        </details>
      )}
      <button type="button" data-page-annotation-send disabled={annotations.length === 0} className={PRIMARY} onClick={onSend}>
        <Send size={13} />{t("pages.annotate.send")}
      </button>
    </section>
  );
}

type Call = <T>(path: string, init: RequestInit) => Promise<T | null>;

function PageEditor({ pageId, version, page, busy, call, onSaved }: {
  pageId: string;
  version: number;
  page: PublishedPageSummary;
  busy: boolean;
  call: Call;
  onSaved(page: PublishedPageSummary, version: number): void;
}) {
  const [source, setSource] = useState<string | null>(null);
  const [kind, setKind] = useState<PageKind>("html");
  const [saved, setSaved] = useState("");
  useEffect(() => {
    let live = true;
    setSource(null);
    api<{ version: { kind: PageKind }; content: string }>(`/api/pages/${encodeURIComponent(pageId)}/versions/${version}/source`)
      .then((answer) => { if (live) { setSource(answer.content); setKind(answer.version.kind); } })
      .catch(() => { if (live) setSource(""); });
    return () => { live = false; };
  }, [pageId, version]);
  const save = async (publish: boolean) => {
    setSaved("");
    const answer = await call<{ page: PublishedPageSummary; version: number }>("/versions", { method: "POST", body: JSON.stringify({ kind, content: source ?? "" }) });
    if (!answer) return;
    let next = answer.page;
    if (publish) {
      const published = await call<{ page: PublishedPageSummary }>("/publish", { method: "POST", body: JSON.stringify(republishBody(page, answer.version)) });
      if (published) next = published.page;
    }
    onSaved(next, answer.version);
    setSaved(publish && next.currentVersion === answer.version ? t("pages.editor.savedPublished", { n: String(answer.version) }) : t("pages.editor.saved", { n: String(answer.version) }));
  };
  if (source === null) return <Loader2 size={14} className="animate-spin text-ink-secondary" />;
  const live = page.status === "published";
  return (
    <section aria-label={t("pages.edit")} className="flex min-h-0 flex-1 flex-col gap-2">
      <p className="text-ink-secondary">{t("pages.editor.intro")}</p>
      <label className="flex items-center gap-2 text-ink">
        {t("pages.editor.kind")}
        <select value={kind} onChange={(event) => setKind(event.target.value as PageKind)} className="rounded-md border border-hairline/50 bg-panel px-2 py-1 text-[12.5px]">
          {PAGE_KINDS.map((entry) => <option key={entry} value={entry}>{t(KIND_LABEL[entry])}</option>)}
        </select>
      </label>
      <textarea data-page-editor aria-label={t("pages.edit")} spellCheck={false} value={source} onChange={(event) => setSource(event.target.value)}
        className="min-h-[320px] flex-1 resize-none rounded-md border border-hairline/50 bg-panel p-2 font-mono text-[12px] leading-relaxed" />
      {kind === "presentation" && <p className="text-[11.5px] text-ink-tertiary">{t("pages.editor.presentationHint")}</p>}
      {kind === "design" && <p className="text-[11.5px] text-ink-tertiary">{t("pages.editor.designHint")}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy || !source.trim()} className={BUTTON} onClick={() => void save(false)}><Save size={13} />{t("pages.editor.save")}</button>
        {live && (
          <button type="button" disabled={busy || !source.trim()} className={PRIMARY} onClick={() => void save(true)}>
            {t("pages.editor.savePublish", { access: t(ACCESS_LABEL[page.access]) })}
          </button>
        )}
      </div>
      {saved && <p role="status" className="text-success">{saved}</p>}
    </section>
  );
}

/** The design systems a design can be drawn with (#2717): Sagax, the
 * built-in ones and the person's own (taken from their code by a bot). A
 * pick saves a new version of the design with that system; the one in use
 * is checked. The person's own can be removed here. */
function DesignSystemPanel({ version, page, busy, call, onSaved }: {
  version: number;
  page: PublishedPageSummary;
  busy: boolean;
  call: Call;
  onSaved(page: PublishedPageSummary, version: number): void;
}) {
  const [systems, setSystems] = useState<DesignSystemEntry[] | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [source, setSource] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api<{ systems: DesignSystemEntry[] }>("/api/pages/design-systems")
      .then((answer) => { if (live) setSystems(answer.systems); })
      .catch(() => { if (live) setSystems([]); });
    api<{ content: string }>(`/api/pages/${encodeURIComponent(page.id)}/versions/${version}/source`)
      .then((answer) => {
        if (!live) return;
        setSource(answer.content);
        setCurrent(/data-sagax-design-system="([^"]*)"/.exec(answer.content)?.[1] ?? null);
      })
      .catch(() => { if (live) setSource(""); });
    return () => { live = false; };
  }, [page.id, version]);
  const pick = async (id: string) => {
    if (source === null || id === current) return;
    const answer = await call<{ page: PublishedPageSummary; version: number }>("/versions", { method: "POST", body: JSON.stringify({ kind: "design", content: source, designSystem: id }) });
    if (answer) { setCurrent(id); onSaved(answer.page, answer.version); }
  };
  const remove = async (id: string) => {
    try {
      await api(`/api/pages/design-systems/${encodeURIComponent(id)}`, { method: "DELETE" });
      setSystems((list) => (list ?? []).filter((entry) => entry.id !== id));
    } catch { /* stays listed */ }
  };
  return (
    <section aria-label={t("pages.designSystem")} data-design-systems="" className="flex flex-col gap-1">
      <h3 className="mb-1 text-[13px] font-medium text-ink">{t("pages.designSystem")}</h3>
      <p className="mb-1 text-ink-secondary">{t("pages.designSystem.intro")}</p>
      {systems === null && <Loader2 size={14} className="animate-spin text-ink-secondary" />}
      {(systems ?? []).map((entry) => (
        <div key={entry.id} className={cn("group flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-hover", entry.id === current && "bg-raised")}>
          <button type="button" aria-pressed={entry.id === current} disabled={busy || source === null} onClick={() => void pick(entry.id)} title={entry.summary}
            className="flex min-w-0 flex-1 items-center gap-2 text-left disabled:opacity-60">
            <Check size={13} aria-hidden="true" className={entry.id === current ? "shrink-0 text-ink" : "invisible shrink-0"} />
            <span className="flex shrink-0 -space-x-1" aria-hidden="true">
              {designSwatches(entry.tokens).map((color, index) => (
                <span key={index} className="size-3.5 rounded-full border border-hairline/60" style={{ background: color }} />
              ))}
            </span>
            <span className="min-w-0 flex-1 truncate text-ink">{entry.name}</span>
            {entry.own && <span className="text-ink-tertiary">{t("pages.designSystem.own")}</span>}
          </button>
          {entry.own && (
            <button type="button" className="table-action" aria-label={t("pages.designSystem.remove")} title={t("pages.designSystem.remove")} onClick={() => void remove(entry.id)}><Trash2 size={12} /></button>
          )}
        </div>
      ))}
    </section>
  );
}

function CommentsPanel({ pageId, version, call, onCount }: { pageId: string; version: number | null; call: Call; onCount(count: number): void }) {
  const [comments, setComments] = useState<PageComment[] | null>(null);
  const [text, setText] = useState("");
  useEffect(() => {
    let live = true;
    api<{ comments: PageComment[] }>(`/api/pages/${encodeURIComponent(pageId)}/comments`)
      .then((answer) => { if (live) setComments(answer.comments); })
      .catch(() => { if (live) setComments([]); });
    return () => { live = false; };
  }, [pageId]);
  const add = async () => {
    const body = text.trim();
    if (!body) return;
    const answer = await call<{ comment: PageComment }>("/comments", { method: "POST", body: JSON.stringify({ text: body, ...(version !== null ? { version } : {}) }) });
    if (!answer) return;
    const next = [...(comments ?? []), answer.comment];
    setComments(next);
    onCount(next.length);
    setText("");
  };
  const remove = async (id: string) => {
    const answer = await call<{ ok: true }>(`/comments/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (!answer) return;
    const next = (comments ?? []).filter((entry) => entry.id !== id);
    setComments(next);
    onCount(next.length);
  };
  return (
    <section aria-label={t("pages.comments.title")} className="flex flex-col gap-2">
      <p className="text-ink-secondary">{t("pages.comments.intro")}</p>
      {comments === null && <Loader2 size={14} className="animate-spin text-ink-secondary" />}
      {comments?.length === 0 && <p className="text-ink-tertiary">{t("pages.comments.empty")}</p>}
      <ul className="flex flex-col gap-2">
        {(comments ?? []).map((comment) => (
          <li key={comment.id} className="space-y-0.5 rounded-lg bg-raised/45 p-2">
            <div className="flex items-center gap-2 text-[11.5px] text-ink-tertiary">
              <span className="flex-1">{when(comment.at)}{comment.version ? ` · ${t("pages.versionN", { n: String(comment.version) })}` : ""}</span>
              <button type="button" className="table-action" aria-label={t("pages.comments.delete")} title={t("pages.comments.delete")} onClick={() => void remove(comment.id)}><Trash2 size={12} /></button>
            </div>
            {comment.anchor && <p className="truncate text-[11.5px] text-ink-secondary" title={comment.anchor.path}>&lt;{comment.anchor.tag}&gt; {comment.anchor.text}</p>}
            <p className="whitespace-pre-wrap text-ink">{comment.text}</p>
          </li>
        ))}
      </ul>
      <ReaderComments pageId={pageId} call={call} />
      <textarea aria-label={t("pages.comments.add")} placeholder={t("pages.comments.placeholder")} value={text} rows={3} maxLength={2000} onChange={(event) => setText(event.target.value)}
        className="w-full rounded-md border border-hairline/50 bg-panel px-2 py-1 text-[12.5px]" />
      <button type="button" disabled={!text.trim()} className={PRIMARY} onClick={() => void add()}>{t("pages.comments.add")}</button>
    </section>
  );
}

/** Readers' comments on a published page (2026-10-21): off unless the
 * person turns them on, and only while the organization allows them. A
 * reader's comment waits here until the person approves it. */
function ReaderComments({ pageId, call }: { pageId: string; call: Call }) {
  const [state, setState] = useState<{ comments: ReaderComment[]; enabled: boolean; allowed: boolean } | null>(null);
  const load = useCallback(() => {
    api<{ comments: ReaderComment[]; enabled: boolean; allowed: boolean }>(`/api/pages/${encodeURIComponent(pageId)}/reader-comments`)
      .then(setState)
      .catch(() => setState(null));
  }, [pageId]);
  useEffect(load, [load]);
  if (!state) return null;
  const toggle = async (next: boolean) => {
    const answer = await call<{ page: PublishedPageSummary }>("", { method: "PATCH", body: JSON.stringify({ readerComments: next }) });
    if (answer) setState({ ...state, enabled: next });
  };
  const act = async (path: string, init: RequestInit) => {
    if (await call<{ ok: true }>(path, init)) load();
  };
  const pending = state.comments.filter((entry) => entry.status === "pending");
  const approved = state.comments.filter((entry) => entry.status === "approved");
  const row = (comment: ReaderComment) => (
    <li key={comment.id} data-reader-comment={comment.status} className="space-y-1 rounded-lg bg-raised/45 p-2">
      <div className="flex items-center gap-2 text-[11.5px] text-ink-tertiary">
        <span className="min-w-0 flex-1 truncate"><span className="font-medium text-ink">{comment.name}</span> · {when(comment.at)}</span>
        {comment.status === "pending" && (
          <button type="button" className="table-action" aria-label={t("pages.readers.approve")} title={t("pages.readers.approve")}
            onClick={() => void act(`/reader-comments/${encodeURIComponent(comment.id)}/approve`, { method: "POST", body: "{}" })}><Check size={13} /></button>
        )}
        <button type="button" className="table-action" aria-label={t("pages.comments.delete")} title={t("pages.comments.delete")}
          onClick={() => void act(`/reader-comments/${encodeURIComponent(comment.id)}`, { method: "DELETE" })}><Trash2 size={12} /></button>
      </div>
      <p className="whitespace-pre-wrap text-ink">{comment.text}</p>
    </li>
  );
  return (
    <section aria-label={t("pages.readers.title")} className="flex flex-col gap-2 border-t border-hairline/30 pt-2">
      <SwitchRow label={t("pages.readers.title")} description={state.allowed ? t("pages.readers.hint") : t("pages.readers.forbidden")}
        checked={state.enabled && state.allowed} disabled={!state.allowed} onChange={(next) => void toggle(next)} />
      {pending.length > 0 && <h4 className="text-[12px] font-medium text-ink">{t("pages.readers.pending", { count: String(pending.length) })}</h4>}
      <ul className="flex flex-col gap-2">{pending.map(row)}</ul>
      {approved.length > 0 && <h4 className="text-[12px] font-medium text-ink">{t("pages.readers.approved", { count: String(approved.length) })}</h4>}
      <ul className="flex flex-col gap-2">{approved.map(row)}</ul>
    </section>
  );
}
