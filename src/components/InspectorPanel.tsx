// The raw event inspector: what a thread's turns actually looked like on
// the wire, for the moment a bot misbehaves and the chat view can't say
// why. Three lenses over the same thread:
//
//   Run log — readable, redacted activity from the visible conversation.
//   Events — the harness's normalized RuntimeEvent stream: turns, tool
//            items, requests, token usage, errors. Follows the app's live
//            stream.
//   Raw    — the provider's own protocol messages, verbatim (the native
//            tee). Read from disk; refreshed when a turn settles.
//
// Nothing here is captured for the panel's sake — both logs already exist
// under ~/.sagax (server/harness/bus.ts, server/drivers/native.ts).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bug, ChevronDown, ChevronRight, PanelRight, RefreshCw } from "lucide-react";
import { api, visibleMessages, type Bot } from "@/state/store";
import { useStoreDispatch } from "@/state/store-selector";
import { cn } from "@/lib/cn";
import { TabIndicator, TabIndicatorGroup } from "@/components/TabIndicator";
import { CIRCLE_BUTTON } from "@/lib/circle-button";
import { useCaptionChrome, useMacInsetChrome } from "@/components/DesktopCapabilities";
import { formatTime, inspectorCountLine, toRows, type InspectorRow } from "@/lib/inspector";
import { appendInspectorRuntime, holdInspectorRuntime, mergeInspectorSnapshot, NO_HELD_RUNTIME, releaseInspectorRuntime, type HeldInspectorRuntime } from "@/lib/inspector-window";
import type { InspectorPage } from "../../shared/inspector";
import { listenLiveFrames } from "@/lib/live-events";
import type { RuntimeEvent } from "../../shared/runtime-events";
import { RunLog } from "./RunLog";
import { timelineEvents } from "@/lib/taskTimeline";
import { t } from "@/lib/i18n";
import { readableError } from "@/lib/plain-error";
import { shellTopbar } from "@/lib/shell-facts";

type Lens = "run" | "events" | "raw";

/** The tabs' words, shown as the locale files write them (#3676). */
const LENS_LABEL = { run: "inspector.run.title", events: "inspector.events.title", raw: "inspector.raw.title" } as const;

