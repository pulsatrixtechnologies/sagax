import { ChevronDown, ChevronLeft, ChevronRight, LoaderCircle, Monitor } from "lucide-react";

import { t } from "@/lib/i18n";
import type { ScreenPickerState } from "./use-remote-control";

const STEP = "flex size-7 items-center justify-center rounded-full bg-white/8 text-white/70 transition-colors hover:text-white disabled:opacity-50";

export function RemoteScreenPicker({ screens, current, pending, select }: ScreenPickerState) {
  if (screens.length < 2) return null;
  const busy = pending !== undefined;
  const index = screens.findIndex(screen => screen.id === current);
  const name = screens.find(screen => screen.id === (pending ?? current))?.name ?? t("remoteTakeover.allScreens");
  const step = (delta: number) => {
    const start = index < 0 && delta < 0 ? 0 : index;
    select(screens[(start + delta + screens.length) % screens.length]!.id);
  };
  return (
    <div data-remote-screen-picker="" aria-busy={busy} className="inline-flex shrink-0 items-center gap-1">
      <label className="relative inline-flex items-center gap-1.5 rounded-full bg-white/8 px-2 sm:px-3 py-1.5 text-[12px] font-medium text-white/80 hover:text-white focus-within:ring-2 focus-within:ring-inset focus-within:ring-white/70">
        {busy ? <LoaderCircle className="animate-spin" size={13} aria-hidden="true" /> : <Monitor size={13} aria-hidden="true" />}
        <select aria-label={t("remoteTakeover.screen")} disabled={busy} value={pending ?? current}
          onChange={event => select(event.target.value)}
          className="absolute inset-0 w-full cursor-pointer opacity-0 disabled:cursor-wait">
          <option value="all">{t("remoteTakeover.allScreens")}</option>
          {screens.map(screen => <option key={screen.id} value={screen.id}>{screen.name}</option>)}
        </select>
        <span role="status" className="max-w-20 truncate sm:max-w-48">
          {busy && <span className="sr-only sm:not-sr-only">{t("remoteSession.screenLoading")}</span>}
          <span className={busy ? "sm:hidden" : undefined}>{name}</span>
        </span>
        <ChevronDown size={13} aria-hidden="true" />
      </label>
      <button type="button" disabled={busy} onClick={() => step(-1)} aria-label={t("remoteTakeover.screenPrevious")} title={t("remoteTakeover.screenPrevious")} className={STEP}>
        <ChevronLeft size={14} aria-hidden="true" />
      </button>
      <button type="button" disabled={busy} onClick={() => step(1)} aria-label={t("remoteTakeover.screenNext")} title={t("remoteTakeover.screenNext")} className={STEP}>
        <ChevronRight size={14} aria-hidden="true" />
      </button>
    </div>
  );
}
