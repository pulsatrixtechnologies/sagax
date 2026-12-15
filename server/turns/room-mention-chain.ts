import { canAccessBot, type RosterMember } from "../peers/peer-roster.ts";
import type { GroupDefaultResponder } from "../../shared/wire.ts";

type Responders = <T extends { id: string; name: string; hidden?: boolean }>(
  text: string,
  members: T[],
  defaultResponder: GroupDefaultResponder,
  writerOwns?: (member: T) => boolean,
) => T[];

/** The room members a bot's reply summons with its @mentions (one hop).
 * A bot never starts a turn of another person's bot (#3263): a member the
 * speaker cannot access is skipped, even in a room that holds bots of two
 * people. Only the person check applies here, never the speaker's peer list.
 * A mention written by a person goes through roomResponders directly. */
export function chainedMentionResponders<T extends RosterMember>(
  replyText: string,
  members: T[],
  speaker: RosterMember,
  roomResponders: Responders,
): T[] {
  // A department it tags is its own person's team (the writer is the speaker's owner).
  const own = (next: T) => canAccessBot(speaker, next);
  return roomResponders(replyText, members, { kind: "mentions" }, own).filter(own);
}
