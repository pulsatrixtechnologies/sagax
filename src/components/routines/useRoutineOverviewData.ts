// What the Routines list reads (moved out of RoutinesOverview.tsx so the
// Overview tab and My profile's List share it, #6181): the page's clock, the
// rows of the table (each routine's last 7 runs included, the older ones asked
// for once a day) and whether the figures of a longer period are still on
// their way.
import { useEffect, useMemo, useState } from "react";

import { t } from "@/lib/i18n";
import type { Routine, RoutineRun } from "@/lib/routines";
import { RUNS_PERIOD_MS, type RunsPeriod } from "@/lib/routine-figures";
import { routineTableRows, type RoutineTableRow } from "@/lib/routine-table";
import { TREND_SLOTS } from "@/lib/routine-trend";
import { useRoutineRunsCover, useRoutineRunsFrom, useRoutineTrendRuns } from "@/state/older-routine-runs";
import type { Bot } from "@/state/store";

// Each routine's last 7 runs: the app holds two weeks, a weekly routine needs about seven weeks.
const TREND_LOOKBACK_MS = 56 * 86_400_000;
const DAY_MS = 86_400_000;
/** A range start rounded down to the day, so the read it names does not change on every render or every minute. */
const dayStart = (at: number) => Math.floor(at / DAY_MS) * DAY_MS;

/** The page's clock: the time it was given (a test, a fixed view), else the real one, moved on every minute, so
 * nothing that reads it changes on every render. */
function useClock(given: number | undefined): number {
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    if (given !== undefined) return;
    const timer = setInterval(() => setTick(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, [given]);
  return given ?? tick;
}

export function useRoutineOverviewData({ routines, runs, bots, trendRuns, now: nowGiven, query, period }: {
  routines: readonly Routine[];
  runs: readonly RoutineRun[];
  bots: readonly Bot[];
  /** Older runs only the trend asked for (each routine's newest few): they draw the bars, never the figures. */
  trendRuns?: readonly RoutineRun[];
  now?: number;
  query: string;
  period: RunsPeriod;
}): { now: number; rows: RoutineTableRow[]; loadingFigures: boolean } {
  const now = useClock(nowGiven);
  // Each routine's last 7 runs: the app holds two weeks, a weekly routine needs about seven weeks. Only the newest 7 of
  // each routine are asked for (not every run of eight weeks), once for the day.
  useRoutineTrendRuns(dayStart(now - TREND_LOOKBACK_MS), TREND_SLOTS);
  // "Last 30 days" needs every run of those days, so only while it is chosen are they loaded; until they are
  // here its figures say loading rather than show the 14 days the app already holds.
  const monthStart = dayStart(now - RUNS_PERIOD_MS.month);
  useRoutineRunsFrom(period === "month" ? monthStart : Infinity);
  const covered = useRoutineRunsCover(period === "month" ? monthStart : Infinity);
  const loadingFigures = period === "month" && !covered;
  // The bars read the runs the app holds and the older ones the trend asked for; the figures read only the former.
  const barRuns = useMemo(() => {
    if (!trendRuns?.length) return runs;
    const held = new Set(runs.map((run) => run.id));
    return [...runs, ...trendRuns.filter((run) => !held.has(run.id))];
  }, [runs, trendRuns]);
  const rows = useMemo(() => routineTableRows(routines, barRuns, {
    botName: (routine) => bots.find((bot) => bot.id === routine.botId)?.name ?? routine.bot?.name ?? t("routines.unavailableBot"),
    query,
  }), [routines, barRuns, bots, query]);
  return { now, rows, loadingFigures };
}
