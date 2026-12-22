import type { ReactNode } from "react";
import { Switch } from "@/components/SettingsPrimitives";
import { t } from "@/lib/i18n";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { routineStatistics, routineSwitches } from "@/lib/routine-appearance";
import type { Routine } from "@/lib/routines";
import { useStoreDispatch } from "@/state/store-selector";

export function RoutineStatistics({ children }: { children: ReactNode }) {
  const shown = routineStatistics.use() === "on";
  if (useInterfaceLayout().routineList !== "compact") return children;
  if (!shown) return null;
  return <details data-routine-statistics="">
    <summary className="cursor-pointer py-2 text-[14px] font-medium text-ink">{t("settings.routineStatistics")}</summary>
    {children}
  </details>;
}

export function useRoutineSwitches() {
  const shown = routineSwitches.use() === "on";
  return useInterfaceLayout().routineList === "compact" && shown;
}

export function RoutineSwitch({ routine }: { routine: Routine }) {
  const dispatch = useStoreDispatch();
  return <Switch checked={routine.enabled} aria-label={routine.name}
    className="h-7 w-[63px] [&>span]:size-6 aria-checked:[&>span]:translate-x-[35px]"
    onClick={() => dispatch({ type: "updateRoutine", routineId: routine.id, patch: { enabled: !routine.enabled } })} />;
}
