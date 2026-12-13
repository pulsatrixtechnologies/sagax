// @ts-nocheck
/** publicGroupState (#1388). Pure move from server/index.ts. */
import { groupMemberImageSupport } from "../groups/group-member-engines.ts";
import { groupOwnerId } from "../groups/group-ownership.ts";
import { roomMemberReadsPictures } from "../models/picture-engines.ts";
export type Host = Record<string, any>;

export function createPublicGroupState(getHost: () => Host): any {
function publicGroupState(record: GroupRecord): WireGroup {
  const host = getHost();
  // The organization library's part hashes and the person-thread migration
  // marker stay server-side.
  const { installedPackage: _installedPackage, personThreads: _personThreads, archivedAt: _archivedAt, ...group } = record;
  let usage: WireGroup["usage"];
  try { usage = host.groupUsageReader.forThread(group.threadId); } catch { /* accounting must not block chat */ }
  // A member's node parked on the person's cards holds nothing and is not
  // working: the room keeps taking messages while that member waits.
  const openHandoffs = host.coordinator.active().filter(n => n.groupId === group.id && !host.ENDED.has(n.status) && !(n.status === "waiting" && n.cards?.length));
  // A task works while a turn runs in it or its hand-offs are still out: its
  // composer locks on this, so another task stays free to talk in.
  const tasks = host.store.groupTasks(record.id).map((task) => {
    const working = host.groupThreadIsWorking(record.id, task.threadId) || openHandoffs.some(n => n.threadId === task.threadId);
    const speaker = host.groupSpeakers.get(task.threadId);
    return {
      ...task,
      working,
      busyBotId: speaker?.botId ?? null
    };
  });
  const currentSpeaker = host.groupSpeakers.get(group.threadId);
  const activeWorking = host.groupThreadIsWorking(record.id, group.threadId);
  // Organization server: who owns the group's settings (null: its admins).
  const owner = host.IDENTITY.kind === "perspicax" && !group.dm ? { ownerId: groupOwnerId(group) } : {};
  return {
    ...group, ...owner,
    // M-20261207-033: always named, so a picture removed here leaves every client
    avatarUrl: record.avatarUrl ?? null,
    tasks: record.dm ? undefined : tasks,
    // Always present so a client can tell "back to the group default"
    // apart from a partial patch that did not mention the field.
    turnTimeoutMinutes: record.turnTimeoutMinutes ?? null,
    usage: usage ?? null,
    memberContext: host.roomMemberContexts.forThread(group.threadId) ?? null,
    busyBotId: currentSpeaker?.botId ?? (activeWorking ? record.busyBotId : null),
    // The open thread's speaker started its own turn; record.turnStartedAt
    // follows whichever thread's member claimed last.
    ...(currentSpeaker?.since ? { turnStartedAt: currentSpeaker.since } : {}),
    // The room works while any of its tasks does, a background goal's too:
    // the sidebar, a call and Stop read this.
    working: host.groupIsWorking(record) || openHandoffs.length > 0,
    memberProfiles: host.groupMemberProfiles(group),
    // #7048: whether each member reads a picture, computed from the model
    // the member runs on with the shared picture test, so a person who does
    // not own it can be told whether the bot that answers her paste can open
    // one. Only the boolean goes on the wire, never the owner's engine id.
    memberImageSupport: groupMemberImageSupport(
      group,
      (id) => roomMemberReadsPictures(host.registry, host.store.bot(id), typeof host.autoCatalogLookup === "function" ? host.autoCatalogLookup : undefined),
    )
  };
}
  return publicGroupState;
}
