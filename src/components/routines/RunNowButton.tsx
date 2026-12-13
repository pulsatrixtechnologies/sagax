// "Run now" on a routine (2026-10-08): one run at once through the
// scheduler's own path (POST /api/routines/:id/run), with the routine's
// Run as person; the schedule and the Active switch stay as they are, and a
// paused routine stays paused. Shown to the bot's owner, the person the
// routine runs as and an admin (the server checks it again). While a run of
// the routine is in flight the same box stays in its place and says Running,
// as the reference app's run button does (#4436): the bar keeps the same
// buttons in the same places in both states.
import { useRef, useState } from "react";
import { Loader2, Play } from "lucide-react";

import { t } from "@/lib/i18n";
import type { Routine, RoutineRun } from "@/lib/routines";
import { type Bot, type ConfigStatus } from "@/state/store";
import { useStoreFields, useStoreDispatch } from "@/state/store-selector";

const IN_FLIGHT = new Set(["queued", "running", "waiting"]);

/** Whether this viewer may run the routine now: on a solo server (no
 * person), the operator, an owner or admin, the bot's owner, or the person
 * the routine runs as. */
export function canRunRoutineNow(config: Pick<ConfigStatus, "viewer"> | null | undefined, routine: Pick<Routine, "runAs" | "canRun">, bot: Pick<Bot, "ownerUserId"> | undefined): boolean {
  // 2026-10-09: the server's word when the listing sent it (a routine seen
  // through a wider scope is read-only unless the write gates allow it).
  if (typeof routine.canRun === "boolean") return routine.canRun;
  const viewer = config?.viewer;
  if (!viewer?.principalId || viewer.operator || viewer.role === "owner" || viewer.role === "admin") return true;
  // 2026-10-09: a profile with routines.runNowAny runs any routine they see.
  if (Array.isArray(viewer.permissions) && viewer.permissions.includes("routines.runNowAny")) return true;
  const me = viewer.principalId.toLowerCase();
  return me === bot?.ownerUserId?.toLowerCase() || me === routine.runAs?.principalId.toLowerCase();
}

/** Whether a run of this routine is queued, running or waiting. */
export function routineRunInFlight(runs: readonly Pick<RoutineRun, "routineId" | "status">[], routineId: string): boolean {
  return runs.some((run) => run.routineId === routineId && IN_FLIGHT.has(run.status));
}

export function RunNowButton({ routine, bot, className, labelClassName, panelLabel, retryLabel, onStarted, onError }: {
  routine: Routine;
  bot: Bot | undefined;
  className: string;
  /** Classes of the label span (an action bar hides it when compact). */
  labelClassName?: string;
  panelLabel?: boolean;
  retryLabel?: boolean;
  onStarted?: (run: RoutineRun) => void;
  onError?: (error: unknown) => void;
}) {
  const state = useStoreFields("config", "routineRuns");
  const dispatch = useStoreDispatch();
  const pending = useRef(false);
  const [starting, setStarting] = useState(false);
  if (!canRunRoutineNow(state.config, routine, bot)) return null;
  // #3294: while a run of this routine is queued, running or waiting, Run
  // now cannot apply (the server answers 409 run_in_flight), never shown
  // greyed. #4436: the box keeps its place (the other actions never move) and
  // says Running with a spinner, a state and not an action, so a click does
  // nothing. The click's own start keeps its spinner and its words.
  const running = routineRunInFlight(state.routineRuns, routine.id) && !starting;
  const disabled = starting;
  const run = () => {
    if (running || disabled || pending.current) return;
    pending.current = true;
    setStarting(true);
    dispatch({
      type: "runRoutine",
      routineId: routine.id,
      onStarted: (started) => {
        dispatch({ type: "routineRunPatched", run: started });
        onStarted?.(started);
      },
      ...(onError ? { onError } : {}),
      onSettled: () => { pending.current = false; setStarting(false); },
    });
  };
  const label = retryLabel ? t("routineRun.runAgain") : running ? t(panelLabel ? "runHistory.running" : "routines.status.running") : t(panelLabel ? "runHistory.start" : "routines.runNow");
  return (
    <button type="button" data-run-now={retryLabel ? undefined : ""} data-run-in-flight={running ? "" : undefined} onClick={run} disabled={disabled} aria-disabled={running || undefined} aria-label={label} title={retryLabel && running ? t("routines.status.running") : label} className={className}>
      {!retryLabel && (starting || running ? <Loader2 size={15} className="animate-spin motion-reduce:animate-none" /> : <Play size={15} fill="currentColor" />)}
      <span className={labelClassName}>{starting ? t("routines.runNow.starting") : label}</span>
    </button>
  );
}
