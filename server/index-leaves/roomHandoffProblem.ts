// @ts-nocheck
/** roomHandoffProblem (#1388). Pure move from server/index.ts. */
import { archivedAgent, canAccessBot, coordinatorSupervises, sameOwnerBots, peerAllowed, peerInScope } from "../peers/peer-roster.ts";
import { ROUTE_REFUSAL } from "../../shared/route-refusals.ts";
export type Host = Record<string, any>;

type Place = Pick<HandoffView, "groupId" | "threadId" | "botId">;

/** What ends a place for every row in it, its own bot's turn included: the
 * bot, the place's task. An archived temporary agent is gone for every
 * route (#897). */
function placeEnded(host: Host, node: Place): string | undefined {
  const group = node.groupId ? host.store.group(node.groupId) : undefined;
  const bot = host.store.bot(node.botId);
  if (!bot || bot.hidden || archivedAgent(bot)) return ROUTE_REFUSAL.botGone;
  if (node.groupId && (!group || group.dm || !host.store.groupTaskByThread(group.id, node.threadId))) return ROUTE_REFUSAL.roomTaskGone;
  if (!node.groupId && !host.store.taskByThread(bot.id, node.threadId)) return ROUTE_REFUSAL.botTaskGone;
  return undefined;
}

/** A bot's own turn in its place (a root of the runtime: a person, a
 * routine or a restart asked it, never another bot) answers to the place
 * only: the bot, the task, its seat in the room. The rules below judge work
 * one bot hands another; a person asking their bot in a room people built
 * together, with another person's bot in it, hands nothing to anyone
 * (M-20261207-060). */
export function createRoomRootProblem(getHost: () => Host): (node: Place) => string | undefined {
  return (node) => {
    const host = getHost();
    const ended = placeEnded(host, node);
    if (ended || !node.groupId) return ended;
    return host.store.group(node.groupId)?.memberIds.includes(node.botId) ? undefined : ROUTE_REFUSAL.seatGone;
  };
}

export function createRoomHandoffProblem(getHost: () => Host): any {
function roomHandoffProblem(node: Place & Partial<Pick<HandoffView, "kind">>, parent?: Place): string | undefined {
  const host = getHost();
  const ended = placeEnded(host, node);
  if (ended) return ended;
  const group = node.groupId ? host.store.group(node.groupId) : undefined;
  const bot = host.store.bot(node.botId);
  // A confidential thread takes no part in teammate work: nothing of it goes
  // to another conversation, nothing of another lands in it
  // (docs/confidential-threads.md).
  if (parent && parent.threadId !== node.threadId && (host.store.isConfidentialThread(node.threadId) || host.store.isConfidentialThread(parent.threadId))) {
    return ROUTE_REFUSAL.confidential;
  }
  if (group && !group.memberIds.includes(bot.id)) return ROUTE_REFUSAL.seatGone;
  // Every reader matters, including members not addressed to speak. The
  // recipient must be allowed to read its destination; the sender's grant
  // cannot silently give a specialist access to another team's transcript.
  // #1098 (2026-10-27): a room whose bots are all one person's has no
  // section boundary inside it; the person put their own bots together.
  const outsideSection = (room: GroupRecord, speaker: BotRecord) => !host.oneOwnerRoom(room, speaker) && room.memberIds.some(id => {
    const member = host.store.bot(id);
    return member && !canAccessBot(speaker, member) && !coordinatorSupervises(member, speaker, host.resolveManagedNameFor(member));
  });
  if (group && outsideSection(group, bot)) return ROUTE_REFUSAL.otherPersonRoom;
  if (parent) {
    const from = host.store.bot(parent.botId);
    const source = parent.groupId ? host.store.group(parent.groupId) : undefined;
    if (!from || from.hidden || (parent.groupId ? !source || !source.memberIds.includes(from.id) || !host.store.groupTaskByThread(source.id, parent.threadId) : !host.store.taskByThread(from.id, parent.threadId))) return ROUTE_REFUSAL.sourceGone;
    // A specialist may address its supervisor in their shared conversation;
    // supervision alone never grants a direct chat or another room's access.
    const sharedSupervisor = source && group && source.id === group.id && parent.threadId === node.threadId && coordinatorSupervises(bot, from, host.resolveManagedNameFor(bot));
    // Room work between two bots of one person, in rooms that hold only
    // that person's bots, crosses no section boundary (#1098).
    const ownRooms = Boolean(source || group) && sameOwnerBots(from, bot) && (!source || host.oneOwnerRoom(source, from)) && (!group || host.oneOwnerRoom(group, bot));
    if ((!canAccessBot(from, bot) && !sharedSupervisor && !ownRooms) || (source && outsideSection(source, from))) return ROUTE_REFUSAL.otherPersonBot;
    if (source && group && source.id === group.id && parent.threadId !== node.threadId) return ROUTE_REFUSAL.sameRoomThread;
    if (!peerAllowed(from, bot)) return ROUTE_REFUSAL.notPeer;
    // A room the sender sits in keeps its own rule: people chose its
    // members, and the checks above already keep two people's bots apart
    // in it (2026-11-09, docs/code/peers.md). Anywhere else (another bot's
    // direct thread, a room the sender is not in) the organization scope
    // applies, to every reader of the destination (server/peers/peer-scope.ts).
    if (!group?.memberIds.includes(from.id)) {
      const readers = group ? group.memberIds.map(id => host.store.bot(id)).filter((member): member is BotRecord => Boolean(member)) : [bot];
      if (readers.some(member => !peerInScope(from, member))) return ROUTE_REFUSAL.outOfScope;
    }
  }
}
  return roomHandoffProblem;
}
