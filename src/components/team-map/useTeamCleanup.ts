import { useCallback, useEffect, useRef, useState } from "react";
import type { TeamOccupancies } from "../../../shared/team-occupancy";
import { api } from "@/state/store";
import { t } from "@/lib/i18n";
import { cleanupPath, deleteEmptyTeams, type TeamWriteContext } from "@/lib/team-writes";

export function useTeamCleanup(enabled: boolean, sections: readonly string[] | undefined) {
  const [occupancy, setOccupancy] = useState<TeamOccupancies | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    if (!enabled || busy) return;
    const request = ++generation.current;
    try {
      const answer = await api<{ occupancy: TeamOccupancies }>(cleanupPath);
      if (request === generation.current) setOccupancy(answer.occupancy ?? null);
    } catch {
      if (request === generation.current) setOccupancy(null);
    }
  }, [enabled, busy]);

  useEffect(() => {
    void refresh();
    return () => { generation.current++; };
  }, [refresh, sections]);

  async function remove(context: TeamWriteContext, names: string[], total: number) {
    generation.current++;
    setBusy(true);
    setResult(null);
    try {
      const answer = await deleteEmptyTeams(context, names);
      if (answer.occupancy) setOccupancy(answer.occupancy);
      const count = answer.removed.length;
      const message = t(count === 1 ? "team.removedOne" : "team.removedCount", { count });
      setResult(count < total ? message + " " + t("team.keptContent") : message);
    } finally {
      setBusy(false);
    }
  }

  return { occupancy: busy ? null : occupancy, result, dismiss: () => setResult(null), refresh, remove };
}
