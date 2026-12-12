import type { RoomMemberImageSupport } from "../../shared/room-member-engines.ts";

/** #7048: whether each member's engine opens pictures, by bot id, computed
 * server-side from the engine the member runs on. `engineOf` names the member's
 * engine id, `imagesOf` answers for one engine id; a member with no engine gets
 * no entry, so the composer keeps its own verdict for it. The engine id is read
 * here and never sent: only the boolean goes on the wire. */
export function groupMemberImageSupport(
  group: { memberIds: readonly string[] },
  engineOf: (id: string) => string | undefined,
  imagesOf: (instanceId: string) => boolean,
): RoomMemberImageSupport {
  const support: RoomMemberImageSupport = {};
  for (const id of group.memberIds) {
    const engine = engineOf(id);
    if (engine) support[id] = imagesOf(engine);
  }
  return support;
}
