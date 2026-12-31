// Movable wrapper for customize mode (D-20261127-004, #5443).
// Grip handle, jiggle class, optional Hide, keyboard arrows within the zone.
// Outside the mode it draws no box (display: contents) but keeps the element's
// two ids on the node, so the gesture that opens the mode can tell which element
// was clicked (M-20261129-029). It wraps the elements that had no wrapper of
// their own before; a place that already drew a span or a div keeps it and
// spreads uiMovableTag on it instead, so its spacing never moves.
import {
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { EyeOff, GripVertical } from "lucide-react";

import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { HEAD_IDS as SIDEBAR_HEAD_IDS } from "@/lib/ui-layout/sidebar-order";
import { elementId } from "@/lib/ui-schema/pages";
import { isHideable } from "@/lib/ui-layout/registry";
import type { ZoneId } from "@/lib/ui-layout/types";
import { useUiCustomize, type UiCustomizeApi } from "./UiCustomizeMode";

/** Repeated controls carry their page id in every row. */
const PAGE_TOOL_ZONES: ReadonlySet<ZoneId> = new Set(["teamMenu", "achievementFilters", "achievementCategories", "achievementJournal", "tableTools", "codeTools", "widgetTools", "messageActions", "messageExtras", "videoTools", "keptTools", "keptBulk", "keptParts", "keptRow", "diagramTools", "pdfTools", "composerContext", "home", "library", "projectTabs", "creationTools", "creationFilters", "creationRow", "projectHead", "projectPage", "projectFacts", "projectDetails", "projectList", "inboxPage", "inboxPanes"]);

/** The six tremble phases, ordered so two neighbours never share a beat: the
 * place an item holds in its zone picks one, and styles.css turns it into a
 * negative delay and a slightly longer period (M-20261129-027). */
const JIGGLE_PHASES = [0, 3, 1, 4, 2, 5] as const;

/** The two ids an element of a zone wears, in the mode and outside it: the
 * right click or the long press that opens the mode reads them to know what
 * was pointed at (M-20261129-029). Spread on a node the element already has,
 * so tagging it adds no box. */
export function uiMovableTag(zoneId: ZoneId, id: string) {
  const area = zoneId === "conversationHeader" ? "header" : zoneId === "composerBar" ? "composer" : undefined;
  const sidebarHead = zoneId === "sidebar" && SIDEBAR_HEAD_IDS.some(headId => headId === id);
  return {
    "data-ui-movable": id,
    "data-ui-zone": zoneId,
    "data-ui-id": area ? `chat.${area}.${id}` : sidebarHead || zoneId === "applicationGrant" || zoneId === "appConnections" || PAGE_TOOL_ZONES.has(zoneId) ? elementId(zoneId, id) : undefined,
  };
}

/** The tremble phase of the item at `slot` of its zone order. */
export function jigglePhase(slot: number): number {
  return JIGGLE_PHASES[Math.max(0, slot) % JIGGLE_PHASES.length] ?? 0;
}

/** One step of an item, from the keyboard or a Move button: among the items
 * the surface draws (`list`) when it says which, else in the zone's order.
 * The item keeps the focus where it lands (`focus` finds the node to focus
 * inside it, the item itself when it finds none), so the keys can go on
 * (M-20261203-037). */
export function stepMovable(api: UiCustomizeApi, zoneId: ZoneId, id: string, delta: -1 | 1, list?: readonly string[], focus?: string): void {
  if (list) api.step(zoneId, id, delta, list);
  else api.nudge(zoneId, id, delta);
  if (typeof window === "undefined") return;
  window.requestAnimationFrame(() => {
    // read by value: a personal section's id may hold any character
    const node = [...document.querySelectorAll<HTMLElement>(`[data-ui-zone="${zoneId}"][data-ui-movable]`)]
      .find((candidate) => candidate.getAttribute("data-ui-movable") === id);
    const inner = focus ? node?.querySelector<HTMLElement>(`${focus}:not(:disabled)`) : null;
    (inner ?? node)?.focus();
  });
}

/** Drag and drop inside one zone: the dragged item takes the place of the
 * one it is dropped on. `list` holds the ids drawn beside this one: a drop
 * from that list ends here. Any other one also reaches the block around it,
 * which holds the dragged item in its own list. `slot`, when the zone is drawn
 * in several places, refuses a drop from outside it. */
export function movableDragProps(api: UiCustomizeApi, zoneId: ZoneId, id: string, list?: readonly string[], slot?: readonly string[]) {
  return {
    draggable: true,
    onDragStart: (event: DragEvent) => {
      // A nested draggable owns its payload. A parent may still accept a drop over a child.
      event.stopPropagation();
      api.setDragging({ zoneId, id });
      event.dataTransfer.setData("text/sagax-ui-item", `${zoneId}:${id}`);
      event.dataTransfer.effectAllowed = "move";
    },
    onDragOver: (event: DragEvent) => {
      if (!api.dragging || api.dragging.zoneId !== zoneId || api.dragging.id === id) return;
      if (slot && !slot.includes(api.dragging.id)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
    },
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      const raw = event.dataTransfer.getData("text/sagax-ui-item") || "";
      // Payload is `${zoneId}:${componentId}`; componentId may itself contain ":".
      const prefix = `${zoneId}:`;
      const fullFrom = raw.startsWith(prefix)
        ? raw.slice(prefix.length)
        : (api.dragging?.zoneId === zoneId ? api.dragging.id : null);
      api.setDragging(null);
      if (!fullFrom) return;
      if (fullFrom === id || list?.includes(fullFrom)) event.stopPropagation();
      if (fullFrom === id || (slot && !slot.includes(fullFrom))) return;
      const toIndex = api.draft.zones[zoneId].order.indexOf(id);
      if (toIndex < 0) return;
      api.move(zoneId, fullFrom, toIndex);
    },
    onDragEnd: () => api.setDragging(null),
  };
}

export function UiMovable({
  zoneId,
  id,
  label,
  className,
  children,
  /** When false, skip the Hide control even if the registry says hideable. */
  allowHide = true,
  list,
  slot,
  inertContent = false,
}: {
  zoneId: ZoneId;
  id: string;
  /** Accessible name; falls back to id. */
  label?: string;
  className?: string;
  children: ReactNode;
  allowHide?: boolean;
  /** The ids the surface draws, in order: the arrow keys step among them. */
  list?: readonly string[];
  /** The ids drawn in the same place as this one, in order, when the surface draws its zone in several places (a head's
   * two ends): it steps and drops among them only. Alone in its place, the element has nowhere to go: it hides, and has no handle. */
  slot?: readonly string[];
  /** In the mode, the element inside neither takes a click nor the focus
   * (a Close button closes nothing while it is being moved). */
  inertContent?: boolean;
}) {
  const api = useUiCustomize();
  const selected = api.selected?.zoneId === zoneId && api.selected.id === id;
  if (!api.active) {
    // No box of its own: the children lay out exactly as they did before the
    // mode opened, while the ids stay readable by the context-menu gesture.
    return (
      <span {...uiMovableTag(zoneId, id)} className={className} style={{ display: "contents" }}>
        {children}
      </span>
    );
  }

  const grabbed = api.dragging?.zoneId === zoneId && api.dragging.id === id;
  const canHide = allowHide && isHideable(zoneId, id);
  // An item outside any order (a zone the host renders by hand) takes phase 0.
  const phase = jigglePhase(api.draft.zones[zoneId].order.indexOf(id));

  const onKeyDown = (event: ReactKeyboardEvent) => {
    // an element inside this one already took the step
    if (event.defaultPrevented) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      event.preventDefault();
      stepMovable(api, zoneId, id, -1, slot ?? list);
      return;
    }
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      event.preventDefault();
      stepMovable(api, zoneId, id, 1, slot ?? list);
    }
  };

  const moves = !slot || slot.length > 1;
  const moveProps = moves
    ? { tabIndex: 0, role: "button", "aria-grabbed": grabbed, onKeyDown, ...movableDragProps(api, zoneId, id, slot ?? list, slot) } as const
    : { role: "group" } as const;

  return (
    <span
      {...uiMovableTag(zoneId, id)}
      data-ui-selected={selected ? "" : undefined}
      aria-label={label ?? id}
      style={{ "--jiggle-phase": phase } as CSSProperties}
      className={cn(
        "ui-movable composer-movable inline-flex items-center rounded-full outline-none ring-offset-1 focus-visible:ring-2 focus-visible:ring-accent",
        className,
      )}
      {...moveProps}
    >
      {moves && <GripVertical
        size={12}
        strokeWidth={2}
        aria-hidden="true"
        data-ui-movable-handle=""
        data-composer-movable-handle=""
        className="ui-movable-handle composer-movable-handle shrink-0"
      />}
      {inertContent ? <span inert className="contents">{children}</span> : children}
      {canHide ? (
        <button
          type="button"
          data-ui-movable-hide={id}
          aria-label={label ? t("ui.customize.hideItem", { name: label }) : t("ui.customize.hide")}
          title={t("ui.customize.hide")}
          className="ui-movable-hide ml-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full text-ink-tertiary hover:bg-menu-hover hover:text-ink"
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (zoneId === "teamMenu" && event.detail === 0) {
              const menu = event.currentTarget.closest("details");
              const rows = menu?.querySelectorAll<HTMLElement>("[data-ui-movable]");
              const index = list?.indexOf(id) ?? 0;
              (rows?.[index + 1] ?? rows?.[index - 1] ?? menu?.querySelector("summary"))?.focus();
            }
            api.hide(zoneId, id);
          }}
          onMouseDown={(event) => event.stopPropagation()}
        >
          <EyeOff size={12} strokeWidth={2} aria-hidden="true" />
        </button>
      ) : null}
    </span>
  );
}
