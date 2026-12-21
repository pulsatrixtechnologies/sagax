import type { InternalRoomsStore } from "../routes/internal-rooms-types.ts";

// Keep the person's current conversation unless it was archived. A new
// thread would lose the source's confinement, so confined posts stay put.
export function roomPostThread(
  store: Pick<InternalRoomsStore, "activeGroupTask" | "createGroupTask">,
  room: { id: string },
  confined: boolean,
): string | undefined {
  if (confined) return undefined;
  const activate = Boolean(store.activeGroupTask(room.id)?.archivedAt);
  return store.createGroupTask(room.id, undefined, activate)?.threadId;
}
