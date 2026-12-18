// A room's and a colleague conversation's thread row actions, the ones
// SidebarThreadRow takes. The room's own thread list (GroupThreadList), the
// colleague's (PersonThreadList) and the lists across owners (a layout's
// recents and Pinned, RecentThreads.tsx) all use them, so a row does the
// same thing in each list, as a bot's does (useBotThreadRowActions).
import { useMemo, useRef, type RefObject } from "react";
import { navigate } from "@/lib/view-transitions";
import type { Action, Group, GroupTaskUpdatePatch } from "@/state/store";
import { useStoreDispatch } from "@/state/store-selector";

type Row = { threadId: string };

/** Open, rename and delete, the same for both kinds; they read the
 * conversation as it is when used. */
function conversationRowActions(dispatch: (action: Action) => void, groupId: string, latest: RefObject<Group>) {
  return {
    onSelect: (task: Row) => navigate(() => {
      if (task.threadId !== latest.current.threadId) dispatch({ type: "switchGroupTask", groupId, threadId: task.threadId });
      else dispatch({ type: "select", id: groupId });
    }),
    onRename: (task: Row, title: string) => dispatch({ type: "renameGroupTask", groupId, threadId: task.threadId, title }),
    onDelete: (task: Row) => dispatch({ type: "deleteGroupTask", groupId, threadId: task.threadId }),
  };
}

function useLatest(group: Group) {
  const latest = useRef(group);
  latest.current = group;
  return latest;
}

/** A room's threads: open, rename, delete and the room's own pin. */
export function useRoomThreadRowActions(group: Group) {
  const dispatch = useStoreDispatch();
  const latest = useLatest(group);
  const groupId = group.id;
  return useMemo(() => ({
    ...conversationRowActions(dispatch, groupId, latest),
    onPin: (task: Row & { title: string }, pinned: boolean) => dispatch({ type: "pinGroupTask", groupId, threadId: task.threadId, pinned, title: task.title }),
  }), [groupId, dispatch, latest]);
}

/** A colleague conversation's threads (server/people/people-dms.ts): also
 * filed, archived, paused, closed and reopened, as a bot's are. */
export function usePersonThreadRowActions(group: Group) {
  const dispatch = useStoreDispatch();
  const latest = useLatest(group);
  const groupId = group.id;
  return useMemo(() => {
    const patch = (task: Row, change: GroupTaskUpdatePatch) => dispatch({ type: "updateGroupTask", groupId, threadId: task.threadId, patch: change });
    return {
      ...conversationRowActions(dispatch, groupId, latest),
      onMove: (task: Row, projectId: string | null) => patch(task, { projectId }),
      onArchive: (task: Row, archivedAt: number | null) => patch(task, { archivedAt }),
      onPin: (task: Row, pinned: boolean) => patch(task, { pinned }),
      onSnooze: (task: Row, snoozedUntil: number | null) => patch(task, { snoozedUntil }),
      // Close and reopen go through the thread's own patch (the server's
      // `closed` field, #8082); onSettled keeps the menu row turning.
      onClosed: (task: Row, closed: boolean, onSettled: (ok: boolean) => void) => dispatch({ type: "updateGroupTask", groupId, threadId: task.threadId, patch: { closed }, onSettled }),
    };
  }, [groupId, dispatch, latest]);
}

/** The conversation's own set, by its kind: a list across owners holds both. */
export function useGroupThreadRowActions(group: Group) {
  const room = useRoomThreadRowActions(group);
  const person = usePersonThreadRowActions(group);
  return group.peopleDm ? person : room;
}
