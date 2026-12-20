import type { ReactNode } from "react";
import { useInterfaceLayout, layoutOfferedOn } from "@/lib/interface-layout";
import { applyAppearance, presetForFamily, selectedAppearance, hasCustomAppearance } from "@/lib/interface-presets";
import { useSidebarViewport } from "@/lib/sidebar-preferences";
import { type SkinFamilyId } from "@/lib/skin-families";
import { t } from "@/lib/i18n";
import { useConfirm } from "../ConfirmProvider";
import { SettingsGroup } from "../SettingsPrimitives";
import { SkinPicker } from "../SkinPicker";

export function InterfacePresets({ children }: { children?: ReactNode }) {
  const confirm = useConfirm();
  const layout = useInterfaceLayout();
  const viewport = useSidebarViewport();
  const apply = async (family: SkinFamilyId) => {
    if (hasCustomAppearance() && !await confirm({
      title: t("settings.presets.confirmTitle"),
      body: t("settings.presets.confirmBody"),
      confirmLabel: t("settings.presets.confirmApply"),
    })) return;
    applyAppearance(family);
  };
  return (
    <SettingsGroup title={t("settings.group.appearance")} groupId="theme">
      <div data-settings-row="interfacePresets" data-settings-keywords={t("settings.presets.keywords")} className="px-3 pb-1 pt-2">
        <SkinPicker only="themes" customizeOpen={false} appearance={{
          offered: (family) => layoutOfferedOn(presetForFamily(family).layout, viewport),
          selected: (family) => selectedAppearance(layout.id, family),
          apply,
        }} />
      </div>
      {children}
    </SettingsGroup>
  );
}
