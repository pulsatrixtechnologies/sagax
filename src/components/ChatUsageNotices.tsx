import { useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { connectedPlanRows, keepLastFigures, PLAN_USAGE_REFRESH_MS, type KnownRow, type PlanRow, type PlanUsageReport } from "@/lib/plan-usage";
import { rowsForEngine, weeklyLimitNotice } from "@/lib/usage-notices";
import type { ReadState } from "@/lib/usage-pill";
import { PlanReports } from "@/state/plan-reports";
import { usePlanUsageReader } from "./usePlanUsageReader";

/** D-20261125-014: while a usage detail is open its figures are read again every minute. */
export const OPEN_REFRESH_MS = 60_000;

const NO_ROWS: PlanRow[] = [];
const noReport = () => null;
const noSubscribe = () => () => {};

/** Every connected plan row of the person, from the same report as Settings >
 * Usage: read once, then every ten minutes; read again when a detail opens
 * and every minute while it stays open (`detailOpen`, D-20261125-014). Empty
 * when the report cannot be read. `initial`: rows its owner already has, shown
 * until the first read answers. `keep`: which rows of the report (the usage
 * table keeps the ones whose read failed too: listedPlanRows).
 * #8292: the rows come from the viewer's newest report (PlanReports), whoever
 * read it: a message box mounted again (another conversation) starts from
 * it, and an account whose read failed keeps its last good figures, so the
 * usage pill no longer disappears until the next good read. */
export function usePlanRows(detailOpen = false, initial: PlanRow[] = NO_ROWS, keep: (report: PlanUsageReport | null) => PlanRow[] = connectedPlanRows): PlanRow[] {
  return usePlanRead(detailOpen, initial, keep).rows;
}

/** The same rows, with what a place that lists the accounts must also know:
 * `reading`, why there is no report to show (null: there is one), and
 * `again`, which asks the providers anew ("Try again"). */
export function usePlanRead(detailOpen: boolean, initial: PlanRow[] = NO_ROWS, keep: (report: PlanUsageReport | null) => PlanRow[] = connectedPlanRows): { rows: PlanRow[]; reading: ReadState | null; again: () => Promise<void> } {
  const readPlans = usePlanUsageReader();
  const reports = useContext(PlanReports);
  const shared = useSyncExternalStore(reports?.subscribe ?? noSubscribe, reports?.latest ?? noReport, noReport);
  // with no viewer store (a surface drawn alone), this reader's own reports, by the same rule
  const known = useRef(new Map<string, KnownRow>());
  const [own, setOwn] = useState<PlanUsageReport | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback((refresh = false) => readPlans(refresh).then((report) => {
    setFailed(false);
    if (!reports) setOwn(report ? keepLastFigures(report, known.current) : null);
  }, () => setFailed(true)), [readPlans, reports]);
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), detailOpen ? OPEN_REFRESH_MS : PLAN_USAGE_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [detailOpen, load]);
  const again = useCallback(() => load(true), [load]);
  const report = shared ?? own;
  const rows = useMemo(() => (report ? keep(report) : initial), [report, keep, initial]);
  return { rows, reading: report ? null : failed ? "failed" : "pending", again };
}

/** The plan rows the bot's engine reads its limits from. Scoped to the given
 * engine instance (or its driver for servers that send no instanceId). */
export function useEnginePlanRows(engine?: string, driver?: string, detailOpen = false): PlanRow[] {
  // #2902: only the engine this bot runs on (Auto resolved); another
  // provider's window lives on the Usage page, never in the chat bar. A row
  // folded on a shared login answers for every instance reading it.
  return rowsForEngine(usePlanRows(detailOpen), engine, driver);
}

/** A subscription's weekly window at 80 % or more. Null when the report
 * cannot be read. Shown by the chat bar's usage meter and the model picker's
 * limit indicator, never as a banner above the chat. */
export function useWeeklyLimit(engine?: string, driver?: string) {
  return weeklyLimitNotice(useEnginePlanRows(engine, driver));
}
