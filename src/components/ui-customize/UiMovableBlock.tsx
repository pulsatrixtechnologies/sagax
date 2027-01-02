// A whole-width element of a zone in the Customize mode (M-20261203-037): a
// section of the bot panel. Outside the mode it draws no box and only wears
// the element's two ids (UiMovable's rule). In the mode it is framed, and a
// small bar sits on its top right corner, over the section's own title row:
// the handle to drag it, Move up, Move down and the eye that hides it. In the
// sidebar and in Settings, where an element has no title row to spare, the bar
// takes a row of its own above it, so it covers no label and no choice. The
// section is shown as it is, but takes no click and no focus until the
// person leaves the mode, so the bar's buttons are the only stops of the
// keyboard, in the order the sections stand. A section with nothing to show
// right now says its name in the frame, so it can still be moved or hidden.
import { type CSSProperties, type ReactNode } from "react";
import { ChevronDown, ChevronUp, Eye, EyeOff, GripVertical } from "lucide-react";

import { t } from "@/lib/i18n";
import { isHideable } from "@/lib/ui-layout/registry";
import type { ZoneId } from "@/lib/ui-layout/types";
import { useUiCustomize } from "./UiCustomizeMode";
import { jigglePhase, movableDragProps, stepMovable, uiMovableTag } from "./UiMovable";

export function UiMovableBlock({ zoneId, id, label, list, visibility, nestedControls, children }: {
  zoneId: ZoneId;
  id: string;
  /** The element's name, as Settings lists it. */
  label: string;
  /** The ids the surface draws, in order: the moves step among them. */
  list: readonly string[];
  nestedControls?: boolean;
  visibility?: { shown: boolean; toggle: () => void };
  children: ReactNode;
}) {
  const api = useUiCustomize();
  if (!api.active) {
    return <span {...uiMovableTag(zoneId, id)} style={{ display: "contents" }}>{children}</span>;
  }
  const selected = api.selected?.zoneId === zoneId && api.selected.id === id;
  const grabbed = api.dragging?.zoneId === zoneId && api.dragging.id === id;
  const at = list.indexOf(id);
  const step = (delta: -1 | 1) => stepMovable(api, zoneId, id, delta, list, `[data-ui-movable-step="${delta < 0 ? "up" : "down"}"]`);
  const button = "ui-icon-button size-7";
  const shown = visibility?.shown ?? true;
  const eyeLabel = t(shown ? "ui.customize.hideItem" : "ui.customize.showItem", { name: label });
  return (
    <div
      {...uiMovableTag(zoneId, id)}
      data-ui-movable-block=""
      data-ui-selected={selected ? "" : undefined}
      role="group"
      aria-label={label}
      aria-grabbed={grabbed ? "true" : "false"}
      tabIndex={-1}
      style={{ "--jiggle-phase": jigglePhase(api.draft.zones[zoneId].order.indexOf(id)) } as CSSProperties}
      className="ui-movable ui-movable-block relative flex min-h-9 flex-col rounded-2xl border border-dashed border-hairline p-1.5 outline-none"
      {...movableDragProps(api, zoneId, id, list)}
    >
      <div inert={!nestedControls} data-ui-movable-body="" className="flex flex-col">{children}</div>
      <span data-ui-movable-empty="" className="px-1 py-1 text-[13px] leading-[18px] text-ink-tertiary">{label}</span>
      <div data-ui-movable-bar="" className={zoneId === "sidebar"
        ? "order-first flex flex-wrap items-center justify-end gap-0.5 [&>*]:text-sidebar-ink! [&>button:enabled:hover]:bg-sidebar-hover!"
        : zoneId === "botLimits" || zoneId === "achievementJournal" || zoneId === "achievementFilters" || zoneId === "achievementCategories" || zoneId === "desktopFolderControls" || zoneId === "keptParts" || zoneId === "keptRow" || zoneId === "inbox" || zoneId === "inboxPanes" || zoneId === "appearanceChoices" || zoneId === "reviewChoices" || zoneId === "accountEmail" || zoneId === "usageBreakdown" || zoneId === "appAccess" || zoneId === "appForm" || zoneId === "appConnections" || zoneId === "applicationGrant" || zoneId === "projectPage" || zoneId === "mascotPoint" || zoneId === "mascotHover"
          ? "order-first flex flex-wrap items-center justify-end gap-0.5"
          : "absolute right-1 top-1 flex items-center gap-0.5 rounded-full bg-[var(--bot-panel-bg)] pl-1.5 shadow-sm"}>
        <GripVertical size={14} strokeWidth={2} aria-hidden="true" data-ui-movable-handle="" className="ui-movable-handle shrink-0" />
        {api.draft.zones[zoneId].order.length > 1 && <>
        <button type="button" data-ui-movable-step="up" disabled={at <= 0} onClick={() => step(-1)}
          aria-label={t("ui.customize.moveUpItem", { name: label })} title={t("ui.customize.moveUp")} className={button}>
          <ChevronUp size={15} aria-hidden="true" />
        </button>
        <button type="button" data-ui-movable-step="down" disabled={at < 0 || at >= list.length - 1} onClick={() => step(1)}
          aria-label={t("ui.customize.moveDownItem", { name: label })} title={t("ui.customize.moveDown")} className={button}>
          <ChevronDown size={15} aria-hidden="true" />
        </button>
        </>}
        {(visibility || isHideable(zoneId, id)) && (
          <button type="button" data-ui-movable-hide={shown ? id : undefined} data-ui-movable-show={shown ? undefined : id}
            onClick={visibility?.toggle ?? (() => api.hide(zoneId, id))}
            aria-label={eyeLabel} title={eyeLabel} className={button}>
            {shown ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
          </button>
        )}
      </div>
    </div>
  );
}
