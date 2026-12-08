// A routine from My teams or Everyone whose bot is not in the viewer's list.
// The bot panel cannot mount (there is no bot record, and none is invented).
// The same routine page still opens, with the scope's own record and runs,
// so a read-only or redacted routine stays that way.
import { useEffect, useRef, useState } from "react";
import { BOT_PANEL_BOUNDS, useDockedPanelWidth } from "@/components/DockedPanelResize";
import { useModalDialog } from "@/hooks/use-modal-dialog";
import { RoutinePanelPage } from "@/components/lazy-routine-editor";
import type { Routine, RoutineRun } from "@/lib/routines";
import { openRoutineRun, type AppState } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";

export function foreignRoutinePanelOpen(state: Pick<AppState, "settingsOpen" | "panelOwner" | "selectedId" | "groups" | "bots">): boolean {
  if (!state.settingsOpen || state.panelOwner) return false;
  const id = state.selectedId;
  if (!id) return false;
  if (state.groups.some((group) => group.id === id && !group.dm && !group.peopleDm)) return false;
  return !state.bots.some((bot) => bot.id === id && !bot.hidden);
}

export function ForeignRoutinePanel() {
  const open = useStoreSelector(foreignRoutinePanelOpen);
  return open ? <ScopedRoutinePanel /> : null;
}

function ScopedRoutinePanel() {
  const dispatch = useStoreDispatch();
  const target = useStoreSelector((current) => current.botActivityTarget);
  const docked = useDockedPanelWidth(BOT_PANEL_BOUNDS);
  const [held, setHeld] = useState<{ routine: Routine; runs: RoutineRun[] } | null>(null);
  useEffect(() => {
    if (!target?.routine) return;
    setHeld({ routine: target.routine, runs: target.runs ?? [] });
    dispatch({ type: "botActivityOpened" });
  }, [target, dispatch]);
  if (!held) return null;
  const openRun = (run: RoutineRun) => openRoutineRun(dispatch, { runId: run.id, routineId: run.routineId, botId: run.botId ?? held.routine.botId });
  return <PanelFrame routine={held.routine} runs={held.runs} width={docked.width} dispatch={dispatch} onOpenRun={openRun} />;
}

function PanelFrame({ routine, runs, width, dispatch, onOpenRun }: {
  routine: Routine;
  runs: RoutineRun[];
  width: number;
  dispatch: ReturnType<typeof useStoreDispatch>;
  onOpenRun: (run: RoutineRun) => void;
}) {
  const panelRef = useRef<HTMLElement>(null);
  const close = () => dispatch({ type: "toggleSettings", open: false });
  // The bot panel this one stands in for closes on Escape (#6828); so does
  // this one, through the same helper every other hand-rolled dialog uses.
  // Keys are heard on the panel itself: an Escape a field inside already took
  // stays with that field, and an Escape that reached a layer mounted above
  // (the delete confirmation) cancels that layer only, never the panel.
  useModalDialog(panelRef, close);
  return (
    <aside
      ref={panelRef}
      role="dialog"
      aria-label={routine.name}
      tabIndex={-1}
      data-scoped-routine-panel={routine.id}
      style={{ width }}
      className="app-docked-panel relative flex h-full min-w-0 shrink-0 flex-col border-l-[0.5px] border-pane-edge bg-[var(--bot-panel-bg)] outline-none max-lg:absolute max-lg:inset-0 max-lg:z-40 max-lg:w-auto!"
    >
      <div className="relative min-h-0 flex-1">
        <div className="absolute inset-0 z-20 flex flex-col bg-panel">
          <RoutinePanelPage routine={routine} bot={undefined} bots={[]} runs={runs} onOpenRun={onOpenRun} onBack={close} onDismiss={close} onDeleted={close} />
        </div>
      </div>
    </aside>
  );
}