export function InspectorPanel({ bot }: { bot: Bot }) {
  const dispatch = useStoreDispatch();
  // Docked flush under the Windows caption corner: drop the header 16px.
  const { padClass, dragProps } = useCaptionChrome();
  const { macInset, browser } = useMacInsetChrome();
  const threadId = bot.threadId;
  const [lens, setLens] = useState<Lens>("run");
  const activity = useMemo(() => timelineEvents(visibleMessages(bot), bot), [bot]);
  const [latestPage, setLatestPage] = useState<InspectorPage | null>(null);
  // A reload can replace even the row being read. Keep one bounded snapshot
  // on screen while disk reads continue updating the latest page.
  const [readingPage, setReadingPage] = useState<InspectorPage | null>(null);
  const page = readingPage ?? latestPage;
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const listRef = useRef<HTMLDivElement>(null);
  /** Whether the person is at the tail of the list, as their last scroll left
   * it (onScroll). Scrolled up, they read above the tail: new live events wait
   * (heldRuntime) so the rows they read are not pushed out from under them. */
  const stickToBottom = useRef(true);
  /** Live events held while the person reads above the tail, bounded to the
   * window (lib/inspector-window). They go in, in order and before any newer
   * one, when the person is back at the tail (putIn). */
  const heldRuntime = useRef<HeldInspectorRuntime>(NO_HELD_RUNTIME);
  /** The rows the person has open, by event id: the window keeps them when
   * newer live events push them past the last 400 (appendInspectorRuntime). */
  const openRows = useRef<ReadonlySet<string>>(new Set());
  const loadAbort = useRef<AbortController | null>(null);
  /** The Reload button reads the disk through the same path the live stream
   * does. */
  const managedRefresh = useRef<() => void>(() => {});
  /** The disk read in flight, with the live events that arrive during its
   * flight: its answer is what was on disk when it started, and the events
   * after it belong to the page it leaves (load), so none is lost. */
  const loadInFlight = useRef<{ live: RuntimeEvent[] } | null>(null);

  /** The person reads above the tail: they scrolled up, on a list long enough
   * to scroll. A list that no longer overflows has no tail to leave, so no
   * event waits there for a scroll that cannot come. */
  const readsAboveTail = useCallback(() => {
    const el = listRef.current;
    if (!stickToBottom.current && el && el.scrollHeight <= el.clientHeight) {
      stickToBottom.current = true;
      setReadingPage(null);
    }
    return !stickToBottom.current;
  }, []);
  /** Live events go in at the tail, in one page update: what was held goes
   * first, in the order it came, so no newer event passes it. */
  const putIn = useCallback((events: readonly RuntimeEvent[]) => {
    const batch = holdInspectorRuntime(heldRuntime.current, events);
    heldRuntime.current = NO_HELD_RUNTIME;
    const keep = openRows.current;
    setLatestPage((prev) => releaseInspectorRuntime(prev, batch, keep));
  }, []);

  const load = useCallback(async () => {
    loadAbort.current?.abort();
    const controller = new AbortController();
    loadAbort.current = controller;
    // A read that replaces one still in flight takes over the live events of
    // that flight: they are as new to this read's answer as to the one it
    // replaces.
    const read = { live: loadInFlight.current?.live ?? [] };
    loadInFlight.current = read;
    try {
      const next = await api<InspectorPage>(`/api/threads/${threadId}/events?limit=400`, {
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      // The read wins over what the panel holds, except the live events it
      // has not written yet (a read can lag the stream), which it keeps
      // (mergeInspectorSnapshot). The live events held for the person and
      // those of this read's flight are newer than its answer: they go after
      // it, the held ones first, in the order they came, so no event of the
      // turn is lost or passed by a newer one.
      const pending = [...heldRuntime.current.events, ...read.live];
      heldRuntime.current = NO_HELD_RUNTIME;
      const merged = appendInspectorRuntime(next, pending) ?? next;
      setLatestPage((prev) => mergeInspectorSnapshot(prev, merged));
      setError(null);
    } catch (e) {
      if (controller.signal.aborted) return;
      setError(readableError(e));
      // The page stays: the events of the failed read's flight go in as live
      // ones would.
      if (readsAboveTail()) heldRuntime.current = holdInspectorRuntime(heldRuntime.current, read.live);
      else putIn(read.live);
    } finally {
      // Only the read that still owns the flight ends it: a read a newer one
      // replaced leaves the newer one's events waiting for its answer.
      if (loadInFlight.current === read) loadInFlight.current = null;
      if (loadAbort.current === controller) loadAbort.current = null;
    }
  }, [threadId, readsAboveTail, putIn]);

  // history from disk on open / thread change
  useEffect(() => {
    setLatestPage(null);
    setReadingPage(null);
    setExpanded(new Set());
    stickToBottom.current = true;
    heldRuntime.current = NO_HELD_RUNTIME;
    loadInFlight.current = null;
    void load();
    return () => loadAbort.current?.abort();
  }, [load]);

  // live: append this thread's runtime events as the app's stream carries
  // them, and re-read the disk when a turn settles so the native tee (not on
  // the stream) catches up. What the panel holds is a window (lib/inspector-
  // window): on a long turn with the panel open it keeps the last 400 events
  // of each log kind instead of every one, so neither the page nor the
  // re-render grows with the length of the turn.
  useEffect(() => {
    let settle: ReturnType<typeof setTimeout> | null = null;

    // A gap the stream could not replay is on disk: reload it.
    managedRefresh.current = () => void load();
    const stopLive = listenLiveFrames({
      onMissedFrames: () => void load(),
      onFrame: (frame) => {
        if (frame.kind !== "runtime") return;
        const runtime = frame.event;
        if (runtime.threadId !== threadId) return;
        // A disk read answers with what was on disk when it started, which a
        // turn can outlive: live events of the read's flight wait for its
        // answer and are added to the page it leaves (load).
        const inFlight = loadInFlight.current;
        if (inFlight) inFlight.live.push(runtime);
        // A person scrolled up to read: the event waits and goes in when they
        // return to the tail (onScroll). At the tail it goes in now, after
        // anything still held.
        else if (readsAboveTail()) heldRuntime.current = holdInspectorRuntime(heldRuntime.current, [runtime]);
        else putIn([runtime]);
        if (runtime.type === "turn.completed" || runtime.type === "runtime.error") {
          if (settle) clearTimeout(settle);
          settle = setTimeout(() => void load(), 400);
        }
      },
    });
    return () => {
      managedRefresh.current = () => {};
      stopLive();
      if (settle) clearTimeout(settle);
    };
  }, [threadId, load, readsAboveTail, putIn]);

  const entries = useMemo(
    () => (page ? page.entries.filter((e) => (lens === "raw" ? e.kind === "native" : e.kind === "runtime")) : []),
    [page, lens],
  );
  const rows = useMemo(() => toRows(entries), [entries]);

  // Follow the tail unless the user has scrolled up to read: once the new
  // rows are drawn, so the height read is the drawn one (and the same update
  // under React StrictMode reads the same height).
  useEffect(() => {
    const el = listRef.current;
    if (!el || !stickToBottom.current) return;
    const follow = () => {
      // The reader may have scrolled up since this frame was requested.
      if (stickToBottom.current) el.scrollTop = el.scrollHeight;
    };
    const frame = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(frame);
  }, [page?.entries.length, rows.length, lens, readingPage]);
  const resumeFollowing = () => {
    stickToBottom.current = true;
    setReadingPage(null);
    if (heldRuntime.current.events.length > 0) putIn([]);
  };
  const onScroll = () => {
    const el = listRef.current;
    if (!el) return;
    const atTail = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    if (atTail === stickToBottom.current) return;
    if (atTail) resumeFollowing();
    else {
      stickToBottom.current = false;
      setReadingPage(page);
    }
  };

  const toggle = (key: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  /** The rows a person has open stay in the window (openRows) while newer
   * live events push them past the last 400. An open row never holds the live
   * events: only a scroll above the tail does (onScroll), so at the tail the
   * lens keeps following the stream. The last row closed at the tail: its
   * detail is gone, so the list goes back to the tail. */
  useEffect(() => {
    openRows.current = expanded;
    const el = listRef.current;
    if (expanded.size === 0 && el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [expanded]);

  const shown = entries.length;
  const total = lens === "raw" ? (page?.total.native ?? 0) : (page?.total.runtime ?? 0);
  // a long log still being counted: its total is only a lower bound
  const counting = lens === "raw" ? page?.totalPartial?.native : page?.totalPartial?.runtime;

  return (
    <aside aria-label={t("chat.inspector")} className="app-docked-panel animate-panel-in absolute inset-0 z-40 flex h-full min-w-0 flex-col border-l-[0.5px] border-pane-edge bg-app lg:static lg:z-auto lg:w-[min(460px,45vw)] lg:shrink-0">
      {(macInset || browser) && <div className="content-topbar-strip" />}
      <div ref={shellTopbar} {...dragProps} className={cn("content-topbar flex items-center justify-between px-4 py-3", padClass)}>
        <span className="flex items-center gap-2 text-[13px] font-medium leading-[18px] text-ink">
          <Bug size={16} className="text-ink-secondary" /> {t("chat.inspector")}
        </span>
        <button
          onClick={() => dispatch({ type: "toggleInspector", open: false })}
          aria-label={t("inspector.close")}
          title={t("inspector.close")}
          className={CIRCLE_BUTTON}
        >
          <PanelRight size={18} strokeWidth={1.75} />
        </button>
      </div>

      <div className="content-card-body flex min-h-0 flex-1 flex-col">
      {/* #3676: a longer language never breaks a word across lines: the count
          and Reload move together to their own line when the tabs leave no room. */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b-[0.5px] border-hairline-weak px-4 pb-2.5">
        <div role="tablist" aria-label={t("inspector.views")} className="flex gap-1" onKeyDown={(event) => {
          const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
          const current = tabs.indexOf(document.activeElement as HTMLButtonElement);
          const next = event.key === "ArrowRight" ? (current + 1) % tabs.length
            : event.key === "ArrowLeft" ? (current + tabs.length - 1) % tabs.length
              : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : -1;
          if (next < 0) return;
          event.preventDefault();
          tabs[next].focus();
          tabs[next].click();
        }}>
          <TabIndicatorGroup>
          {(["run", "events", "raw"] as const).map((l) => (
            <button
              key={l}
              type="button"
              role="tab"
              id={`inspector-tab-${l}`}
              aria-selected={lens === l}
              aria-controls={`inspector-panel-${l}`}
              tabIndex={lens === l ? 0 : -1}
              onClick={() => {
                if (l !== lens && readingPage) resumeFollowing();
                setLens(l);
              }}
              // Settings' borderless pills (2026-10-16): the chosen one filled.
              className={cn(
                "relative inline-flex h-7 min-h-[44px] items-center whitespace-nowrap rounded-full px-2.5 text-[13px] leading-[18px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 motion-reduce:transition-none md:min-h-0",
                lens === l ? "text-ink" : "text-ink-secondary hover:bg-hover hover:text-ink",
              )}
            >
              {lens === l && <TabIndicator className="bg-selected" />}
              <span className="relative">{t(LENS_LABEL[l])}</span>
            </button>
          ))}
          </TabIndicatorGroup>
        </div>
        {lens !== "run" && <span className="ml-auto flex items-center gap-2">
          <span className="whitespace-nowrap text-[11px] text-ink-secondary">
            {inspectorCountLine(page ? { shown, total, counting: Boolean(counting) } : null)}
          </span>
          <button type="button" onClick={() => managedRefresh.current()} className="ui-icon-button" title={t("inspector.reload")} aria-label={t("inspector.reload")}>
            <RefreshCw size={14} />
          </button>
        </span>}
      </div>

      <div role="tabpanel" id={`inspector-panel-${lens}`} aria-labelledby={`inspector-tab-${lens}`} tabIndex={0} className="flex min-h-0 flex-1 flex-col outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60">
      {/* At the tail, browser anchoring would move the viewport up on each
          eviction. Above it, the reading snapshot keeps the rows in place. */}
      {lens === "run" ? <RunLog key={threadId} events={activity} /> : <div ref={listRef} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto [overflow-anchor:none] font-mono text-[11.5px]">
        {error && <div className="px-4 py-3 text-danger">{t("inspector.loadError", { error })}</div>}
        {page && rows.length === 0 && !error && (
          <div className="px-4 py-6 text-ink-secondary">
            {t(lens === "raw" ? "inspector.raw.empty" : "inspector.events.empty")}
          </div>
        )}
        {rows.map((row) => (
          <Row key={row.key} row={row} open={expanded.has(row.key)} onToggle={() => toggle(row.key)} />
        ))}
      </div>}
      </div>
      </div>
    </aside>
  );
}

function Row({ row, open, onToggle }: { row: InspectorRow; open: boolean; onToggle: () => void }) {
  return (
    <div
      className={cn(
        "border-b border-hairline/20",
        row.tone === "boundary" && "bg-raised/40",
        row.tone === "error" && "bg-danger/10",
      )}
    >
      <button onClick={onToggle} className="flex w-full items-start gap-2 px-3 py-1.5 text-left hover:bg-raised/60">
        <span className="mt-[1px] shrink-0 text-ink-secondary">{open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}</span>
        <span className="shrink-0 tabular-nums text-ink-secondary">{formatTime(row.at)}</span>
        <span
          className={cn(
            "shrink-0 rounded px-1 text-[10.5px]",
            row.kind === "native" ? "bg-accent/15 text-accent" : row.tone === "error" ? "bg-danger/20 text-danger" : "bg-inset text-ink-secondary",
          )}
        >
          {row.tag}
          {row.count > 1 ? ` ×${row.count}` : ""}
        </span>
        <span className={cn("min-w-0 flex-1 truncate", row.tone === "error" ? "text-danger" : "text-ink")}>{row.summary}</span>
      </button>
      {open && (
        <pre className="max-h-[50vh] overflow-auto whitespace-pre-wrap break-all border-t border-hairline/20 bg-app px-3 py-2 text-[11px] leading-relaxed text-ink">
          {JSON.stringify(row.data, null, 2)}
        </pre>
      )}
    </div>
  );
}
