import { accountBalance } from "../../shared/account-balance";
import { createContext } from "react";
import { humanPlanName, keepLastFigures, type KnownRow, type PlanUsageReport } from "@/lib/plan-usage";

// Keep the latest report within one viewer's StoreProvider. A late reply for
// the previous viewer can only reach that viewer's old store.
export function createPlanReports() {
  const listeners = new Set<() => void>();
  let plans = new Map<string, string>();
  let balances = new Map<string, number>();
  let latest = 0;
  // #8292: the newest report, an account whose read failed keeping its last
  // good figures (keepLastFigures, as Settings > Usage): the usage pill and
  // the account menu start from it and never drop an account on a failed read
  let newest: PlanUsageReport | null = null;
  const known = new Map<string, KnownRow>();
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    snapshot: () => plans,
    balances: () => balances,
    /** The newest report read for this viewer, last good figures kept; null before the first. */
    latest: () => newest,
    publish(report: PlanUsageReport) {
      const fetched = Date.parse(report?.fetchedAt ?? "");
      if (fetched < latest) return;
      if (Number.isFinite(fetched)) latest = fetched;
      if (report && Array.isArray(report.providers)) newest = keepLastFigures(report, known);
      // Usage folds identical outcomes for display. Keep every account here,
      // even when two independent subscriptions have identical limits.
      const next = new Map<string, string>();
      balances = new Map();
      for (const row of report?.providers ?? []) {
        if (row.access === "api-key" || row.state === "signed-out") continue;
        const remaining = accountBalance(row);
        if (remaining !== null) {
          if (row.instanceId) balances.set(row.instanceId, remaining);
          for (const id of row.instanceIds ?? []) balances.set(id, remaining);
        }
        const plan = humanPlanName(row.plan);
        if (!plan) continue;
        if (row.instanceId) next.set(row.instanceId, plan);
        for (const id of row.instanceIds ?? []) next.set(id, plan);
      }
      plans = next;
      for (const listener of listeners) listener();
    },
  };
}

export const PlanReports = createContext<ReturnType<typeof createPlanReports> | null>(null);

export function accountStatus(ids: readonly string[], confirmed: string | undefined, balances: ReadonlyMap<string, number>, secondary = false) {
  const id = ids.find(candidate => balances.has(candidate));
  return {
    active: !secondary && !!confirmed && ids.includes(confirmed),
    remaining: secondary || !id ? null : balances.get(id) ?? null,
  };
}
