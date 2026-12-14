import { accountBalance } from "../../shared/account-balance";
import { createContext } from "react";
import { humanPlanName, type PlanUsageReport } from "@/lib/plan-usage";

// Keep the latest report within one viewer's StoreProvider. A late reply for
// the previous viewer can only reach that viewer's old store.
export function createPlanReports() {
  const listeners = new Set<() => void>();
  let plans = new Map<string, string>();
  let balances = new Map<string, number>();
  let latest = 0;
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    snapshot: () => plans,
    balances: () => balances,
    publish(report: PlanUsageReport) {
      const fetched = Date.parse(report?.fetchedAt ?? "");
      if (fetched < latest) return;
      if (Number.isFinite(fetched)) latest = fetched;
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
