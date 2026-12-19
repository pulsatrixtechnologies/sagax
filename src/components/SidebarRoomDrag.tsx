import { useRef, useState, type Dispatch, type DragEvent, type KeyboardEvent, type PointerEvent, type ReactElement } from "react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { activeChords } from "@/lib/layout-chords";
import { planRoomDrop, ROOM_ROW_DRAG_TYPE, roomDropPlace, stepRoom, type RoomDropPlace } from "@/lib/sidebar-room-drop";
import { api, type Action, type Group } from "@/state/store";
import { reorderIfMoved } from "../../shared/bot-order";

const failure = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

/** Room-order saves run one at a time, in the order asked, so the server ends on the last order asked for. Once the
 * last one settles after any failed, only the rooms those saves moved go back to the order the server confirmed (never an
 * older one); lists they did not touch keep any order another client set meanwhile. */
const roomOrder = { saves: Promise.resolve(), pending: 0, failed: false, cause: undefined as unknown, confirmed: [] as { id: string }[], moved: new Set<string>() };

/** Saves the rooms' new order: shown at once, then stored on the server (every client gets it); put back on failure. */
export function saveRoomOrder(dispatch: Dispatch<Action>, groups: readonly Pick<Group, "id">[], groupIds: string[]): void {
  const before = groups.filter((group) => groupIds.includes(group.id)).map((group) => group.id);
  if (before.length === groupIds.length && before.every((id, index) => id === groupIds[index])) return;
  if (!roomOrder.pending) roomOrder.confirmed = groups.map(({ id }) => ({ id }));
  roomOrder.pending += 1;
  for (const id of groupIds) roomOrder.moved.add(id);
  dispatch({ type: "groupsOrdered", groupIds });
  roomOrder.saves = roomOrder.saves
    .then(() => api("/api/groups/order", { method: "PUT", body: JSON.stringify({ groupIds }) }))
    .then(
      () => { roomOrder.confirmed = reorderIfMoved(roomOrder.confirmed, groupIds) ?? roomOrder.confirmed; },
      (cause: unknown) => { roomOrder.failed = true; roomOrder.cause = cause; },
    )
    .finally(() => {
      if (--roomOrder.pending) return;
      const moved = roomOrder.moved;
      roomOrder.moved = new Set();
      if (!roomOrder.failed) return;
      roomOrder.failed = false;
      dispatch({ type: "groupsOrdered", groupIds: roomOrder.confirmed.map(({ id }) => id).filter((id) => moved.has(id)) });
      dispatch({ type: "error", message: failure(roomOrder.cause) });
    });
}

type RowHandlers = {
  draggable: true;
  onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  onDragStart: (event: DragEvent<HTMLElement>) => void;
  onDragEnd: () => void;
  onDragOver: (event: DragEvent<HTMLElement>) => void;
  onDrop: (event: DragEvent<HTMLElement>) => void;
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
};

const onRoomRow = (target: EventTarget, groupId: string) =>
  target instanceof Element && target.closest("[data-sidebar-group-row]")?.getAttribute("data-sidebar-group-row") === groupId;

