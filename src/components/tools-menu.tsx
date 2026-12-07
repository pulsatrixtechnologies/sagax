// The account menu's Tools (src/components/SidebarProfileMenu.tsx; its rules
// in src/lib/account-menu.ts): Routines, Memory, Team map, Remote sessions
// and Achievements, each where it applies. While My profile is on (#6129,
// src/lib/feature-flags.ts profilePageEnabled) the menu shows one My profile
// row in Tools' place instead, keeping the tour's anchor, and the profile
// lists these same pages: one list, read by both.
import { AppWindow, Brain, CalendarDays, Monitor as MonitorIcon, Network, Trophy, UserRound, Wrench } from "lucide-react";

import { t } from "@/lib/i18n";
import type { SidebarMenuItem, SidebarSubmenuEntry } from "./SidebarPopoverMenu";

export interface ToolsHandlers {
  onAutomations: () => void;
  onMemory: () => void;
  onTeamMap: () => void;
  onRemoteSessions: () => void;
  onAchievements: () => void;
  /** Published pages: the person's pages and the samples, a full page */
  onPages: () => void;
}

export interface ToolsInput {
  achievementsLabel: string | null;
  automationsActive: boolean;
  /** Tools > Memory page is open */
  memoryActive?: boolean;
  /** Team map is the page on screen */
  teamMapActive?: boolean;
  /** false in the remote client (it has no Team map): no Team map row. */
  teamMap?: boolean;
  remoteSessionsActive: boolean;
  /** false on a solo server (no Perspicax organization): no remote sessions row. */
  remoteSessions?: boolean;
  /** My profile is on: its one row in Tools' place. `active` while one of
   * its views is on screen. */
  myProfile?: { active: boolean; onOpen: () => void } | null;
  /** Published pages is the page on screen */
  pagesActive?: boolean;
  handlers: ToolsHandlers;
}

/** The account menu's own entry for Published pages (activeView "pages",
 * src/components/PublishedPagesPage.tsx), just above Help. Its label is the
 * name the product already gives that surface. */
export function pagesMenuItem(input: Pick<ToolsInput, "pagesActive" | "handlers">): SidebarMenuItem {
  return {
    key: "pages",
    label: t("settings.section.pages"),
    icon: <AppWindow size={18} />,
    active: input.pagesActive === true,
    onSelect: input.handlers.onPages,
  };
}

/** The Tools pages, in order. Each row keeps the place it had on the top level. */
export function toolsEntries(input: ToolsInput): SidebarSubmenuEntry[] {
  return [
    {
      key: "routines",
      tourId: "nav-automations",
      label: t("sidebar.nav.automations"),
      icon: <CalendarDays size={18} />,
      active: input.automationsActive,
      onSelect: input.handlers.onAutomations,
    },
    {
      key: "memory",
      label: t("sidebar.nav.memory"),
      icon: <Brain size={18} />,
      active: input.memoryActive === true,
      onSelect: input.handlers.onMemory,
    },
    ...(input.teamMap !== false
      ? [{
          key: "team-map",
          label: t("sidebar.nav.teamMap"),
          icon: <Network size={18} />,
          active: input.teamMapActive === true,
          onSelect: input.handlers.onTeamMap,
        }]
      : []),
    // Remote sessions need Perspicax: not offered on a solo server.
    ...(input.remoteSessions !== false
      ? [{
          key: "remote-sessions",
          label: t("remoteSessionsAdmin.title"),
          icon: <MonitorIcon size={18} />,
          active: input.remoteSessionsActive,
          onSelect: input.handlers.onRemoteSessions,
        }]
      : []),
    ...(input.achievementsLabel
      ? [{
          key: "achievements",
          label: input.achievementsLabel,
          icon: <Trophy size={18} />,
          onSelect: input.handlers.onAchievements,
        }]
      : []),
  ];
}

/** The account menu's row for the Tools pages: Tools › with each page, or,
 * while My profile is on, the one My profile row in the same place, carrying
 * the tour's anchor (the guided tour points at Routines there today). An
 * empty list (every row hidden) leaves Tools out of the menu. */
export function toolsMenuItem(input: ToolsInput): SidebarMenuItem | null {
  if (input.myProfile) {
    return {
      key: "my-profile",
      tourId: "nav-automations",
      label: t("myProfile.title"),
      icon: <UserRound size={18} />,
      active: input.myProfile.active,
      onSelect: input.myProfile.onOpen,
    };
  }
  const tools = toolsEntries(input);
  return tools.length > 0 ? {
    key: "tools",
    label: t("sidebar.account.tools"),
    icon: <Wrench size={18} />,
    active: tools.some((entry) => entry.active),
    submenu: tools,
    onSelect: () => {},
  } : null;
}
