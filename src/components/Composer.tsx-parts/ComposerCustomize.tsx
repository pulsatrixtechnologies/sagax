// The message bar in the Customize mode (D-20261126-014, D-20261127-001;
// whole-app mode D-20261127-004, #5443). The bar is drawn as in the chat: its
// controls wear their two ids, and the mode's one bar (ui-customize) moves and
// hides them. Two places of its own wait for the plan, above and under the box.
import { useMemo, type ReactNode } from "react";
import { t } from "@/lib/i18n";
import {
  composerBarLayoutOfZone,
  type ComposerBarItem,
  type ComposerBarLayout,
} from "@/lib/composer-bar-layout";
import { seatedZone } from "@/lib/composer-meter-seats";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { useUiLayout } from "@/lib/ui-layout/preference";
import type { UsagePillPlacement } from "@/lib/usage-pill-preferences";
import { movableProps, useUiCustomize } from "@/components/ui-customize";

/** Layout + placement the composer should render (draft while customizing). */
export function useComposerCustomizeLayout(): {
  layout: ComposerBarLayout;
  placement: UsagePillPlacement;
  customizing: boolean;
} {
  const ui = useUiCustomize();
  const { meter } = useInterfaceLayout().composer;
  const stored = useUiLayout().zones.composerBar;
  // The draft is read the way the chat reads the saved layout (#7928): with
  // the context and the plan where this layout seats them (#10385).
  const zone = ui.active ? ui.draft.zones.composerBar : stored;
  const layout = useMemo(() => composerBarLayoutOfZone(seatedZone(zone, meter)), [zone, meter]);
  return { layout, placement: zone.usagePlacement ?? "inBar", customizing: ui.active };
}

/** A control of the message bar, in the span the bar always drew around it. */
export function ComposerMovable({ id, className, children }: {
  id: ComposerBarItem;
  className?: string;
  children?: ReactNode;
}) {
  const { active } = useUiCustomize();
  return <span {...movableProps(active, { zoneId: "composerBar", id, label: t(`settings.messageBarLayout.item.${id === "usage" ? "plan" : id}`) })} className={className}>{children}</span>;
}

/** Around the message box. The two free places of the plan show while the plan
 * is the element being set, and float: the box never moves for them. */
export function ComposerPlanPlaces({ children }: { children: ReactNode }) {
  const { active, draft, selected, dragging } = useUiCustomize();
  const { usagePlacement, hidden } = draft.zones.composerBar;
  const held = dragging ?? selected;
  const open = active && held?.zoneId === "composerBar" && held.id === "usage" && !hidden.includes("usage");
  const place = (side: "above" | "below") => open && (usagePlacement ?? "inBar") !== side && (
    <div data-composer-drop={side}>
      <span className="text-[11px] text-ink-secondary">{t(side === "above" ? "composer.customize.dropAbove" : "composer.customize.dropBelow")}</span>
    </div>
  );
  return (
    <div className="relative">
      {place("above")}
      {children}
      {place("below")}
    </div>
  );
}
