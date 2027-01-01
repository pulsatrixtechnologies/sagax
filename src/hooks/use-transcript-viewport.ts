// The scrolling transcript of a 1:1 chat or a room: which rows mount, when
// the pane follows the bottom, and how it holds still while rows are
// prepended. ChatView and GroupView both use this one copy, so a viewport fix
// lands once.
import type { AppState } from "@/state/store";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DependencyList,
  type RefObject,
} from "react";
import { BOTTOM_FOLLOW_THRESHOLD, haltBottomChase, smoothBottomFollow, useBarHeld, useBottomFollowResize, useReaderOpens } from "@/lib/bottom-follow";
import { useFocusMessage } from "@/lib/focus-message";
import { prefersReducedMotion, scrollMotion } from "@/lib/motion";
import {
  TRANSCRIPT_WINDOW_SIZE,
  expandWindowStart,
  focusWindowRange,
  followWindowStart,
  resolveTranscriptWindow,
  tailWindowStart,
} from "@/lib/transcript-window";
import { transcriptScrollHandlers, AUTO_EXPAND_TOP_THRESHOLD } from "@/hooks/transcript-scroll-handlers";
import { useTranscriptReturn } from "@/hooks/use-transcript-return";
import { readPlaceKept } from "@/lib/kept-read-place";
import { moveReadingPlace } from "@/lib/reading-place";
import { useStoreDispatch, useStoreSelector, useStreamSelector } from "@/state/store-selector";

export { AUTO_EXPAND_TOP_THRESHOLD };

/** A topic asked for by its start (segment) that is this live one: the
 * conversation goes to its end. Earlier topics are reached by the stream. */
function useLiveTopicJump(threadId: string, focus: AppState["focusMessage"], jumpToLatest: () => void) {
  const dispatch = useStoreDispatch();
  useEffect(() => {
    if (!focus?.segment || focus.consumed || focus.threadId !== threadId) return;
    jumpToLatest();
    dispatch({ type: "focusMessageConsumed", nonce: focus.nonce });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per ask
  }, [focus?.nonce, threadId]);
}

/** Whether the reader last pressed in this transcript: with the focus on the
 * body, that decides which scroller End belongs to. Kept as a yes or no,
 * since the pressed row can leave the page once scrolled away. */
function usePressedHere(scrollRef: RefObject<HTMLElement | null>) {
  const pressedHereRef = useRef<boolean | null>(null);
  useEffect(() => {
    const onPress = (e: PointerEvent) => {
      if (e.type === "pointerdown") pressedHereRef.current = Boolean(scrollRef.current?.contains(e.target as Node));
    };
    window.addEventListener("pointerdown", onPress, true);
    return () => window.removeEventListener("pointerdown", onPress, true);
  }, [scrollRef]);
  return pressedHereRef;
}

/** How many rows an older page put before the ones held at the last render. */
function usePrepended(key: string, messages: readonly { id: string }[]): number {
  const first = messages[0]?.id;
  // State, not a ref: a render React drops must not count the page as seen.
  const [seen, setSeen] = useState({ key, first });
  const { key: seenKey, first: seenFirst } = seen;
  if (seenKey !== key || seenFirst !== first) setSeen({ key, first });
  if (seenKey !== key || seenFirst === undefined || seenFirst === first) return 0;
  return Math.max(0, messages.findIndex(row => row.id === seenFirst));
}

function useSearchPaging(
  focusMessage: AppState["focusMessage"],
  messages: readonly { id: string }[],
  hasMore: boolean,
  olderPending: boolean,
  requestOlder: () => void,
) {
  const oldestId = messages[0]?.id;
  // A search can reach beyond the snapshot. Ask once per cursor: a failed
  // page clears the pending flag but leaves both hasMore and the cursor intact.
  const requestedHit = useRef<{ nonce: number; before: string } | null>(null);
  useEffect(() => {
    const hit = focusMessage;
    if (!hit?.matchText || hit.consumed || hit.segment || !hasMore || olderPending || !oldestId) return;
    if (messages.some(row => row.id === hit.messageId)) return;
    if (requestedHit.current?.nonce === hit.nonce && requestedHit.current.before === oldestId) return;
    requestedHit.current = { nonce: hit.nonce, before: oldestId };
    requestOlder();
  }, [focusMessage, hasMore, olderPending, oldestId, messages, requestOlder]);
}

