/** roomSpeakers (upstream #7886): the stale room-speaker sweep (server/host/room-speaker.ts) over the server's own
 * maps, the ones the idle-thread guard reads. A room freed by the sweep is handed to whoever still holds it, and what
 * it was holding drains: on every drain of queued sends, and every fifteen seconds on the coordinator's tick. */
import { createRoomSpeakerSweep } from "../host/room-speaker.ts";

export type Host = Record<string, any>;

/** How often the coordinator's tick sweeps; a drain of queued sends sweeps whenever it runs. */
export const ROOM_SPEAKER_SWEEP_MS = 15_000;

export function createRoomSpeakers(getHost: () => Host) {
  let sweep: ReturnType<typeof createRoomSpeakerSweep> | undefined;
  let sweptAt = 0;
  const built = () => sweep ??= createRoomSpeakerSweep({
    speakers: getHost().groupSpeakers,
    engine: (threadId) => getHost().runningTurnEngines.has(threadId),
    liveTurn: (threadId) => getHost().liveTurnByThread.has(threadId),
    settling: (threadId) => getHost().settlingResourceOwners.has(threadId),
    operation: (threadId) => {
      const room = getHost().store.groupByThread(threadId);
      const operations: Iterable<{ cancelled?: boolean; threadId: string }> = (room && getHost().groupTurnOperations.get(room.id)) ?? [];
      return [...operations].some((op) => !op.cancelled && op.threadId === threadId);
    },
    botBusy: (botId) => Boolean(getHost().store.bot(botId)?.busy),
    now: Date.now,
    groupByThread: (threadId) => getHost().store.groupByThread(threadId),
    activeSpeaker: (groupId) => getHost().activeGroupSpeaker(groupId),
    forget: (threadId, groupId, speaker, remaining) => {
      getHost().store.patchGroup(groupId, { busyBotId: remaining?.botId ?? null, unread: true });
      console.warn(`rooms: dropped a stale speaker (${speaker.name}) on ${threadId}${remaining ? `; ${remaining.name} still holds the room` : ""}`);
    },
  });
  return {
    /** Drops every speaker no live turn holds; how many went. */
    forgetStale: (): number => built().forgetStale(),
    /** The coordinator's tick: at most every ROOM_SPEAKER_SWEEP_MS, and a freed room's sends and channel messages drain. */
    tick(now = Date.now()): void {
      if (now - sweptAt < ROOM_SPEAKER_SWEEP_MS) return;
      sweptAt = now;
      if (built().forgetStale() > 0) { getHost().drainQueuedSends(); getHost().drainQueuedChannelSends(); }
    },
  };
}
