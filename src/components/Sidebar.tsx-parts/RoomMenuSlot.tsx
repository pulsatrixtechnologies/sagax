// The sidebar's slot for a named team's context menu (moved out of Sidebar.tsx).
import type { RefObject } from "react";

import type { useSidebarBotActions } from "./useSidebarBotActions";
import { RoomContextMenu } from "./RoomContextMenu";

/** A named team's context menu: add bots, rename, share the whole team, delete. */
export function RoomMenuSlot({
  actions,
  sidebarRef,
}: {
  actions: ReturnType<typeof useSidebarBotActions>;
  sidebarRef: RefObject<HTMLElement | null>;
}) {
  return (
    <RoomContextMenu
      menu={actions.roomMenu}
      onClose={() => actions.setRoomMenu(null)}
      onMoveToSection={(groupId) => {
        if (!actions.roomMenu) return;
        actions.setRoomSectionPicker({ groupId, x: actions.roomMenu.x, y: actions.roomMenu.y });
      }}
      onDelete={(groupId) => {
        sidebarRef.current?.focus();
        actions.setDeletingRoomId(groupId);
      }}
      onLeave={(groupId) => {
        sidebarRef.current?.focus();
        actions.setLeavingRoomId(groupId);
      }}
    />
  );
}
