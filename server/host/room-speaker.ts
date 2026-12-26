// A room's speaker entry says who is talking, and the room follows that entry: its busy flag, the messages queued
// behind the turn, and the responder a hand-off names. So an entry left behind by a turn that died holds the room
// with nothing running on it (upstream #7886). The sweep below drops those entries, asking the same questions an idle
// thread answers: is this turn's engine up, is a turn still followed live, is one still settling, does queued work
// still own the thread, is the bot busy elsewhere. This tree keeps who speaks a room, and what holds one of its
// threads, in server/index-leaves, so the sweep is what lands here; the claim of a member's turn records the entry
// with its start (server/turns/group-member-turn-launch-tools.ts).

/** A room's speaker entry, kept while its turn still holds the room. */
export interface RoomSpeaker {
  botId: string;
  name: string;
  color: string;
  since?: number;
  /** #10557: the engine and model this turn runs (Auto's pick, the person's own default). */
  selection?: { instanceId: string; model: string };
}

/** Long enough for setup to reach the engine, short enough that a dead turn does not strand the room. */
export const ROOM_SPEAKER_GRACE_MS = 10_000;

export interface SpeakerLiveness {
  /** The engine process this turn is running on. */
  engine(threadId: string): boolean;
  /** A turn the harness is still following live. */
  liveTurn(threadId: string): boolean;
  /** A turn that has ended but whose state is still settling. */
  settling(threadId: string): boolean;
  /** Queued work this room thread still owns. */
  operation(threadId: string): boolean;
  botBusy(botId: string): boolean;
  now(): number;
  graceMs?: number;
}

/** The speakers with no live turn, removed from `speakers` before `forget` is called for each. An entry with no
 * recorded start is kept: nothing here can tell a turn still setting up from one that never came. */
export function forgetStaleSpeakers(
  speakers: Map<string, RoomSpeaker>,
  live: SpeakerLiveness & { forget(threadId: string, speaker: RoomSpeaker): void },
): Array<{ threadId: string; speaker: RoomSpeaker }> {
  const forgotten: Array<{ threadId: string; speaker: RoomSpeaker }> = [];
  for (const [threadId, speaker] of speakers) {
    const alive = live.engine(threadId) || live.liveTurn(threadId) || live.settling(threadId) || live.operation(threadId) || live.botBusy(speaker.botId)
      || speaker.since === undefined || live.now() - speaker.since < (live.graceMs ?? ROOM_SPEAKER_GRACE_MS);
    if (alive) continue;
    speakers.delete(threadId);
    forgotten.push({ threadId, speaker });
    live.forget(threadId, speaker);
  }
  return forgotten;
}

/** What the sweep needs beyond the speakers: the room a thread belongs to, and whoever holds a room once an entry is
 * gone (this tree answers that in server/index-leaves/activeGroupSpeaker.ts). */
export interface RoomSpeakerSweepDeps extends SpeakerLiveness {
  speakers: Map<string, RoomSpeaker>;
  /** The room that owns this thread, if any. */
  groupByThread(threadId: string): { id: string } | undefined;
  /** The room's speaker now, with the dropped entry already off the map. */
  activeSpeaker(groupId: string): RoomSpeaker | undefined;
  /** After an entry is removed: the room it held, and whoever still holds it. */
  forget(threadId: string, groupId: string, speaker: RoomSpeaker, remaining: RoomSpeaker | undefined): void;
}

/** The room sweep: drops every speaker with no live turn behind it and says which rooms came free, so the caller can
 * drain what waited on them. */
export function createRoomSpeakerSweep(deps: RoomSpeakerSweepDeps): { forgetStale(): number } {
  return {
    forgetStale: () => forgetStaleSpeakers(deps.speakers, {
      engine: deps.engine,
      liveTurn: deps.liveTurn,
      settling: deps.settling,
      operation: deps.operation,
      botBusy: deps.botBusy,
      now: deps.now,
      ...(deps.graceMs === undefined ? {} : { graceMs: deps.graceMs }),
      forget: (threadId, speaker) => {
        const group = deps.groupByThread(threadId);
        // An entry for a thread no room owns is a leftover of its own: drop it quietly, and never name a room for it.
        if (group) deps.forget(threadId, group.id, speaker, deps.activeSpeaker(group.id));
      },
    }).length,
  };
}
