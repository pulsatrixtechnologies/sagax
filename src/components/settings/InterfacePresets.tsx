import type { ReactNode } from "react";
import { INTERFACE_LAYOUTS, useInterfaceLayout, layoutOfferedOn } from "@/lib/interface-layout";
import { INTERFACE_PRESETS, applyAppearance, presetForFamily, selectedAppearance, hasCustomAppearance } from "@/lib/interface-presets";
import { useSidebarViewport } from "@/lib/sidebar-preferences";
import { findFamily, type SkinFamilyId } from "@/lib/skin-families";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useConfirm } from "../ConfirmProvider";
import { SettingBadge, useSettingChanged } from "./SettingsNews";
import { SettingsGroup } from "../SettingsPrimitives";
import { SkinPicker } from "../SkinPicker";

/** Draw the same layout the tile applies, inside the picker's skin and tint. */
function PresetMiniature({ family }: { family: SkinFamilyId }) {
  const layout = INTERFACE_LAYOUTS[presetForFamily(family).layout];
  return (
    <>
      {layout.left === "bots" && (
        <div className="flex w-[28px] shrink-0 flex-col gap-[3px] border-r border-hairline bg-panel p-[4px]">
          {layout.pinnedAs === "grid" ? (
            <span className="grid grid-cols-2 gap-[3px]">
              <span className="h-[9px] rounded-sm bg-accent/70" /><span className="h-[9px] rounded-sm bg-raised" />
              <span className="h-[9px] rounded-sm bg-raised" /><span className="h-[9px] rounded-sm bg-raised" />
            </span>
          ) : (
            <>
              <span className="h-[11px] rounded-sm bg-accent/70" />
              <span className="h-[3px] w-[85%] rounded-full bg-ink-secondary/30" />
              <span className="h-[3px] w-[70%] rounded-full bg-ink-secondary/30" />
              <span className="h-[3px] w-[78%] rounded-full bg-ink-secondary/30" />
            </>
          )}
        </div>
      )}
      {layout.left === "places" && (
        <div className="flex w-[30px] shrink-0 flex-col gap-[3px] border-r border-hairline bg-panel p-[4px]">
          <span className="h-[4px] w-[60%] rounded-full bg-ink/50" />
          <span className="h-[3px] w-[85%] rounded-full bg-ink-secondary/30" />
          <span className="h-[3px] w-[70%] rounded-full bg-ink-secondary/30" />
          <span className="h-[3px] w-[80%] rounded-full bg-ink-secondary/30" />
          <span className="mt-auto h-[4px] w-[65%] rounded-full bg-ink-secondary/40" />
        </div>
      )}
      {layout.left === "rail" && (
        <>
          <div className="flex w-[9px] shrink-0 flex-col items-center gap-[3px] bg-panel pt-[5px]">
            <span className="size-[5px] rounded-full bg-accent" />
            <span className="size-[5px] rounded-full bg-ink-secondary/40" />
            <span className="size-[5px] rounded-full bg-ink-secondary/40" />
          </div>
          <div className="flex w-[20px] shrink-0 flex-col gap-[3px] border-r border-hairline bg-panel p-[3px]">
            <span className="h-[3px] w-[80%] rounded-full bg-ink-secondary/30" />
            <span className="h-[3px] w-[65%] rounded-full bg-ink-secondary/30" />
            <span className="h-[3px] w-[72%] rounded-full bg-ink-secondary/30" />
          </div>
        </>
      )}
      <div className={cn("flex min-w-0 flex-1 flex-col gap-[4px] p-[6px]", layout.column === "centered" && "mx-[10%] border-x border-hairline")}>
        {layout.top === "pill" && <span className="mx-auto h-[6px] w-[26px] rounded-full bg-raised ring-1 ring-hairline" />}
        {layout.top === "breadcrumb" && <span className="h-[3px] w-[45%] rounded-full bg-ink-secondary/40" />}
        {layout.top === "rounds" && (
          <span className="mx-auto flex gap-[4px]">
            <span className="size-[7px] rounded-full bg-raised ring-1 ring-hairline" />
            <span className="size-[7px] rounded-full bg-accent" />
            <span className="size-[7px] rounded-full bg-raised ring-1 ring-hairline" />
          </span>
        )}
        {layout.top === "threadHead" && (
          <span className="flex items-center gap-[3px]">
            <span className="size-[8px] rounded-full bg-accent" />
            <span className="h-[4px] w-[18px] rounded-full bg-raised ring-1 ring-hairline" />
          </span>
        )}
        <span className="h-[12px] w-[58%] self-end rounded-md bg-bubble-user" />
        <div className="flex w-[88%] flex-col gap-[3px] rounded-md bg-card p-[4px]">
          <span className="h-[2px] w-full rounded-full bg-ink/45" />
          <span className="h-[2px] w-[70%] rounded-full bg-ink/45" />
        </div>
        {layout.composer.row === "inline" ? (
          <span className="mt-auto flex h-[11px] items-center gap-[3px] rounded-full bg-inset px-[4px] ring-1 ring-hairline">
            <span className="size-[5px] rounded-full bg-ink-secondary/40" />
            <span className="h-[2px] flex-1 rounded-full bg-ink-secondary/25" />
            <span className="size-[6px] rounded-full bg-accent" />
          </span>
        ) : (
          <span className="mt-auto h-[11px] rounded-full bg-inset ring-1 ring-hairline" />
        )}
        {layout.under === "tabs" && (
          <span className="flex justify-center gap-[6px]">
            <span className="h-[3px] w-[16px] rounded-full bg-accent/70" />
            <span className="h-[3px] w-[16px] rounded-full bg-ink-secondary/30" />
            <span className="h-[3px] w-[16px] rounded-full bg-ink-secondary/30" />
          </span>
        )}
      </div>
    </>
  );
}

export function InterfacePresets({ children }: { children?: ReactNode }) {
  const confirm = useConfirm();
  const layout = useInterfaceLayout();
  const changed = useSettingChanged();
  const viewport = useSidebarViewport();
  const apply = async (family: SkinFamilyId) => {
    if (hasCustomAppearance() && !await confirm({
      title: t("settings.presets.confirmTitle"),
      body: t("settings.presets.confirmBody"),
      confirmLabel: t("settings.presets.confirmApply"),
    })) return;
    applyAppearance(family);
    changed("interfacePresets");
  };
  return (
    <SettingsGroup title={t("settings.group.themeColors")} groupId="theme" accessory={<SettingBadge id="interfacePresets" />}>
      <div data-settings-row="interfacePresets" data-settings-keywords={t("settings.presets.keywords")} className="px-3 pb-1 pt-2">
        <SkinPicker only="themes" customizeOpen={false} appearance={{
          preview: (family) => <PresetMiniature family={family} />,
          offered: (family) => layoutOfferedOn(presetForFamily(family).layout, viewport),
          layoutName: layout.id === "sagax" ? "Sagax" : findFamily(INTERFACE_PRESETS[layout.id].theme)!.name,
          selected: (family) => selectedAppearance(layout.id, family),
          apply,
        }} />
      </div>
      {children}
    </SettingsGroup>
  );
}
