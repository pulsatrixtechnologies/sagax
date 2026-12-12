// The account's current plan beside its connection (#6870): the plan the
// person's own accounts already answer, read from the report the app already
// reads elsewhere (GET /api/plan-usage, the one Settings > Usage, the sidebar
// and the chat bar read, through usePlanRows): Claude answers its
// subscription type, Codex its plan type, Grok its subscription tier. No new
// network call: the same report answers this page once. A provider that
// reports no plan keeps the plain connection words.
import { useEffect, useState } from "react";

import { api } from "@/state/store";
import { accountLimitRows, type PlanRow, type PlanUsageReport } from "@/lib/plan-usage";

/** The plan each connected account reports, by engine instance (#6870):
 * every instance a plan row stands for, so an account folded on a shared
 * login (two engines, a second sign-in) reads the same plan. Empty until the
 * report answers, and when it cannot be read (an older server, a failed
 * read): the connection words then stay as they are. */
export function useAccountPlans(): Map<string, string> {
  const [report, setReport] = useState<PlanUsageReport | null>(null);
  useEffect(() => {
    let live = true;
    api<PlanUsageReport>("/api/plan-usage").then((next) => { if (live) setReport(next ?? null); }, () => { /* the plain words stay */ });
    return () => { live = false; };
  }, []);
  return plansByInstance(report);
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

export type { PlanRow };