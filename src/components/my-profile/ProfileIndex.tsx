// My profile's first view until its page lands (lot L5, MyProfilePage): the
// list of its views, so every Tools page stays one click away while the
// switch is on. The same rows as the account menu's Tools (tools-menu.tsx),
// each where it applies, then Browse Bots where the Templates switch is on
// (D-20261202-018).
import { LayoutGrid } from "lucide-react";

import { useAchievements } from "@/lib/achievements";
import { cn } from "@/lib/cn";
import { browseBotsEnabled } from "@/lib/feature-flags";
import { t } from "@/lib/i18n";
import type { ProfileViewName } from "@/lib/profile-views";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { PAGE_ROW, PageBody, PageHeading } from "../content-page";
import type { SidebarSubmenuEntry } from "../SidebarPopoverMenu";
import { toolsEntries } from "../tools-menu";

export function ProfileIndex() {
  const dispatch = useStoreDispatch();
  const achievements = useAchievements();
  const browseBots = useStoreSelector((current) => browseBotsEnabled(current.config));
  const open = (view: ProfileViewName) => () => dispatch({ type: "showProfile", view });
  const entries: SidebarSubmenuEntry[] = [
    ...toolsEntries({
      achievementsLabel: achievements.status === "ready" ? t("achievements.menu") : null,
      automationsActive: false,
      remoteSessionsActive: false,
      teamMap: window.ogb?.remoteClient?.active !== true,
      handlers: {
        onAutomations: open("routines"),
        onMemory: open("memory"),
        onTeamMap: open("team-map"),
        onRemoteSessions: open("remote"),
        onAchievements: open("achievements"),
      },
    }).map((entry) => entry.key === "remote-sessions" ? { ...entry, label: t("myProfile.computers.title") } : entry),
    ...(browseBots ? [{ key: "browse-bots", label: t("sidebar.browseBots"), icon: <LayoutGrid size={18} />, onSelect: open("browse-bots") }] : []),
  ];
  return (
    <PageBody data-my-profile-index="">
      <PageHeading title={t("myProfile.title")} />
      <div className="space-y-1">
        {entries.map((entry) => (
          <button
            key={entry.key}
            type="button"
            data-my-profile-entry={entry.key}
            onClick={entry.onSelect}
            className={cn(PAGE_ROW, "w-full text-left text-[14px] text-ink")}
          >
            <span className="flex shrink-0 text-ink-secondary" aria-hidden="true">{entry.icon}</span>
            <span className="min-w-0 truncate">{entry.label}</span>
          </button>
        ))}
      </div>
    </PageBody>
  );
}
