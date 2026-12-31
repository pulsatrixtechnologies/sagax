// An area whose every block is hidden would be blank, with nothing to press to
// bring one back (#11438). It says so, and its button opens Customize on what
// it can restore: by mouse, touch and keyboard, at every width.
import { EyeOff } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { ZoneId } from "@/lib/ui-layout/types";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { useUiCustomize } from "./UiCustomizeMode";

export function UiAllHidden({ zoneId, ids, className }: {
  zoneId: ZoneId;
  /** What the area could draw now: nothing is said when none of it is hidden. */
  ids: readonly string[];
  className?: string;
}) {
  const { active, draft, begin } = useUiCustomize();
  const saved = useUiLayout();
  const zone = (active ? draft : saved).zones[zoneId];
  if (!ids.some((id) => zone.hidden.includes(id)) || ids.some((id) => !zone.hidden.includes(id))) return null;
  return (
    <div data-ui-all-hidden={zoneId} className={cn("flex flex-wrap items-center justify-center gap-x-3 gap-y-2 px-4 py-8 text-[13px] text-ink-secondary", className)}>
      <EyeOff size={16} aria-hidden="true" className="shrink-0" />
      <span>{t("ui.customize.allHidden")}</span>
      <button type="button" className="ui-button ui-button-sm touch:min-h-11" onClick={() => {
        begin({ zoneId, id: null });
        requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-ui-customize-restore-zone="${zoneId}"]`)?.focus());
      }}>{t("ui.customize.menu.action")}</button>
    </div>
  );
}
