// The room thread a post_to_room message lands in: the room's current thread, unless the person archived it
// (upstream #8650).

interface RoomPostStore {
  activeGroupTask(groupId: string): { archivedAt?: number } | null | undefined;
  createGroupTask(groupId: string): { threadId: string } | null | undefined;
  titleGroupTaskFromFirstMessage(groupId: string, text: string, threadId?: string): unknown;
}

/**
 * Archiving a thread hides it but leaves it the room's current one, so a post there was hidden too.
 * An archived current thread gets a fresh current thread, titled from the post, as the person's "New thread" would.
 * A room with no threads of its own (a direct conversation of two bots) keeps its one thread.
 */
export function roomPostThread(store: RoomPostStore, room: { id: string; threadId: string }, message: string): string {
  if (!store.activeGroupTask(room.id)?.archivedAt) return room.threadId;
  const task = store.createGroupTask(room.id);
  if (!task) return room.threadId;
  store.titleGroupTaskFromFirstMessage(room.id, message, task.threadId);
  return task.threadId;
}
