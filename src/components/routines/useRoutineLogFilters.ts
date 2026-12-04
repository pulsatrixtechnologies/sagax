// What the Run logs narrow by (moved out of RoutineLogs.tsx so the Routines
// page's log and My profile's Run logs share it, #6181): the search, the
// period, the bot (the page's own, or the log's when the page gives none), how
// many runs show, the routines and bots to choose from, and the runs left.
import { useState } from "react";

import { t } from "@/lib/i18n";
import { routineRunMatchesStatus, type RoutineRun, type RoutineRunStatusFilter } from "@/lib/routines";
import { routineRunTime } from "@/lib/routine-display";
import { RUNS_PERIOD_MS } from "@/lib/routine-figures";
import type { Bot } from "@/state/store";

/** 2026-10-29: the period a person narrows the logs to. */
export type RoutineLogPeriod = "all" | "day" | "week" | "month";

/** The statuses the logs narrow to, after "All statuses" and "Problems", in the order the select lists them. */
export const ROUTINE_LOG_STATUSES = ["queued", "running", "waiting", "completed", "failed", "blocked", "missed", "nothing_to_report", "cancelled"] as const;

/** How many runs show before "Show more runs". */
export const ROUTINE_LOG_PAGE = 50;

export function useRoutineLogFilters({ runs, bots, ownerOf, routineId, status, botId: botIdGiven, onBotChange, botChoices: botChoicesGiven, initialPeriod = "all", now = Date.now() }: {
  runs: RoutineRun[];
  bots: Bot[];
  ownerOf?: (run: RoutineRun) => { bot?: { id: string; name: string } } | undefined;
  routineId?: string;
  status: RoutineRunStatusFilter;
  botId?: string;
  onBotChange?: (botId: string) => void;
  botChoices?: ReadonlyArray<{ id: string; name: string }>;
  initialPeriod?: RoutineLogPeriod;
  now?: number;
}) {
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(ROUTINE_LOG_PAGE);
  const [botLocal, setBotLocal] = useState("");
  const botId = botIdGiven ?? botLocal;
  const setBot = onBotChange ?? setBotLocal;
  const [period, setPeriod] = useState<RoutineLogPeriod>(initialPeriod);
  // The routines and bots the logs can narrow to: the ones that ran, a
  // deleted routine included (its runs stay, #1567).
  const routineChoices = [...new Map(runs.map((run) => [run.routineId, run.routineName])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const botChoices = botChoicesGiven ?? [...new Set(runs.map((run) => run.botId))].map((id) => ({ id, name: bots.find((bot) => bot.id === id)?.name ?? ownerOf?.(runs.find((run) => run.botId === id)!)?.bot?.name ?? t("routines.unavailableBot") })).sort((a, b) => a.name.localeCompare(b.name));
  const since = period === "all" ? -Infinity : now - RUNS_PERIOD_MS[period];
  const filtered = runs.filter((run) => (!routineId || run.routineId === routineId) && (!botId || run.botId === botId) && routineRunTime(run) >= since && routineRunMatchesStatus(run, status)
    && `${run.routineName} ${bots.find((bot) => bot.id === run.botId)?.name ?? ""} ${run.output ?? ""} ${run.error ?? ""} ${run.attention ?? ""}`.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => routineRunTime(b) - routineRunTime(a));
  return { query, setQuery, limit, setLimit, botId, setBot, period, setPeriod, routineChoices, botChoices, filtered };
}

export type RoutineLogFilters = ReturnType<typeof useRoutineLogFilters>;
