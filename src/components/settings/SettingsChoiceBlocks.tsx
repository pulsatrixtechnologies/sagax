import type { ReactNode } from "react";
import { t } from "@/lib/i18n";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { zoneComponent } from "@/lib/ui-layout/registry";
import type { LocaleKey } from "@/locales";
import { UiMovableBlock } from "../ui-customize/UiMovableBlock";
import { useUiCustomize } from "../ui-customize/UiCustomizeMode";

export function SettingsChoiceBlocks({ zoneId, items }: {
  zoneId: "emailApproval" | "botLimits" | "achievementJournal" | "achievementFilters" | "achievementCategories" | "desktopFolderControls" | "appearanceChoices" | "backupOptions" | "reviewChoices" | "planFigures" | "accountEmail" | "usageBreakdown" | "applicationGrant" | "appAccess" | "appConnections" | "permissionRow" | "mascotPoint" | "mascotHover";
  items: Record<string, ReactNode>;
}) {
  const saved = useUiLayout();
  const { active, draft } = useUiCustomize();
  const zone = (active ? draft : saved).zones[zoneId];
  const list = zone.order.filter(id => Object.hasOwn(items, id) && items[id] != null);
  return list.map(id => (
    <UiMovableBlock key={id} zoneId={zoneId} id={id} list={list}
      nestedControls={(zoneId === "achievementJournal" && id !== "recent") || (zoneId === "desktopFolderControls" && id === "folders") || (zoneId === "appConnections" && (id === "icloud" || id === "telegram"))}
      label={t(zoneComponent(zoneId, id)!.labelKey as LocaleKey)}>
      {items[id]}
    </UiMovableBlock>
  ));
}
