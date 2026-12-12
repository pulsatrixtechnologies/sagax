import { useCallback, useContext, useLayoutEffect, useRef } from "react";
import type { PlanUsageReport } from "@/lib/plan-usage";
import { PlanReports } from "@/state/plan-reports";
import { api } from "@/state/store";

// Keep each reader's existing schedule. Capture the destination at request
// time so a late response cannot publish into another person's store.
export function usePlanUsageReader() {
  const reports = useContext(PlanReports);
  const target = useRef(reports);
  useLayoutEffect(() => { target.current = reports; }, [reports]);
  return useCallback(async (refresh = false) => {
    const destination = target.current;
    const report = await api<PlanUsageReport>(refresh ? "/api/plan-usage?refresh=1" : "/api/plan-usage");
    destination?.publish(report);
    return report;
  }, []);
}
