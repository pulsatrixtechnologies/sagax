import { CalendarClock } from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { isRoutineProblemRun } from "@/lib/routines";
import { useShowRoutinesBadge } from "@/lib/routines-badge-preferences";
import { activeRoutineCount } from "@/lib/active-routines";
import { viewerActorId } from "@/lib/viewer";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";

/** The active routines count (calendar icon and number) that opens
 * Automations, while "Show active routines" is on and one runs. Beside the
 * name in the wide row, and to the right of Connect apps in the reference design's foot
 * (2026-10-16: it had vanished with the avatar-only foot). A failed run
 * not seen yet turns its label into a warning. */
export function SidebarRoutinesBadge({ noticesInStack = false }: { noticesInStack?: boolean }) {
  const dispatch = useStoreDispatch();
  const activeRoutines = useStoreSelector((current) => activeRoutineCount(current.routines, current.bots, viewerActorId(current.config)));
  const badgeEnabled = useShowRoutinesBadge();
  const routineAttention = useStoreSelector((current) => !noticesInStack && current.routineRuns.some((run) => isRoutineProblemRun(run) && !run.seenAt));
  if (!badgeEnabled || activeRoutines <= 0) return null;
  const routinesLabel = t(
    routineAttention
      ? (activeRoutines === 1 ? "sidebar.profile.activeRoutinesOneAttention" : "sidebar.profile.activeRoutinesAttention")
      : (activeRoutines === 1 ? "sidebar.profile.activeRoutinesOne" : "sidebar.profile.activeRoutines"),
    { count: activeRoutines },
  );
  return (
    // the right edge of the row, vertically centred against the avatar
    <div className="flex shrink-0 items-center" data-routines-line="">
      <button
        type="button"
        data-active-routines={activeRoutines}
        data-attention={routineAttention ? "" : undefined}
        title={routinesLabel}
        aria-label={routinesLabel}
        onClick={(event) => {
          event.stopPropagation();
          dispatch({ type: "showRoutines" });
        }}
        className={cn(
          "inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-[14px] font-medium leading-[20px] tabular-nums text-accent-text hover:bg-sidebar-hover",
        )}
      >
        <CalendarClock size={18} strokeWidth={2.2} aria-hidden="true" />
        <span>{activeRoutines}</span>
      </button>
    </div>
  );
}
