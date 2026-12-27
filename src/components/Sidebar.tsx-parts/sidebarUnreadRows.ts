import { botShowsUnread } from "@/lib/bot-unread";
import { BOT_CHATS_SECTION_ID, PEOPLE_SECTION_ID, userSectionId } from "@/lib/sidebar-layout";
import { GENERAL_SECTION_ID } from "./helpers";
import type { useSidebarRoster } from "./useSidebarRoster";

// Use the roster after visibility and bot-thread preferences. A folded
// section can still have unread rows, a hidden section cannot.
export function sidebarUnreadRows(roster: ReturnType<typeof useSidebarRoster>, hidden: readonly string[], places: boolean) {
  const visible = (id: string) => !hidden.includes(id);
  const section = (name?: string) => name ? userSectionId(name) : GENERAL_SECTION_ID;
  const bots = roster.matchingBots.filter(bot => {
    if (!botShowsUnread(bot)) return false;
    if (roster.inTopGrid(bot)) return visible(places ? "placesPinned" : "pinnedTiles");
    return places || roster.builtInBots.includes(bot) || visible(section(bot.section));
  });
  const groups = [
    ...roster.sectionedRooms.filter(room => places || visible(section(room.section))),
    ...(places || visible(GENERAL_SECTION_ID) ? roster.unsectionedRooms : []),
    ...(places || visible(PEOPLE_SECTION_ID) ? roster.peopleDms : []),
    ...(places || visible(BOT_CHATS_SECTION_ID) ? roster.botChats : []),
  ].filter(group => group.unread);
  return { bots, groups };
}