/** Dragging a room up or down inside the sidebar list it is in. Not while a search hides some rooms. */
export function useSidebarRoomDrag({ dispatch, announce, enabled, groups }: {
  dispatch: Dispatch<Action>;
  announce: (text: string) => void;
  enabled: boolean;
  groups: Group[];
}) {
  const [dragging, setDragging] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ groupId: string; place: RoomDropPlace } | null>(null);
  const latest = useRef<{ enabled: boolean; lists: string[][]; groups: Group[] }>({ enabled: false, lists: [], groups: [] });
  latest.current = { enabled, lists: [], groups };
  const actions = useRef({ dispatch, announce });
  actions.current = { dispatch, announce };
  const controller = useRef<{ row(groupId: string): RowHandlers; listOf(groupId: string): string[] | undefined } | null>(null);

  if (!controller.current) {
    const rows = new Map<string, RowHandlers>();
    const moving = { from: null as string | null, grabbed: null as string | null };
    const listOf = (groupId: string) => latest.current.lists.find((ids) => ids.includes(groupId));
    const end = () => {
      moving.from = null;
      setDragging(null);
      setDrop(null);
    };
    const apply = (groupId: string, order: string[] | null, keyboard: boolean) => {
      if (!order || !latest.current.enabled) return;
      saveRoomOrder(actions.current.dispatch, latest.current.groups, order);
      if (!keyboard) return;
      const name = latest.current.groups.find((group) => group.id === groupId)?.name ?? "";
      actions.current.announce(t("sidebar.section.moved", { name, position: order.indexOf(groupId) + 1, count: order.length }));
      requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-sidebar-group-row="${CSS.escape(groupId)}"]`)?.focus());
    };
    const placeOver = (event: DragEvent<HTMLElement>, groupId: string): RoomDropPlace | null => {
      const from = moving.from;
      if (!from || !event.dataTransfer.types.includes(ROOM_ROW_DRAG_TYPE) || !listOf(groupId)?.includes(from)) return null;
      const box = event.currentTarget.getBoundingClientRect();
      return roomDropPlace(event.clientY - box.top, box.height);
    };
    const row = (groupId: string): RowHandlers => ({
      draggable: true,
      onPointerDown: (event) => { moving.grabbed = onRoomRow(event.target, groupId) ? groupId : null; },
      onDragStart: (event) => {
        if (event.target !== event.currentTarget) return;
        if (!latest.current.enabled || moving.grabbed !== groupId || !listOf(groupId)) return event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData(ROOM_ROW_DRAG_TYPE, groupId);
        moving.from = groupId;
        setDragging(groupId);
      },
      onDragEnd: end,
      onDragOver: (event) => {
        const place = placeOver(event, groupId);
        if (!place) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = "move";
        setDrop((shown) => (shown?.groupId === groupId && shown.place === place ? shown : { groupId, place }));
      },
      onDrop: (event) => {
        const place = placeOver(event, groupId), from = moving.from, list = listOf(groupId);
        if (!place || !from || !list) return;
        event.preventDefault();
        event.stopPropagation();
        end();
        apply(from, planRoomDrop(list, from, groupId, place), false);
      },
      onKeyDown: (event) => {
        if (!(event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown"))) return;
        // a layout whose Alt+Up/Down changes bot leaves the keys to it (#8697)
        if (activeChords() !== "sagax") return;
        const list = listOf(groupId);
        if (!list || !onRoomRow(event.target, groupId)) return;
        event.preventDefault();
        apply(groupId, stepRoom(list, groupId, event.key === "ArrowUp" ? -1 : 1), true);
      },
    });
    controller.current = {
      row: (groupId) => rows.get(groupId) ?? rows.set(groupId, row(groupId)).get(groupId)!,
      listOf,
    };
  }
  const { row, listOf } = controller.current;

  return {
    list<T extends Pick<Group, "id">>(items: T[]): T[] {
      if (items.length > 1) latest.current.lists.push(items.map((item) => item.id));
      return items;
    },
    wrap(groupId: string, item: ReactElement): ReactElement {
      const on = latest.current.enabled && Boolean(listOf(groupId));
      const place = on && drop?.groupId === groupId ? drop.place : null;
      // The room's own control (the row button in Sidebar) owns the
      // data-sidebar-group-row identity: it is what carries aria-current for
      // the conversation on screen, what a click selects, and what a keyboard
      // move focuses back. Repeating the attribute on this wrapper would make
      // `querySelector` answer with the wrapper, a plain div that takes
      // neither the click nor the focus.
      return (
        <div
          key={groupId}
          className={cn(
            "relative flex flex-col [gap:inherit]",
            place === "before" && "before:absolute before:inset-x-2 before:top-0 before:h-0.5 before:rounded-full before:bg-accent",
            place === "after" && "after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-accent",
            on && dragging === groupId && "opacity-60",
          )}
          {...(on ? row(groupId) : {})}
        >
          {item}
        </div>
      );
    },
  };
}
