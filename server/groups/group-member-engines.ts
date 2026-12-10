import type { RoomMemberEngines } from "../../shared/room-member-engines.ts";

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
