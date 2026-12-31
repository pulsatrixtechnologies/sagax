import { Children, isValidElement, type ReactNode } from "react";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { ZONE_REGISTRY } from "@/lib/ui-layout/registry";
import { orderedOf } from "@/lib/ui-layout/ordered-of";
import type { ZoneId } from "@/lib/ui-layout/types";
import { UiMovable } from "./ui-customize/UiMovable";
import { useUiCustomize } from "./ui-customize/UiCustomizeMode";

/** The tools of a message or of what it holds, in the order the person gave
 * them and without the ones they hid. Each child's key is its id in the zone. */
export function BlockActions({ zone, children }: {
  zone: Extract<ZoneId, "tableTools" | "codeTools" | "widgetTools" | "messageActions" | "videoTools" | "keptTools" | "keptBulk" | "diagramTools" | "pdfTools"> | undefined;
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
    <UiMovable key={id} zoneId={zone} id={id} list={list}
      label={t(specs.find(item => item.id === id)!.labelKey as LocaleKey)}>
      {actions.get(id)}
    </UiMovable>
  ));
}

/** What stands under a message or a picture and has only that place: it hides, it does not move. */
export function MessageExtra({ id, blank = false, children }: { id: "time" | "caption" | "finalCapture"; /** Its line holds no words here: Customize has nothing to show. */ blank?: boolean; children: ReactNode }) {
  const { draft } = useUiCustomize();
  if (draft.zones.messageExtras.hidden.includes(id)) return null;
  if (blank) return children;
  const label = ZONE_REGISTRY.messageExtras.components.find(item => item.id === id)!.labelKey as LocaleKey;
  return <UiMovable zoneId="messageExtras" id={id} list={[id]} label={t(label)}>{children}</UiMovable>;
}
