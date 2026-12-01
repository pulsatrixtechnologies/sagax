// Why a room hand-off sits in the queue was a generic line: "waiting for that teammate to be free". The room knows
// better, and so does the queue's own speaker map: name the member whose turn holds it, in this room or in the other
// room it is speaking in (upstream #7810). A room reservation with no turn behind it is not enough, and the caller's
// generic line still covers everything else. The line goes into the requesting bot's prompt, which answers in the
// conversation the request came from: another room is named only when everyone who reads that conversation, now or
// later, sees it (the one guard a queued card's thread passes too, index-leaves/queuedBehindPerson.ts sourceSees),
// else it stays "another room".

/** A queued node, as the reason reads it: where it waits, for whom, and the request it came from. */
export interface QueuedRoomNode {
  groupId?: string;
  botId: string;
  threadId: string;
  parentId?: string;
}

/** What the queue can see of a room and the turns holding it. */
export interface RoomQueuedReasonDeps {
  group(groupId: string): { id: string; name: string; threadId: string } | undefined;
  /** The room a thread belongs to, its own thread or one of its task threads. */
  roomOfThread(threadId: string): { id: string; name: string } | undefined;
  speaker(threadId: string): { botId: string; name: string } | undefined;
  speakers(): Iterable<[string, { botId: string; name: string }]>;
  /** Whether everyone behind the node's request may see that room, where its teammate speaks in `threadId`. */
  roomVisible(room: { id: string }, threadId: string, speaker: { botId: string }): boolean;
}

/** The live store and speaker map, as `roomReasonFor` reads them. */
export interface RoomReasonSource {
  group(groupId: string): { id: string; name: string; threadId: string } | undefined;
  groupByThread(threadId: string): { id: string; name: string } | undefined;
  speakers: ReadonlyMap<string, { botId: string; name: string }>;
  /** The people behind this node's request may see this place (index-leaves/queuedBehindPerson.ts sourceSees). */
  sees(node: QueuedRoomNode, place: { groupId: string; threadId: string; botId: string }): boolean;
}

/** The `roomReason` of the queued-status line, over a store and the server's room speakers. */
export function roomReasonFor(source: RoomReasonSource): (node: QueuedRoomNode) => string | undefined {
  return (node) => roomQueuedReason(node, {
    group: (id) => source.group(id),
    roomOfThread: (id) => source.groupByThread(id),
    speaker: (id) => source.speakers.get(id),
    speakers: () => source.speakers,
    roomVisible: (room, threadId, speaker) => source.sees(node, { groupId: room.id, threadId, botId: speaker.botId }),
  });
}

/** A busy room node is held either by a speaker in its own thread, or by its own teammate speaking somewhere else. Name
 * that holder; a room reservation with no turn behind it is not enough, and the caller's generic line covers the rest. */
export function roomQueuedReason(node: QueuedRoomNode, deps: RoomQueuedReasonDeps): string | undefined {
  if (!node.groupId) return undefined;
  const group = deps.group(node.groupId);
  if (!group) return undefined;
  const here = deps.speaker(node.threadId);
  if (here) return `waiting for ${here.name} to finish its turn in this room`;
  for (const [threadId, speaker] of deps.speakers()) {
    if (speaker.botId !== node.botId) continue;
    const room = deps.roomOfThread(threadId);
    // A turn in a thread no room owns (its room gone meanwhile) is neither this room's nor a room to name.
    if (!room) return `waiting for ${speaker.name} to finish its turn in another conversation`;
    if (room.id === group.id) return `waiting for ${speaker.name} to finish its turn in this room`;
    return deps.roomVisible(room, threadId, speaker)
      ? `waiting for ${speaker.name} to finish its turn in the room ${JSON.stringify(room.name)}`
      : `waiting for ${speaker.name} to finish its turn in another room`;
  }
  return undefined;
}
