import { Check, ChevronRight, CircleAlert, CirclePause, History, Play, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { BOT_TASKS_EVENT, type BotTasksEventDetail } from "@/lib/bot-task-events";
import { cn } from "@/lib/cn";
import { GROUPED_CARD, GROUPED_ROW } from "@/lib/grouped-card";
import { t } from "@/lib/i18n";
import { relativeTime } from "@/lib/memory";
import { useShowThreads } from "@/lib/thread-preferences";
import { api, openBotThread, type Bot } from "@/state/store";
import { useStoreDispatch } from "@/state/store-selector";
import type { UnfinishedRun, WorkStep } from "../../../shared/unfinished-work";
import { EmptyArt } from "../EmptyState";
import { listPath } from "./BotTaskSection";

export function BotWorkSection({ bot }: { bot: Bot }) {
  const dispatch = useStoreDispatch();
  const threadsShown = useShowThreads();
  return <UnfinishedWork botId={bot.id} onOpen={(threadId) => openBotThread(dispatch, bot, threadId, threadsShown)} />;
}

const labelOf = (step: WorkStep) => step.label || t("botWork.step", { step: step.step });
const actionClass = "flex min-h-11 items-center justify-center gap-1 rounded-full px-2 font-medium hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent";

export function UnfinishedWork({ botId, onOpen }: { botId: string; onOpen: (threadId: string) => void }) {
  const { items, selected, select, pending, failed, send } = useUnfinishedWork(botId);
  if (!items) return null;
  const active = selected === null ? null : items.find((item) => item.id === selected) ?? items[0];
  return (
    <section data-bot-settings-section="unfinished-work" className="flex flex-col gap-3 text-[13px] leading-[18px]">
      <h2 className="flex items-center gap-2 font-normal text-ink-secondary">
        <History size={16} aria-hidden="true" />{t("botWork.title")}
        {items.length > 0 && <span className="ml-auto">{items.length}</span>}
      </h2>
      {items.length === 0 ? (
        <div className={cn(GROUPED_CARD, "items-center py-4 text-center")}>
          <EmptyArt kind="inbox" />
          <p className="mt-2 font-medium">{t("botWork.current")}</p>
          <p className="text-ink-secondary">{t("botWork.empty")}</p>
        </div>
      ) : (
        <ul className={GROUPED_CARD}>
          {items.map((item) => {
            const expanded = active?.id === item.id;
            const Status = item.paused ? CirclePause : CircleAlert;
            const when = relativeTime(item.failedAt);
            return (
              <li key={item.id} className={cn(GROUPED_ROW, "break-words")}>
                <button type="button" aria-expanded={expanded} className="block w-full rounded text-left focus-visible:ring-2 focus-visible:ring-accent"
                  onClick={() => select(expanded ? null : item.id)}>
                  <span className="flex items-center gap-2 text-[12px] text-ink-secondary">
                    <Status size={15} aria-hidden="true" className={item.paused ? "" : "text-danger"} />
                    <span className={item.paused ? "" : "text-danger"}>{t(item.paused ? "botPanel.access.paused" : "botWork.failed")}</span>
                    <span className="ml-auto">{when.charAt(0).toLocaleUpperCase() + when.slice(1)}</span>
                  </span>
                  <span className="mt-2 flex min-h-8 items-center gap-2 font-medium">
                    <span className="min-w-0 flex-1">{item.title}</span>
                    <ChevronRight size={16} aria-hidden="true" className={cn("shrink-0 motion-safe:transition-transform", expanded && "rotate-90")} />
                  </span>
                </button>
                {expanded && (
                  <div className="mt-3 motion-safe:animate-rise">
                    <ol className="flex flex-col gap-2 rounded-lg bg-panel p-3">
                      {item.steps.map((step) => (
                        <li key={step.step} className="flex items-start gap-2">
                          {step.status === "done" ? <Check size={15} className="mt-0.5 shrink-0" aria-label={t("botTasks.done")} /> :
                            <Status size={15} className={cn("mt-0.5 shrink-0", !item.paused && "text-danger")} aria-label={t(item.paused ? "botPanel.access.paused" : "botWork.failed")} />}
                          <span className="min-w-0">{labelOf(step)}</span>
                        </li>
                      ))}
                    </ol>
                    {item.note && <p className="mt-2 text-ink-secondary">{item.note}</p>}
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-1">
                      <button type="button" data-work-action="open" className={actionClass} onClick={() => onOpen(item.threadId)}>{t("botTasks.open")}</button>
                      <button type="button" data-work-action="restart" disabled={pending} className={cn(actionClass, "text-ink-secondary")} onClick={() => send(item, "restart")}>
                        <RotateCcw size={14} />{t("botWork.restart")}
                      </button>
                      <button type="button" data-work-action="resume" disabled={pending} className={cn(actionClass, "bg-accent px-3 text-accent-ink hover:bg-accent hover:brightness-110")} onClick={() => send(item, "resume")}>
                        <Play size={14} />{t("botPanel.routines.resume")}
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {failed && <p role="alert" className="text-danger">{t("botTasks.startFailed")}</p>}
    </section>
  );
}

export function useUnfinishedWork(botId: string) {
  const [unavailable, setUnavailable] = useState(false);
  const [items, setItems] = useState<UnfinishedRun[]>();
  const [selected, select] = useState<string | null>();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const seq = useRef(0);
  const load = useCallback(async () => {
    const current = ++seq.current;
    try {
      const { work } = await api<{ work?: UnfinishedRun[] }>(listPath(botId) + "?work=1");
      if (seq.current === current) {
        setUnavailable(!Array.isArray(work));
        if (Array.isArray(work)) setItems(work);
      }
    } catch {
      if (seq.current === current) setUnavailable(true);
      // Keep the last successful read. Older servers have no work list.
    }
  }, [botId]);
  useEffect(() => {
    void load();
    const refresh = (event: Event) => {
      if ((event as CustomEvent<BotTasksEventDetail>).detail?.botId === botId) void load();
    };
    window.addEventListener(BOT_TASKS_EVENT, refresh);
    window.addEventListener("focus", load);
    return () => {
      seq.current++;
      window.removeEventListener(BOT_TASKS_EVENT, refresh);
      window.removeEventListener("focus", load);
    };
  }, [botId, load]);

  const send = async (item: UnfinishedRun, action: "resume" | "restart") => {
    const last = item.steps.at(-1);
    if (pending || !last) return;
    setPending(true);
    setFailed(false);
    const text = action === "restart" ? t("botWork.restartRequest", { title: item.title })
      : t("botWork.continueRequest", { title: item.title, step: last.step, label: labelOf(last) });
    try {
      await api("/api/bots/" + encodeURIComponent(botId) + "/messages", {
        method: "POST", body: JSON.stringify({ text, typed: false, threadId: item.threadId, busyMode: "after", work: { id: item.id, action, failedAt: item.failedAt } }),
      });
      setItems((current) => current?.filter((row) => row.id !== item.id));
      select(undefined);
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
      void load();
    }
  };

  return { items, selected, select, pending, failed, send, load, unavailable };
}
