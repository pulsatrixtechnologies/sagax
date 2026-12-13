// A bot's activity: what it did, in plain words, with the outcome. The
// receipt view — for the person who wants to know what ran while they were
// away, not the wire-level inspector next to it.
//
// Nothing here is captured for the panel's sake. The harness folds the
// thread's runtime events and the decision log into rows (server/activity/activity.ts);
// this only asks for them, and asks again when a turn settles.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ListChecks, RefreshCw, X } from "lucide-react";
import { api, openBotThread, type Bot } from "@/state/store";
import { useStoreDispatch } from "@/state/store-selector";
import { useShowThreads } from "@/lib/thread-preferences";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { CIRCLE_BUTTON } from "@/lib/circle-button";
import { useCaptionChrome } from "@/components/DesktopCapabilities";
import {
  formatActivityTime,
  groupActivityByDay,
  outcomeChip,
  type ActivityRow,
  type ChipTone,
} from "@/lib/activity";
import { listenLiveFrames } from "@/lib/live-events";
import { readableError } from "@/lib/plain-error";

const LIMIT = 300;

const TONE_CLASS: Record<ChipTone, string> = {
  ok: "bg-accent/12 text-accent",
  danger: "bg-danger/15 text-danger",
  accent: "bg-accent/12 text-accent",
  warn: "bg-warning/15 text-warning",
};

export function ActivityPanel({ bot }: { bot: Bot }) {
  const dispatch = useStoreDispatch();
  const { padClass, dragProps } = useCaptionChrome();
  const [rows, setRows] = useState<ActivityRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loadAbort = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    loadAbort.current?.abort();
    const controller = new AbortController();
    loadAbort.current = controller;
    try {
      const next = await api<{ rows: ActivityRow[] }>(`/api/bots/${bot.id}/activity?limit=${LIMIT}`, {
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setRows(next.rows);
      setError(null);
    } catch (e) {
      if (controller.signal.aborted) return;
      setError(readableError(e));
    } finally {
      if (loadAbort.current === controller) loadAbort.current = null;
    }
  }, [bot.id]);

  useEffect(() => {
    setRows(null);
    void load();
    return () => loadAbort.current?.abort();
  }, [load]);

  // Re-read when one of this bot's turns settles or a card is answered
  // (both change what a row says), and when the app's live stream lost
  // frames it could not replay.
  const threadIds = useMemo(
    () => new Set([bot.threadId, ...(bot.tasks ?? []).map((task) => task.threadId)]),
    [bot.threadId, bot.tasks],
  );
  useEffect(() => {
    let settle: ReturnType<typeof setTimeout> | null = null;
    const stopLive = listenLiveFrames({
      onMissedFrames: () => void load(),
      onFrame: (frame) => {
        if (frame.kind !== "runtime") return;
        const runtime = frame.event;
        if (!threadIds.has(runtime.threadId)) return;
        if (
          runtime.type === "turn.completed" ||
          runtime.type === "runtime.error" ||
          runtime.type === "request.opened" ||
          runtime.type === "request.resolved" ||
          runtime.type === "item.completed"
        ) {
          if (settle) clearTimeout(settle);
          settle = setTimeout(() => void load(), 400);
        }
      },
    });
    return () => {
      stopLive();
      if (settle) clearTimeout(settle);
    };
  }, [threadIds, load]);

  const days = useMemo(() => (rows ? groupActivityByDay(rows, new Date()) : []), [rows]);

  const showThreads = useShowThreads();
  const jump = (row: ActivityRow) => {
    // the one-conversation gate: an earlier topic scrolls the conversation
    // back, a job or a run opens beside it (openBotThread)
    if (row.threadId !== bot.threadId && threadIds.has(row.threadId)) openBotThread(dispatch, bot, row.threadId, showThreads);
  };

  return (
    <aside aria-label={t("botActivity.aria", { name: bot.name })} className="animate-panel-in flex h-full w-[400px] max-w-full shrink-0 flex-col border-l-[0.5px] border-pane-edge bg-app max-md:absolute max-md:inset-y-0 max-md:right-0 max-md:z-30">
      {/* 2026-10-16: Settings' type: a 13 px title, round buttons,
          grey day headings over the rows. */}
      <div {...dragProps} className={cn("flex items-center justify-between px-4 py-3", padClass)}>
        <span className="flex items-center gap-2 text-[13px] font-medium leading-[18px] text-ink">
          <ListChecks size={16} className="text-ink-secondary" /> {t("botActivity.title")}
        </span>
        <span className="flex items-center gap-1">
          <button
            onClick={() => void load()}
            className="ui-icon-button"
            title={t("botActivity.reload")}
            aria-label={t("botActivity.reloadAria")}
          >
            <RefreshCw size={14} />
          </button>
          <button
            onClick={() => dispatch({ type: "toggleActivity", open: false })}
            aria-label={t("botActivity.close")}
            title={t("botActivity.close")}
            className={CIRCLE_BUTTON}
          >
            <X size={18} strokeWidth={1.75} />
          </button>
        </span>
      </div>

      <p className="px-4 pb-2 text-[12px] leading-4 text-ink-secondary">
        {t("botActivity.intro", { name: bot.name })}
      </p>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {error && <div className="px-4 py-3 text-[13px] text-danger">{t("botActivity.loadError", { error })}</div>}
        {rows && rows.length === 0 && !error && (
          <div className="px-4 py-6 text-[13px] text-ink-secondary">
            {t("botActivity.empty", { name: bot.name })}
          </div>
        )}
        {!rows && !error && <div className="px-4 py-6 text-[13px] text-ink-secondary">{t("botActivity.loading")}</div>}
        {days.map((day) => (
          <section key={day.key}>
            <h3 className="sticky top-0 bg-app px-4 pb-1 pt-3 text-[13px] font-normal leading-[18px] text-ink-secondary">
              {day.label}
            </h3>
            {day.rows.map((row) => (
              <ActivityLine key={`${row.threadId}:${row.at}:${row.tool}:${row.requestId ?? ""}`} row={row} current={row.threadId === bot.threadId} onJump={() => jump(row)} />
            ))}
          </section>
        ))}
      </div>
    </aside>
  );
}

function ActivityLine({ row, current, onJump }: { row: ActivityRow; current: boolean; onJump: () => void }) {
  const chip = outcomeChip(row.outcome);
  return (
    <button
      type="button"
      onClick={onJump}
      className="flex w-full items-start gap-3 px-4 py-2 text-left transition-colors hover:bg-hover focus-visible:bg-hover focus-visible:outline-none motion-reduce:transition-none"
      title={current ? row.tool : t("botActivity.inOtherTask", { tool: row.tool })}
    >
      <span className="mt-[2px] shrink-0 tabular-nums text-[11px] text-ink-secondary">{formatActivityTime(row.at)}</span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-[13px] text-ink">
          {row.app && <span className="font-medium">{row.app}</span>}
          {row.app && <span className="text-ink-secondary">·</span>}
          <span className="truncate">{row.label}</span>
        </span>
        {row.summary && (
          <span className="mt-0.5 block truncate font-mono text-[11px] text-ink-secondary">{row.summary}</span>
        )}
      </span>
      <span className={cn("mt-[2px] shrink-0 rounded px-1.5 py-0.5 text-[10.5px] font-medium", TONE_CLASS[chip.tone])}>
        {chip.text}
      </span>
    </button>
  );
}
