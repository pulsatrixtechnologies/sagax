import { t } from "@/lib/i18n";
import { hideInZone, restoreInZone } from "@/lib/ui-layout/draft";
import { setUiLayout, useUiLayout } from "@/lib/ui-layout/preference";
import { MASCOT_POINT_IDS } from "@/lib/ui-layout/types";
import { CompactRow, Switch } from "../SettingsPrimitives";
import { useUiCustomize } from "../ui-customize/UiCustomizeMode";
import { SettingsChoiceBlocks } from "./SettingsChoiceBlocks";

/** Point and chat's pieces (#11705): each one shown or hidden here, or from Customize like any element. The pieces
 * themselves are drawn outside the app's window, so these rows stand for them in the mode. */
export function MascotPointRows() {
  const layout = useUiLayout();
  const { active } = useUiCustomize();
  const { hidden } = layout.zones.mascotPoint;
  const rows = Object.fromEntries(MASCOT_POINT_IDS.map((id) => {
    const label = t(`settings.mascotPoint.${id}`);
    const shown = !hidden.includes(id);
    return [id, (
      <CompactRow key={id} label={label}>
        <Switch checked={shown} aria-label={label} onClick={() => setUiLayout((shown ? hideInZone : restoreInZone)(layout, "mascotPoint", id))} />
      </CompactRow>
    )];
  }));
  return active ? <SettingsChoiceBlocks zoneId="mascotPoint" items={rows} /> : <>{MASCOT_POINT_IDS.map((id) => rows[id])}</>;
}
