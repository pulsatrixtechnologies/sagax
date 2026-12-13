import { useEffect, useRef, useState, type ReactNode } from "react";
import { CalendarClock, Pause, Pencil, Play } from "lucide-react";
import { cn } from "@/lib/cn";
import { activeLocale, dateFieldLocale, t } from "@/lib/i18n";
import { readableError } from "@/lib/plain-error";
import { routineScheduleState, routineState } from "@/lib/routine-display";
import type { Routine } from "@/lib/routines";
import { flipRoutine } from "@/lib/routine-toggle";
import { api } from "@/state/store";
import { useStoreFields, useStoreDispatch } from "@/state/store-selector";
import { plainTimeZone } from "../../../shared/plain-time-zone";
import { actionButtonClass } from "../ActionBar";
import { RunNowButton } from "../routines/RunNowButton";
import { WidgetCardFrame } from "./WidgetCardFrame";

interface ScheduleDetail {
  routine: Routine;
  summary: string;
  dates: number[];
  timeZone: string;
}

export function RoutineScheduleWidget({ routineId, fallbackText, receipt }: {
  routineId: string;
  fallbackText: string;
  receipt?: ReactNode;
}) {
  const state = useStoreFields("routines", "bots");
  const dispatch = useStoreDispatch();
  const listed = state.routines.find(item => item.id === routineId);
  const [detail, setDetail] = useState<ScheduleDetail>();
  const [revision, refresh] = useState(0);
  const [error, setError] = useState<string>();
  const [toggling, setToggling] = useState(false);
  const pending = useRef(new Set<string>());
  const lang = activeLocale();

  useEffect(() => {
    const controller = new AbortController();
    void api<ScheduleDetail>(`/api/routines/${encodeURIComponent(routineId)}?schedule=1&lang=${encodeURIComponent(lang)}`, { signal: controller.signal })
      .then(next => { if (!controller.signal.aborted) setDetail(next); })
      .catch(() => { if (!controller.signal.aborted) setDetail(undefined); })
      .finally(() => { if (!controller.signal.aborted) setToggling(false); });
    return () => controller.abort();
  }, [routineId, lang, listed?.updatedAt, listed?.nextRunAt, revision]);

  const routine = detail?.routine.id === routineId ? detail.routine : undefined;
  if (!routine || !detail) return <WidgetCardFrame label={t("routines.title")} fallbackText={fallbackText} frameId="routine-schedule">
    <p dir="auto" className="whitespace-pre-wrap break-words text-[14px] text-ink">{fallbackText}</p>
    {receipt}
  </WidgetCardFrame>;

  const locale = dateFieldLocale(lang);
  const date = new Intl.DateTimeFormat(locale, { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: detail.timeZone });
  const time = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", timeZone: detail.timeZone });
  const zone = plainTimeZone(detail.timeZone, locale);
  const editable = routine.canEdit !== false && !routine.redacted;
  const quiet = cn(actionButtonClass("default", "persistent"), "flex-auto");
  const toggle = async () => {
    if (pending.current.has(routine.id)) return;
    setToggling(true);
    setError(undefined);
    await flipRoutine(routine, pending.current, api, action => {
      if (action.type === "error") setError(action.message);
      else dispatch(action);
    });
    refresh(value => value + 1);
  };
  return (
    <WidgetCardFrame label={routine.name} fallbackText={fallbackText} frameId="routine-schedule" problem={error}>
      <div className="flex items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent/12 text-accent-text"><CalendarClock size={17} aria-hidden="true" /></span>
        <h3 dir="auto" className="min-w-0 flex-1 break-words text-[15px] font-semibold leading-6 text-ink">{routine.name}</h3>
        <span className={`shrink-0 rounded-full px-2 py-1 text-xs ${routine.enabled && !routine.suspended ? "bg-success/15 text-success" : "bg-inset text-ink-secondary"}`}>
          {routine.suspended ? routineState(routine).label : routineScheduleState(routine)}
        </span>
      </div>
      <p dir="auto" className="mb-4 mt-2 break-words text-sm leading-5 text-ink-secondary">{detail.summary}</p>
      <div className="text-[13px] font-medium text-ink">{t("routines.next")}</div>
      {detail.dates.length ? <ul className="mt-1 divide-y divide-hairline/40">
        {detail.dates.map(at => {
          const clock = time.format(at);
          const label = locale === "fr-CA" ? clock.replace(/ h 00$/, " h") : clock;
          return <li key={at} className="py-2">
            <time dateTime={new Date(at).toISOString()} className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm tabular-nums text-ink">
              <span>{date.format(at)}</span><span className="text-ink-secondary">{label}, {zone}</span>
            </time>
          </li>;
        })}
      </ul> : <p className="mt-1 text-sm text-ink-secondary">{t("routines.noNextRun")}</p>}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {editable && <button type="button" className={quiet} onClick={() => void toggle()} disabled={toggling}>
          {routine.enabled ? <Pause size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}
          {t(routine.enabled ? "routines.pause" : "routines.resume")}
        </button>}
        {editable && <button type="button" className={quiet} onClick={() => {
          dispatch({ type: "routinePatched", routine });
          dispatch({ type: "showRoutines", botId: routine.botId, editRoutineId: routine.id });
        }}><Pencil size={15} aria-hidden="true" />{t("routines.edit")}</button>}
        <RunNowButton routine={routine} bot={state.bots.find(bot => bot.id === routine.botId)} className={cn(actionButtonClass("primary", "persistent"), "flex-auto")}
          onStarted={() => setError(undefined)} onError={failure => setError(readableError(failure))} />
      </div>
      {receipt}
    </WidgetCardFrame>
  );
}
