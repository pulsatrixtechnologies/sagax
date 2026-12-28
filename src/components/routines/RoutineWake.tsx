// One desktop preference, shared by the Routines bar and the profile menu.
import { useEffect, useState } from "react";
import { Coffee } from "lucide-react";

import { t } from "@/lib/i18n";
import { niceTime } from "@/lib/schedule-label";
import { PageMenuSwitch } from "../content-page";
import { Switch } from "../SettingsPrimitives";

function wakeStatus(state: DesktopRoutineWake): string {
  if (!state.keepAwake) return t("routineCalendar.wakeOff");
  if (!state.hold) return state.onBattery ? t("routineCalendar.wakeBattery") : t("routineCalendar.wakeIdle");
  if (state.reason === "working") return t("routineCalendar.wakeWorking");
  if (state.reason === "finishing") return t("routineCalendar.wakeFinishing");
  if (state.reason === "running") return t("routineCalendar.wakeRunning");
  return state.at ? t("routineCalendar.wakeDue", { time: niceTime(state.at) }) : t("routineCalendar.wakeDueHour");
}

/** The shell's wake state, its words and its switch; null where there is no shell (the web) or before it answered. */
export function useRoutineWake(): { keepAwake: boolean; busy: boolean; status: string; toggle: () => void } | null {
  const bridge = typeof window !== "undefined" ? window.ogb?.routines : undefined;
  const [state, setState] = useState<DesktopRoutineWake | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!bridge) return;
    let cancelled = false;
    const load = () => bridge.wakeState().then((next) => { if (!cancelled) setState(next); }).catch(() => {});
    void load();
    const timer = window.setInterval(load, 30_000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [bridge]);
  if (!bridge || !state) return null;
  const status = wakeStatus(state);
  const toggle = () => {
    setBusy(true);
    bridge.keepAwake(!state.keepAwake).then(setState).catch(() => {}).finally(() => setBusy(false));
  };
  return { keepAwake: state.keepAwake, busy, status, toggle };
}

/** The bar under the Routines page's header. */
export function RoutineWakeBar() {
  const wake = useRoutineWake();
  if (!wake) return null;
  return (
    <div className="flex items-center justify-between gap-4 border-b border-hairline/35 bg-panel/60 px-4 py-2">
      <div className="min-w-0 text-[12px] leading-relaxed text-ink-secondary">
        <span className="font-medium text-ink">{t("routineCalendar.wakeLabel")}</span> {wake.status}
      </div>
      <Switch
        checked={wake.keepAwake}
        disabled={wake.busy}
        aria-label={t("routineCalendar.wakeAria")}
        onClick={wake.toggle}
        className="shrink-0 disabled:cursor-wait disabled:opacity-50"
      />
    </div>
  );
}

export type RoutineWake = NonNullable<ReturnType<typeof useRoutineWake>>;

/** The same switch as a row of My profile's "⋯" menu, what it does now in grey under it. */
export function RoutineWakeMenuSwitch({ wake }: { wake: RoutineWake }) {
  return (
    <div data-routine-wake="">
      <PageMenuSwitch icon={Coffee} checked={wake.keepAwake} disabled={wake.busy} onChange={wake.toggle}>{t("routineCalendar.wakeLabel")}</PageMenuSwitch>
      <p className="px-2 pb-1 text-[12px] leading-4 text-ink-secondary">{wake.status}</p>
    </div>
  );
}
