import { useCallback, type ReactNode } from "react";
import { Switch } from "@/components/SettingsPrimitives";
import { t } from "@/lib/i18n";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { usePiecePosition } from "../ui-customize/UiCustomizeMode";
import type { Routine } from "@/lib/routines";
import { useStoreDispatch } from "@/state/store-selector";

export function useStatisticsBelow() {
  const position = usePiecePosition("routineStatistics");
  return useInterfaceLayout().routineList === "compact" && position === "end";
}

export function RoutineStatistics({ children }: { children: ReactNode }) {
  const shown = usePiecePosition("routineStatistics") !== "hidden";
  if (useInterfaceLayout().routineList !== "compact") return children;
  if (!shown) return null;
  return <details data-routine-statistics="">
    <summary className="cursor-pointer py-2 text-[14px] font-medium text-ink">{t("settings.routineStatistics")}</summary>
    {children}
  </details>;
}

export function useRoutineSwitches() {
  const shown = usePiecePosition("routineSwitches") !== "hidden";
  return useInterfaceLayout().routineList === "compact" && shown;
}

export function RoutineSwitch({ routine }: { routine: Routine }) {
  const afterMenu = usePiecePosition("routineSwitches") === "end";
  const dispatch = useStoreDispatch();
  // Moving between Today and Later remounts the row. Only follow a switch
  // that still has focus when React detaches it, within this same list.
  const keepFocus = useCallback((button: HTMLButtonElement | null) => {
    if (!button) return;
    return () => {
      const list = button.closest("[data-routines-table]");
      if (!list || document.activeElement !== button) return;
      queueMicrotask(() => {
        if (!list.isConnected || document.activeElement !== document.body) return;
        list.querySelector<HTMLButtonElement>(`[data-routine-id="${CSS.escape(routine.id)}"] [role="switch"]`)?.focus();
      });
    };
  }, [routine.id]);
  return <Switch ref={keepFocus} checked={routine.enabled} aria-label={routine.name}
    className={`h-7 w-[63px] [&>span]:size-6 aria-checked:[&>span]:translate-x-[35px] ${afterMenu ? "order-last" : ""}`}
    onClick={() => dispatch({ type: "updateRoutine", routineId: routine.id, patch: { enabled: !routine.enabled } })} />;
}
