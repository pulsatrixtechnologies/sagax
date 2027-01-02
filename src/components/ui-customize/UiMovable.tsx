// An element of a zone the person can move or hide (D-20261127-004, #5443).
// It draws no box, in the mode or outside it (display: contents), and only
// wears the element's two ids: the gesture that opens the mode reads them
// (M-20261129-029), and in the mode UiCustomizeTargets outlines what is inside
// and opens the bar beside it. So nothing moves when the mode opens (#11443).
// A place that already drew a span or a div keeps it (`as`).
import type { ReactNode } from "react";

import { HEAD_IDS as SIDEBAR_HEAD_IDS } from "@/lib/ui-layout/sidebar-order";
import { elementId } from "@/lib/ui-schema/pages";
import type { ZoneId } from "@/lib/ui-layout/types";
import { editProps, type MovableSpec } from "./movable-elements";
import { useUiCustomize } from "./UiCustomizeMode";

/** Repeated controls carry their page id in every row. */
const PAGE_TOOL_ZONES: ReadonlySet<ZoneId> = new Set(["teamMenu", "achievementFilters", "achievementCategories", "achievementJournal", "tableTools", "codeTools", "widgetTools", "messageActions", "messageExtras", "videoTools", "keptTools", "keptBulk", "keptParts", "keptRow", "diagramTools", "pdfTools", "composerContext", "home", "library", "projectTabs", "creationTools", "creationFilters", "creationRow", "projectHead", "projectPage", "projectFacts", "projectDetails", "projectList", "inboxPage", "inboxPanes"]);

/** The two ids an element of a zone wears, in the mode and outside it. Spread
 * on a node the element already has, so tagging it adds no box. */
export function uiMovableTag(zoneId: ZoneId, id: string) {
  const area = zoneId === "conversationHeader" ? "header" : zoneId === "composerBar" ? "composer" : undefined;
  const sidebarHead = zoneId === "sidebar" && SIDEBAR_HEAD_IDS.some(headId => headId === id);
  return {
    "data-ui-movable": id,
    "data-ui-zone": zoneId,
    "data-ui-id": area ? `chat.${area}.${id}` : sidebarHead || zoneId === "applicationGrant" || zoneId === "appConnections" || PAGE_TOOL_ZONES.has(zoneId) ? elementId(zoneId, id) : undefined,
  };
}

/** Everything a node needs to be an element of a zone: its ids, and in the mode what the bar reads. */
export function movableProps(active: boolean, spec: MovableSpec) {
  return { ...uiMovableTag(spec.zoneId, spec.id), ...editProps(active, spec) };
}

export function UiMovable({ zoneId, id, label, children, allowHide = true, list, slot, visibility, as, className }: Omit<MovableSpec, "label"> & {
  /** Accessible name; falls back to id. */
  label?: string;
  children?: ReactNode;
  /** The box this place always drew around the element, with its classes. */
  as?: "span" | "div";
  className?: string;
}) {
  const { active } = useUiCustomize();
  const Tag = as ?? "span";
  return (
    <Tag {...movableProps(active, { zoneId, id, label: label ?? id, allowHide, list, slot, visibility })}
      className={as ? className : undefined} style={as ? undefined : { display: "contents" }}>
      {children}
    </Tag>
  );
}
