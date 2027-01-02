import { useState, type ReactNode } from "react";
import { ListFilter } from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { SidebarDensity } from "@/lib/sidebar-preferences";
import type { Bot, Group } from "@/state/store";
import { botShowsUnread } from "@/lib/bot-unread";
import { BOT_CHATS_SECTION_ID, PEOPLE_SECTION_ID, userSectionId } from "@/lib/sidebar-layout";
import { GENERAL_SECTION_ID } from "./helpers";
import type { useSidebarRoster } from "./useSidebarRoster";

// Use the roster after visibility and bot-thread preferences. A folded
// section can still have unread rows, a hidden section cannot.
function sidebarUnreadRows(roster: ReturnType<typeof useSidebarRoster>, hidden: readonly string[], places: boolean) {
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

export function useSidebarUnreadFilter({ roster, hidden, places, customizing, density, renderBot, renderGroup }: {
  roster: ReturnType<typeof useSidebarRoster>;
  hidden: readonly string[];
  places: boolean;
  customizing: boolean;
  density: SidebarDensity;
  renderBot: (bot: Bot) => ReactNode;
  renderGroup: (group: Group) => ReactNode;
}) {
  const [unreadOnly, setUnreadOnly] = useState(false);
  const unreadRows = sidebarUnreadRows(roster, hidden, places);
  const count = unreadRows.bots.length + unreadRows.groups.length;
  const showFilter = count > 0 && !hidden.includes("unreadFilter");
  const filtering = unreadOnly && showFilter && !customizing;
  if (unreadOnly && !filtering) setUnreadOnly(false);
  const filterLabel = t("ui.customize.item.unreadFilter");
  const unreadFilter = showFilter ? (
    <button type="button" data-sidebar-unread-filter={count} aria-pressed={filtering}
      title={filtering ? t("sidebar.places.showAll") : filterLabel}
      onClick={() => setUnreadOnly(!filtering)}
      className={cn("my-1 flex min-h-9 w-full items-center justify-center gap-2 rounded-lg text-sm font-medium text-sidebar-ink hover:bg-sidebar-hover focus-visible:ring-2 focus-visible:ring-focus",
        density !== "icons" && "px-2", filtering && "bg-sidebar-selected")}>
      <ListFilter size={16} aria-hidden="true" />
      <span className={density === "icons" ? "sr-only" : "flex-1 truncate text-start"}>{filterLabel}</span>
      <span className="text-xs tabular-nums">{count}</span>
    </button>
  ) : null;
  const filteredRows = filtering ? <>
    {unreadFilter}
    {unreadRows.bots.map(renderBot)}
    {unreadRows.groups.map(renderGroup)}
  </> : null;
  return { unreadFilter, filteredRows };
}
