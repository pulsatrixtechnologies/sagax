import { t } from "@/lib/i18n";
import { hideInZone, restoreInZone } from "@/lib/ui-layout/draft";
import { setUiLayout, useUiLayout } from "@/lib/ui-layout/preference";
import { MASCOT_HOVER_IDS } from "@/lib/ui-layout/types";
import { CompactRow, Switch } from "../SettingsPrimitives";
import { useUiCustomize } from "../ui-customize/UiCustomizeMode";
import { SettingsChoiceBlocks } from "./SettingsChoiceBlocks";

/** What the floating mascot brings out (#11704): each piece shown or hidden here, or from Customize like any element.
 * The pieces are drawn outside the app's window, so these rows stand for them in the mode. */
export function MascotHoverRows() {
  const layout = useUiLayout();
  const { active } = useUiCustomize();
  const { hidden } = layout.zones.mascotHover;
  const rows = Object.fromEntries(MASCOT_HOVER_IDS.map((id) => {
    const label = t(`settings.mascotHover.${id}`);
    const shown = !hidden.includes(id);
    return [id, (
      <CompactRow key={id} label={label}>
        <Switch checked={shown} aria-label={label} onClick={() => setUiLayout((shown ? hideInZone : restoreInZone)(layout, "mascotHover", id))} />
      </CompactRow>
    )];
  }));
  return active ? <SettingsChoiceBlocks zoneId="mascotHover" items={rows} /> : <>{MASCOT_HOVER_IDS.map((id) => rows[id])}</>;
}
