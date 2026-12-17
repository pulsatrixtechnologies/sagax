// The screen picker of the remote bar: an empty slot until the computer
// announces the "screens" cap. The menu, Précédent and Suivant land with the
// multi-screen lot (plan section 3, EC-6).
import { ChevronDown, ChevronLeft, ChevronRight, Monitor } from "lucide-react";

import { t } from "@/lib/i18n";

const STEP = "flex size-7 items-center justify-center rounded-full bg-white/8 text-white/70 transition-colors hover:text-white";

export function RemoteScreenPicker({ caps }: { caps: readonly string[] }) {
  if (!caps.includes("screens")) return null;
  return (
    <div data-remote-screen-picker="" className="inline-flex shrink-0 items-center gap-1">
      <button type="button" aria-label={t("remoteTakeover.screen")} title={t("remoteTakeover.screen")}
        className="inline-flex items-center gap-1.5 rounded-full bg-white/8 px-3.5 py-1.5 text-[12px] font-medium text-white/80 transition-colors hover:text-white">
        <Monitor size={13} aria-hidden="true" />
        {t("remoteTakeover.screen")}
        <ChevronDown size={13} aria-hidden="true" />
      </button>
      <button type="button" aria-label={t("remoteTakeover.screenPrevious")} title={t("remoteTakeover.screenPrevious")} className={STEP}>
        <ChevronLeft size={14} aria-hidden="true" />
      </button>
      <button type="button" aria-label={t("remoteTakeover.screenNext")} title={t("remoteTakeover.screenNext")} className={STEP}>
        <ChevronRight size={14} aria-hidden="true" />
      </button>
    </div>
  );
}