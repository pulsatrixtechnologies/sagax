import type { ReactNode } from "react";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { zoneComponent } from "@/lib/ui-layout/registry";
import { useUiCustomize } from "../ui-customize/UiCustomizeMode";
import { UiMovable } from "../ui-customize/UiMovable";

export function BoardItems({ items }: { items: Record<string, ReactNode> }) {
  const saved = useUiLayout();
  const { active, draft } = useUiCustomize();
  const zone = (active ? draft : saved).zones.drawing;
  const list = zone.order.filter(id => items[id.slice(5)] && !zone.hidden.includes(id));
  return list.map(id => <UiMovable key={id} zoneId="drawing" id={id} list={list}
    label={t(zoneComponent("drawing", id)!.labelKey as LocaleKey)}>
    {items[id.slice(5)]}
  </UiMovable>);
}
