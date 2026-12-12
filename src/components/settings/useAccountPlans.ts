// The account's plan beside its connection (#6870): the plan the person's
// own accounts already answer, read from the report the app already reads
// elsewhere (GET /api/plan-usage, the one Settings > Usage, the sidebar and
// the chat bar read, through usePlanRows): Claude answers its subscription
// type, Codex its plan type, Grok its subscription tier. The report is read
// once for the whole app and shared: opening Providers again reuses what the
// app already loaded, and the app's other readers (usePlanRows) refresh it
// for everyone, so a plan change reaches this page without another read of
// its own. A provider that reports no plan keeps the plain words.
import { useEffect, useSyncExternalStore } from "react";

import { api } from "@/state/store";
import { accountLimitRows, type PlanUsageReport } from "@/lib/plan-usage";

/** The app's shared plan report (#6870), by module: one read no matter how
 * many pages ask, reused by every later mount, refreshed by any reader that
 * already reads it (usePlanRows' interval, a Usage page opening with a fresh
 * read). */
type ReportCache = { report: PlanUsageReport | null; pending: Promise<PlanUsageReport | null> | null; failed: boolean };
let cache: ReportCache = { report: null, pending: null, failed: false };
const watchers = new Set<() => void>();
const notify = () => { for (const wake of watchers) wake(); };

const load = (): Promise<PlanUsageReport | null> =>
  cache.pending ?? (cache.pending = api<PlanUsageReport>("/api/plan-usage").then(
    (report) => { cache = { report: report ?? null, pending: null, failed: false }; notify(); return report ?? null; },
    (cause) => { cache = { ...cache, pending: null, failed: true }; notify(); throw cause; },
  ));

/** The report the app already loaded, or the one read now while nobody has
 * answered yet. Pure reads (never a fetch of their own). */
export function sharedPlanReport(): PlanUsageReport | null {
  return cache.report;
}

/** Reads the shared report only when nothing has been read yet (or the
 * read failed and no reader is on it); reuses the answer otherwise. */
function useSharedPlanReport(): PlanUsageReport | null {
  useSyncExternalStore(
    (onChange) => { watchers.add(onChange); return () => { watchers.delete(onChange); }; },
    () => cache.report,
    () => cache.report,
  );
  useEffect(() => {
    if (cache.report !== null || cache.failed) return;
    void load().catch(() => { /* the plain words stay */ });
  }, []);
  return cache.report;
}

/** The plan each connected account reports, by engine instance (#6870):
 * every instance a plan row stands for, so an account folded on a shared
 * login (two engines, a second sign-in) reads the same plan. Empty until the
 * report answers, and when it cannot be read (an older server, a failed
 * read): the connection words then stay as they are. */
export function useAccountPlans(): Map<string, string> {
  return plansByInstance(useSharedPlanReport());
}

/** Each signed-in account's plan as people already read it (Settings >
 * Usage: the subscription rows, one per account), by every engine instance
 * its row stands for. Pure, so the list's words are tested without a server. */
export function plansByInstance(report: PlanUsageReport | null): Map<string, string> {
  const plans = new Map<string, string>();
  for (const row of accountLimitRows(report)) {
    if (!row.plan) continue;
    for (const instanceId of row.instanceIds) plans.set(instanceId, row.plan);
  }
  return plans;
}

/** For tests: forget the shared report, so the next mount reads it again
 * (the module outlives a test's unmount, as it outlives a page in the app). */
export function forgetSharedPlanReport(): void {
  cache = { report: null, pending: null, failed: false };
}