import type { RoomMemberEngines, RoomMemberImageSupport } from "../../shared/room-member-engines.ts";

/** #7048: the engine each member of a room runs on, by bot id (shared/room-member-engines.ts). */
export function groupMemberEngines(
  store: { bot(id: string): { modelSelection?: { instanceId?: string | null } | null } | undefined },
  group: { memberIds: readonly string[] }
): RoomMemberEngines {
  const engines: RoomMemberEngines = {};
  for (const id of group.memberIds) {
    const engine = store.bot(id)?.modelSelection?.instanceId;
    if (engine) engines[id] = engine;
  }
  return engines;
}

/** #7048: whether each member's engine opens pictures, by bot id, computed
 * server-side. `imagesOf` answers for one engine id; a member with no engine
 * gets no entry, so the composer keeps its own verdict for it. */
export function groupMemberImageSupport(
  group: { memberIds: readonly string[] },
  engines: RoomMemberEngines,
  imagesOf: (instanceId: string) => boolean,
): RoomMemberImageSupport {
  const support: RoomMemberImageSupport = {};
  for (const id of group.memberIds) {
    const engine = engines[id];
    if (engine) support[id] = imagesOf(engine);
  }
  return support;
}
