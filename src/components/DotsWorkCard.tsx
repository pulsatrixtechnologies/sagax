import { CalendarDays, Pause, Play, RotateCw } from "lucide-react";
import { useState } from "react";
import { activeLocale, t } from "@/lib/i18n";
import { scheduleLabel } from "@/lib/schedule-label";
import { threadTitleForDisplay } from "@/lib/untitled-thread-title";
import { api, type Bot } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import type { UnfinishedRun, WorkStep } from "../../shared/unfinished-work";
import { BotPanelSections } from "./bot-settings/BotPanelLayout";
import { BotTaskSection } from "./bot-settings/BotTaskSection";
import { useUnfinishedWork } from "./bot-settings/UnfinishedWork";

const heading = "mb-1 text-[13px] font-semibold text-ink-secondary";
const action = "inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-3 text-sm font-medium hover:bg-raised-hover";

function Timeline({ steps }: { steps: WorkStep[] }) {
  const locale = activeLocale();
  const date = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" });
  const clock = new Intl.DateTimeFormat(locale === "fr" ? "fr-CA" : locale, { hour: "numeric", minute: "2-digit" });
  return <ol className="ml-1 mt-3 border-l border-hairline pl-5 text-sm">
    {steps.map(step => <li key={step.step} className="relative mb-2">
      <span aria-hidden="true" className={`absolute -left-[25px] top-1.5 size-2.5 rounded-full ${step.status === "failed" ? "bg-warning" : "bg-ink-secondary"}`} />
      <time className="block text-[13px] text-ink-secondary">{date.format(step.at)} · {clock.format(step.at)}</time>
      {step.label || t("botWork.step", { step: step.step })}
    </li>)}
  </ol>;
}

function Schedule({ bot }: { bot: Bot }) {
  const routines = useStoreSelector(s => s.routines);
  const dispatch = useStoreDispatch();
  const items = routines.filter(row => row.botId === bot.id);
  if (!items.length) return null;
  return <section>
    <h3 className={heading}>{t("dots.scheduled")}</h3>
    {items.map(row => <div key={row.id} className="flex min-h-12 items-center gap-2 border-b border-hairline py-1">
      <CalendarDays size={17} className="shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1"><strong className="font-medium">{row.name}</strong>
        <p className="text-[13px] text-ink-secondary">{row.enabled ? scheduleLabel(row.schedule) : t("botPanel.access.paused")}</p>
      </div>
      {row.canEdit && <button type="button" className="min-h-11 text-sm font-medium hover:underline"
        onClick={() => dispatch({ type: "openRoutine", botId: bot.id, routineId: row.id })}>{t("botPanel.routines.edit")}</button>}
    </div>)}
  </section>;
}

function MainTask({ bot }: { bot: Bot }) {
  const { items, pending, failed, send, load, unavailable } = useUnfinishedWork(bot.id);
  const [picked, pick] = useState<string>();
  const [saving, save] = useState(false);
  const [error, setError] = useState(false);
  const task = bot.tasks?.find(row => row.threadId === bot.threadId);
  const direct = task && !task.routineRunId && !task.routineResults && !task.parallelOf;
  const running = direct && (task.busy ?? bot.busy);
  const pauseKey = "dots.paused." + bot.id + "." + bot.threadId;
  const [paused, setPaused] = useState(() => sessionStorage.getItem(pauseKey) === "1");
  const runs = (items ?? []).filter(run => !bot.tasks?.some(row => row.threadId === run.threadId && (row.routineRunId || row.routineResults || row.parallelOf)));
  const current = runs.find(run => run.threadId === bot.threadId);
  const selected = runs.find(run => run.id === picked) ?? current ?? runs[0];
  const active = running || (direct && paused);
  const review = active ? current : selected;
  const title = active ? threadTitleForDisplay(task.title) || review?.title || t("task.newShort") : review?.title;
  const control = async (resume: boolean) => {
    save(true);
    setError(false);
    try {
      const path = "/api/bots/" + encodeURIComponent(bot.id);
      await api(path + (resume ? "/messages" : "/interrupt"), { method: "POST", body: JSON.stringify({
        threadId: bot.threadId, ...(resume ? { text: t("dots.continue"), typed: false, busyMode: "after" } : { mainOnly: true }),
      }) });
      if (resume) sessionStorage.removeItem(pauseKey);
      else sessionStorage.setItem(pauseKey, "1");
      setPaused(!resume);
      void load();
    } catch { setError(true); }
    finally { save(false); }
  };
  const retry = (run: UnfinishedRun) => void send(run, "resume");
  return <section data-bot-settings-section="unfinished-work">
    <h3 className={heading}>{t("dots.main")}</h3>
    {title ? <div className="rounded-[18px] bg-inset p-3 sm:p-4">
      <p className="font-semibold leading-snug">{title}</p>
      {review && <Timeline steps={review.steps} />}
      {review?.note && <p className="mt-2 text-sm">{review.note}</p>}
      {!review && running && task.turnStartedAt && <Timeline steps={[{ step: 1, status: "done", at: task.turnStartedAt, label: t("chat.activity.working") }]} />}
      <div className="mt-2 flex flex-wrap gap-1">
        {review && !review.paused && <button type="button" data-work-action="retry" disabled={pending || saving}
          className={action + " bg-raised shadow-sm"} onClick={() => retry(review)}><RotateCw size={16} />{t("botProfile.retry")}</button>}
        {running ? <button type="button" data-work-action="pause" className={action} disabled={saving || pending}
          onClick={() => void control(false)}><Pause size={16} />{t("botPanel.routines.pause")}</button>
          : (paused || review?.paused) && <button type="button" data-work-action="resume" className={action} disabled={saving || pending}
            onClick={() => review ? retry(review) : void control(true)}><Play size={16} />{t("botPanel.routines.resume")}</button>}
      </div>
    </div> : unavailable ? <button type="button" className={action} onClick={() => void load()}>{t("botProfile.retry")}</button>
      : items && <p className="text-sm text-ink-secondary">{t("botWork.empty")}</p>}
    {!active && runs.filter(run => run !== review).map(run => <button type="button" key={run.id}
      className="block min-h-11 w-full border-b border-hairline text-left" onClick={() => pick(run.id)}>{run.title}</button>)}
    {(failed || error) && <p role="alert" className="text-sm text-danger">{t("botTasks.startFailed")}</p>}
  </section>;
}

export function DotsWorkCard({ bot }: { bot: Bot }) {
  return <BotPanelSections workReview className="gap-2 px-0 pb-0 sm:gap-5 max-lg:px-0" offered={{
    unfinishedWork: <MainTask key={bot.threadId} bot={bot} />,
    routines: <Schedule bot={bot} />,
    taskList: <BotTaskSection botId={bot.id} dots />,
  }} />;
}
