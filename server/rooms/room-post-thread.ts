import type { InternalRoomsStore } from "../routes/internal-rooms-types.ts";

// Keep the person's current conversation unless it was archived. A new
// thread would lose the source's confinement, so confined posts stay put.
// The bot whose post opens the thread is recorded on it (openedByBotId):
// only that bot may rename the thread later (roomThreadRenameRefusal).
export function roomPostThread(
  store: Pick<InternalRoomsStore, "activeGroupTask" | "createGroupTask">,
  room: { id: string },
  confined: boolean,
  openedByBotId?: string,
): string | undefined {
  if (confined) return undefined;
  const activate = Boolean(store.activeGroupTask(room.id)?.archivedAt);
  return store.createGroupTask(room.id, undefined, activate, undefined, openedByBotId)?.threadId;
}

// Refs #9790: who may rename a room thread. The bot that opened it keeps its
// name there while it is still a member of the room; every other bot is
// refused, and a thread with no record of an opener (one the person opened)
// is nobody's to rename from a room. The person renames in the room itself.
export function roomThreadRenameRefusal(
  task: { openedByBotId?: string } | null | undefined,
  botId: string,
  memberIds: readonly string[],
): { status: number; error: string } | null {
  if (!task || !memberIds.includes(botId)) {
    return { status: 404, error: "this room thread is gone, or you are no longer in its room" };
  }
  if (task.openedByBotId !== botId) {
    return { status: 403, error: "only the bot that opened a room thread may rename it" };
  }
  return null;
}