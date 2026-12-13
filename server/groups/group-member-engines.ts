import type { RoomMemberImageSupport } from "../../shared/room-member-engines.ts";

/** #7048: whether each member of a room reads a picture, by bot id, computed
 * server-side. `readsOf` answers for one member with the shared picture test
 * (roomMemberReadsPictures, server/models/picture-engines.ts): the model the
 * member runs on, not its engine alone. A member with no engine gets no
 * entry, so the composer keeps its own verdict for it. The engine and the
 * model are read here and never sent: only the boolean goes on the wire. */
export function groupMemberImageSupport(
  group: { memberIds: readonly string[] },
  readsOf: (id: string) => boolean | undefined,
): RoomMemberImageSupport {
  const support: RoomMemberImageSupport = {};
  for (const id of group.memberIds) {
    const reads = readsOf(id);
    if (reads !== undefined) support[id] = reads;
  }
  return support;
}