/** Whether End moves this transcript: `pressed`, see usePressedHere. */
function endIsHere(e: KeyboardEvent, target: Element | null, pane: HTMLElement | null, pressed: boolean | null): boolean {
  if (!pane || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return false;
  if (target && target !== document.body) {
    // A split view can have more than one transcript listening.
    if (!pane.contains(target)) return false;
    // A focused player seeks to its own end with this key.
    if (/^(audio|video)$/i.test(target.tagName)) return false;
    if (target instanceof HTMLElement && target.isContentEditable) return false;
  } else {
    if (pressed === false) return false;
    // Before any press, no pane of a split view owns this key.
    if (pressed === null && pane.closest('[data-split-workspace="split"]')) return false;
  }
  // A page drawn over the chat keeps it mounted, out of reach.
  return !pane.closest("[inert]");
}

export function useTranscriptViewport<T extends { id: string; role?: string; sendId?: string }>({
  ownerId,
  threadId,
  messages,
  pinOn,
  transcriptShown = true,
  hasMore = false,
  onLoadOlder,
  loadingOlder: loadingOlderOverride,
}: {
  /** The bot or room. Opening another conversation — another owner, or
   * another thread of this owner — re-arms bottom-follow. */
  ownerId: string;
  threadId: string;
  /** The full transcript. Only a window of it mounts. */
  messages: readonly T[];
  /** Besides a new row, what moves a following reader to the end: busy
   * flags, the composer's padding. Same length on every render. */
  pinOn: DependencyList;
  /** False while something else covers the transcript (a room's set-up form). */
  transcriptShown?: boolean;
  /** True when older messages remain on the server before messages[0]. */
  hasMore?: boolean;
  /** Side / split panes hold their own transcript outside the store: call
   * this instead of dispatching `loadOlderMessages`. */
  onLoadOlder?: () => void;
  /** Pending flag when `onLoadOlder` is set; otherwise the store's. */
  loadingOlder?: boolean;
}) {
  const dispatch = useStoreDispatch();
  const focusMessage = useStoreSelector((current) => current.focusMessage?.threadId === threadId ? current.focusMessage : null);
  const loadingOlder = useStoreSelector((current) => current.loadingOlder[threadId]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const transcriptRef = useRef<HTMLDivElement>(null);
  const topSentinelRef = useRef<HTMLDivElement>(null);

  // Scroll pinning: follow the bottom while the user hasn't scrolled away.
  // Follow breaks ONLY on an upward user gesture (wheel/touch/scrollbar/
  // keys), never on scroll position checks — content growth flickers "at
  // bottom" false for a frame, and breaking there kills follow permanently
  // (upstream-verified failure). Scrolling back to the end re-arms it.
  const [follow, setFollow] = useState(true);
  const followRef = useRef(true);
  const previousScrollTop = useRef(0);
  /** Scroll height at the last scroll event, so a row settling (the height
   * changes) is not read as the reader scrolling up. */
  const previousScrollHeight = useRef(0);
  const touchY = useRef(0);
  /** True from a search jump until the reader scrolls or follow is armed. */
  const landingRef = useRef(false);
  /** Where a resized pane was brought back to its end, or where follow was
   * switched off: a scroll event from there is not the reader's. */
  const keptEndRef = useRef<number | null>(null);

  // Windowed transcript: only a tail of the thread mounts (screenshots make
  // full threads DOM-heavy). The boundary is per owner+thread; a render-phase
  // reset re-tails it on switch so the old thread's boundary never flashes
  // into the new one. While the reader follows the bottom, new rows slide the
  // boundary up so the window stays one window long, except that it stops at
  // the person's newest message while that message is mounted and at most one
  // more window back: the question stays on screen while a turn of hidden tool
  // steps answers it, and the window never passes two windows. A thread that
  // shrinks (a branch switch) re-tails it (followWindowStart). The boundary
  // holds still once they have scrolled away, so the rows they are reading
  // stay put.
  // Callers derive everything else (last reply, working dots) from the FULL
  // list.
  const transcriptKey = `${ownerId}:${threadId}`;
  const tailStart = tailWindowStart(messages.length);
  const [transcriptWindow, setTranscriptWindow] = useState<{
    key: string;
    start: number;
    end: number | null;
    jumpNonce?: number;
  }>(() => ({
    key: transcriptKey,
    start: tailStart,
    end: null,
  }));
  const switched = transcriptWindow.key !== transcriptKey;
  const preExpandHeight = useRef<{ key: string; height: number } | null>(null);
  // An older page moves every index. The window stays on its rows, and only
  // opens at the front when the reader asked for the page.
  const prepended = usePrepended(transcriptKey, messages);
  const heldStart = transcriptWindow.start + (preExpandHeight.current?.key === transcriptKey ? 0 : prepended);
  const nextStart = switched
    ? tailStart
    : follow && transcriptWindow.end === null
      ? followWindowStart(messages, heldStart)
      : heldStart;
  const nextEnd = switched || transcriptWindow.end === null ? null : transcriptWindow.end + prepended;
  if (switched || nextStart !== transcriptWindow.start || nextEnd !== transcriptWindow.end) {
    setTranscriptWindow({ key: transcriptKey, start: nextStart, end: nextEnd, jumpNonce: switched ? undefined : transcriptWindow.jumpNonce });
  }
  const {
    visible: fullWindow,
    hiddenCount,
    laterCount,
    startIndex,
    endIndex,
  } = useMemo(
    () => resolveTranscriptWindow(messages, transcriptWindow.start, TRANSCRIPT_WINDOW_SIZE, transcriptWindow.end),
    [messages, transcriptWindow.start, transcriptWindow.end],
  );
  // Every row of the window mounts at once: the rows themselves are
  // virtualized (VirtualRow, #2755), so a switch draws only the tail that
  // fills the pane. (#2595's progressive paint re-rendered the window in idle
  // steps of 24 rows, each step a long frame: it is gone.)
  const windowedMessages = fullWindow;

  // Only LiveReply needs the words. This hook renders the whole chat shell.
  const streaming = useStreamSelector((stream) => Boolean(threadId && stream.streaming[threadId]));
  const smoothFollowRef = useRef(false);
  smoothFollowRef.current = smoothBottomFollow(streaming, prefersReducedMotion());
  const setBottomFollow = useCallback((next: boolean) => {
    if (!next && scrollRef.current) {
      haltBottomChase(scrollRef.current);
      // The glide stopped here may owe one more scroll event. Come after the
      // reader took over, it must not read as their own return to the end (#10866).
      keptEndRef.current = scrollRef.current.scrollTop;
    }
    if (next) landingRef.current = false;
    followRef.current = next;
    setFollow(next);
  }, []);
  // The pane can only move up when it overflows AND is not already at the
  // top. A short chat has nothing to scroll, so an upward gesture there must
  // not switch follow off (the "Jump to latest" pill would show for nothing).
  const canScrollUp = () => {
    const el = scrollRef.current;
    return Boolean(el && el.scrollTop > 0 && el.scrollHeight - el.clientHeight > BOTTOM_FOLLOW_THRESHOLD);
  };
  useBottomFollowResize(scrollRef, transcriptRef, followRef, transcriptShown ? transcriptKey : null, smoothFollowRef, landingRef, keptEndRef);

  useReaderOpens(scrollRef, () => setBottomFollow(false));
  useBarHeld(scrollRef, setBottomFollow, followRef, smoothFollowRef);

  // A thread switch keeps the same owner, so the key is the transcript.
  // The search-focus effect below still turns follow off for a jump.
  // Layout, not after paint: the pin below has to see follow on before the
  // first frame of the thread (a link or a reload starts at the top).
  useLayoutEffect(() => setBottomFollow(true), [transcriptKey, setBottomFollow]);

  // A search result may be hundreds of rows before the mounted tail. Open a
  // bounded window around it first; useFocusMessage then scrolls and flashes
  // the row after React commits that window.
  const appliedFocus = useRef<number | null>(null);
  useLayoutEffect(() => {
    const focus = focusMessage;
    if (!focus || focus.consumed || focus.threadId !== threadId || appliedFocus.current === focus.nonce) return;
    const targetIndex = messages.findIndex((message) => message.id === focus.messageId);
    if (targetIndex < 0) return;
    appliedFocus.current = focus.nonce;
    setBottomFollow(false);
    landingRef.current = true;
    previousScrollHeight.current = scrollRef.current?.scrollHeight ?? 0;
    // Keep the reader's rows in place while the glide prepares its destination.
    // Only replace the window if it cannot already draw the target.
    if (targetIndex >= startIndex && targetIndex < endIndex) return;
    const range = focusWindowRange(messages.length, targetIndex);
    setTranscriptWindow({ key: transcriptKey, ...range, jumpNonce: focus.nonce });
  }, [threadId, messages, setBottomFollow, focusMessage, transcriptKey, startIndex, endIndex]);
  // A waiting card can arrive after the first page. Start the DOM retry
  // window when that row arrives, even on a slow connection.
  useFocusMessage(
    threadId,
    !!focusMessage && (focusMessage.consumed || fullWindow.some(message => message.id === focusMessage.messageId)),
    transcriptWindow.jumpNonce === focusMessage?.nonce,
  );

  // Sending a message re-arms follow: the person wants the reply in view, even
  // if an earlier stray gesture switched follow off. Declared before the pin
  // effect so that effect already sees follow on. Only a NEW last user row
  // counts, never the first load of a thread.
  const lastRow = messages.at(-1);
  const lastUserRowId = lastRow?.role === "user" ? lastRow.id : null;
  const seenUserRow = useRef<{ key: string; id: string | null }>({ key: transcriptKey, id: lastUserRowId });
  if (seenUserRow.current.key !== transcriptKey) {
    seenUserRow.current = { key: transcriptKey, id: lastUserRowId };
  } else if (lastUserRowId !== null && lastUserRowId !== seenUserRow.current.id) {
    seenUserRow.current.id = lastUserRowId;
    // An ask about the passage on screen is a send that must not pull the
    // reader to the bottom, nor open the live tail over the rows they are reading.
    if (transcriptShown && !readPlaceKept(lastUserRowId, lastRow?.sendId)) {
      if (transcriptWindow.end !== null) setTranscriptWindow({ key: transcriptKey, start: tailStart, end: null });
      if (!followRef.current) setBottomFollow(true);
    }
  } else if (lastUserRowId === null) {
    seenUserRow.current.id = null;
  }

  // deps track the FULL messages.length, so expanding the window (which only
  // changes windowedMessages) can never re-trigger this bottom scrollTo.
  // `follow` is intentionally omitted: flipping it true used to yank the
  // viewport to the end. Re-pinning only arms future content; Jump to latest
  // and this effect on new rows do the scrolling.
  // useLayoutEffect: the first painted frame of a link or a reload is already
  // on the last message. A passive effect painted the tail at the top, then
  // jumped (a layout shift). A search jump pending for this thread owns the
  // position, so the pin does not fight it.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || !followRef.current) return;
    // A search jump that this commit has not applied yet owns the position.
    // Once it has been applied, a later send still pins the live tail.
    const focusPending = Boolean(
      focusMessage && !focusMessage.consumed && focusMessage.threadId === threadId && appliedFocus.current !== focusMessage.nonce,
    );
    if (focusPending) return;
    haltBottomChase(el);
    const height = el.scrollHeight;
    el.scrollTo({ top: height });
    previousScrollTop.current = el.scrollTop;
    previousScrollHeight.current = height;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- pinOn is the caller's dependency list
  }, [transcriptKey, threadId, messages.length, focusMessage, ...pinOn]);

  // Rows prepended at the front — Show earlier widening the local window, or
  // an older page arriving from the server — would push the row under the
  // reader down. Capture the height first, then after the commit shift
  // scrollTop by the growth so that row stays put (browser scroll anchoring
  // is disabled on this container). The capture belongs to the thread it was
  // taken in, and transcriptKey is a dependency so a switch drops a capture
  // from the thread being left instead of shifting the new one.
  const expandingRef = useRef(false);

  const holdRowForPrepend = () => {
    preExpandHeight.current = scrollRef.current ? { key: transcriptKey, height: scrollRef.current.scrollHeight } : null;
    // reading scrollback: a mid-expand stream event must not pin the bottom
    setBottomFollow(false);
  };
  const oldestId = messages[0]?.id;
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const captured = preExpandHeight.current;
    if (!captured || !el) {
      expandingRef.current = false;
      return;
    }
    preExpandHeight.current = null;
    if (captured.key !== transcriptKey) {
      expandingRef.current = false;
      return;
    }
    moveReadingPlace(el, el.scrollTop + el.scrollHeight - captured.height);
    // keep the resume-follow heuristic from reading the restore as a
    // downward user scroll
    previousScrollTop.current = el.scrollTop;
    expandingRef.current = false;
  }, [transcriptWindow.start, oldestId, transcriptKey]);

  useTranscriptReturn({ scrollRef, transcriptKey, transcriptWindow, setTranscriptWindow, followRef, setBottomFollow, previousScrollTop });

  const showEarlier = () => {
    holdRowForPrepend();
    const start = expandWindowStart(startIndex);
    setTranscriptWindow((w) => ({ ...w, start }));
  };
  const showLater = () => {
    setBottomFollow(false);
    const nextEnd = Math.min(messages.length, endIndex + TRANSCRIPT_WINDOW_SIZE);
    setTranscriptWindow((w) => ({ ...w, end: nextEnd >= messages.length ? null : nextEnd }));
  };
  // Scrollback across the network: the snapshot holds a bounded page, and
  // everything before it is still on the server. A side / split pane passes
  // its own loader; the main chat uses the store.
  const olderPending = onLoadOlder ? Boolean(loadingOlderOverride) : Boolean(loadingOlder);
  const requestOlder = useCallback(() => {
    if (onLoadOlder) onLoadOlder();
    else dispatch({ type: "loadOlderMessages", threadId });
  }, [onLoadOlder, dispatch, threadId]);
  useSearchPaging(focusMessage, messages, hasMore, olderPending, requestOlder);
  const loadOlder = () => {
    holdRowForPrepend();
    requestOlder();
  };

  useEffect(() => {
    if (!olderPending) expandingRef.current = false;
  }, [olderPending]);

  // Seamless reverse infinite scroll: automatically reveals earlier messages
  // when scrolling up near the top.
  const triggerAutoEarlier = useCallback(() => {
    if (expandingRef.current) return;
    if (hiddenCount > 0) {
      expandingRef.current = true;
      holdRowForPrepend();
      const start = expandWindowStart(startIndex);
      setTranscriptWindow((w) => ({ ...w, start }));
    } else if (hasMore && !olderPending) {
      expandingRef.current = true;
      holdRowForPrepend();
      requestOlder();
    }
  }, [hiddenCount, startIndex, hasMore, olderPending, requestOlder, transcriptKey]);

  useEffect(() => {
    const sentinel = topSentinelRef.current;
    const root = scrollRef.current;
    if (!sentinel || !root || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry?.isIntersecting) {
          triggerAutoEarlier();
        }
      },
      { root, rootMargin: "250px 0px 0px 0px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [triggerAutoEarlier]);

  const jumpToLatest = useCallback(() => {
    setBottomFollow(true);
    setTranscriptWindow({ key: transcriptKey, start: tailStart, end: null });
    const pane = scrollRef.current;
    requestAnimationFrame(() => {
      if (pane && pane === scrollRef.current && followRef.current) {
        pane.scrollTo({ top: pane.scrollHeight, behavior: scrollMotion() });
      }
    });
  }, [setBottomFollow, transcriptKey, tailStart]);

  const pressedHereRef = usePressedHere(scrollRef);

  // PageUp, Home and ArrowUp detach like an upward wheel. End resumes follow.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !transcriptShown) return;
      if (e.key !== "End" && e.key !== "PageUp" && e.key !== "Home" && e.key !== "ArrowUp") return;
      // Only a key that scrolls the transcript counts: not while typing, nor
      // inside a menu, listbox, dialog or editable region, where the key
      // moves a selection or the caret.
      const target = e.target instanceof Element ? e.target : null;
      if (
        target?.closest(
          'textarea, input, select, [contenteditable=""], [contenteditable="true"], [role="menu"], [role="listbox"], [role="combobox"], [role="dialog"], [role="tablist"], [role="slider"]',
        )
      ) {
        return;
      }
      if (e.key === "End") {
        if (!endIsHere(e, target, scrollRef.current, pressedHereRef.current)) return;
        // Native End can land at the old bottom after the reply has grown.
        // Arm follow now, before the scroll, just like the latest pill.
        e.preventDefault();
        jumpToLatest();
        return;
      }
      if (canScrollUp()) setBottomFollow(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- canScrollUp reads refs only
  }, [setBottomFollow, jumpToLatest, transcriptShown]);

  useLiveTopicJump(threadId, focusMessage, jumpToLatest);

  // For the scrolling element, next to ref={scrollRef}.
  const scrollHandlers = transcriptScrollHandlers({
    scrollRef,
    followRef,
    previousScrollTop,
    previousScrollHeight,
    touchY,
    landingRef,
    keptEndRef,
    setBottomFollow,
    canScrollUp,
    triggerAutoEarlier,
  });

  return {
    scrollRef,
    transcriptRef,
    topSentinelRef,
    transcriptKey,
    following: follow,
    /** Read outside render (an observer callback): whether the pane follows the bottom. */
    followRef,
    /** Stop following the bottom: a jump the caller makes itself (the single
     * stream's earlier topics) must not be pulled back by the next growth. */
    stopFollowing: () => setBottomFollow(false),
    windowedMessages,
    hiddenCount,
    laterCount,
    olderPending,
    hasEarlier: hiddenCount > 0 || Boolean(hasMore),
    showEarlier,
    showLater,
    loadOlder,
    jumpToLatest,
    scrollHandlers,
  };
}
