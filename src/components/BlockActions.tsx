import { Children, isValidElement, type ReactNode } from "react";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { ZONE_REGISTRY } from "@/lib/ui-layout/registry";
import { orderedOf } from "@/lib/ui-layout/ordered-of";
import { UiMovable } from "./ui-customize/UiMovable";
import { useUiCustomize } from "./ui-customize/UiCustomizeMode";

export function BlockActions({ zone, children }: {
  zone: "tableTools" | "codeTools" | "widgetTools" | undefined;
  children: ReactNode;
}) {
  const { draft } = useUiCustomize();
  if (!zone) return children;
  const actions = new Map<string, ReactNode>();
  Children.forEach(children, child => {
    if (isValidElement(child) && child.key != null) actions.set(child.key, child);
  });
  const specs = ZONE_REGISTRY[zone].components;
  const list = orderedOf(draft.zones[zone], specs.map(item => item.id)).filter(id => actions.has(id));
  return list.map(id => (
    <UiMovable key={id} zoneId={zone} id={id} list={list} inertContent
      label={t(specs.find(item => item.id === id)!.labelKey as LocaleKey)}>
      {actions.get(id)}
    </UiMovable>
  ));
}
