import type { ReactNode } from "react";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { UiMovableBlock, useUiCustomize } from "./ui-customize";

type Item = "duetNote" | "duetJump" | "duetSeen" | "duetDivider";

/** Thread indicators keep their positions. Customize can hide or restore each
 * kind across messages without adding entries to other layouts' controls. */
export function DuetThreadItem({ id, label, children }: { id: Item; label: string; children: ReactNode }) {
  const api = useUiCustomize();
  const stored = useUiLayout();
  const zone = "conversationHeader";
  const shown = !(api.active ? api.draft : stored).zones[zone].hidden.includes(id);
  if (!api.active) return shown ? children : null;
  return (
    <UiMovableBlock zoneId={zone} id={id} list={[id]} label={label}
      visibility={{ shown, toggle: () => shown ? api.hide(zone, id) : api.restore(zone, id) }}>
      {label}
    </UiMovableBlock>
  );
}
