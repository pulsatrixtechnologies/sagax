// Refs #5722: a team is a bot's sidebar section (`section`), one person's
// (#2045). The room composer's "@" list offers the viewer's own teams that
// have bots in this room, and the tag writes that section name, which the
// room already routes to exactly those bots
// (`shared/mention-boundary.ts` `withDepartmentMembers`, the way @all tags
// everyone).
import type { Bot } from "@/state/store";

export type RoomTeam = { name: string; count: number };

/** The viewer's own teams with at least one visible bot in this room, in
 * order of first appearance, each with its count of visible bots. */
export function roomMentionTeams<T extends Pick<Bot, "name" | "section" | "hidden">>(members: readonly T[], viewerOwns: (member: T) => boolean): RoomTeam[] {
  const teams = new Map<string, number>();
  for (const member of members) {
    if (member.hidden || !viewerOwns(member)) continue;
    const name = member.section?.trim();
    if (!name) continue;
    teams.set(name, (teams.get(name) ?? 0) + 1);
  }
  return [...teams].map(([name, count]) => ({ name, count }));
}