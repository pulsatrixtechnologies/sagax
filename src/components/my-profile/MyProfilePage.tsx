// My profile's own page (#6179; My profile v2, lot 1 [M-20261207-034, M-20261207-037, M-20261207-041,
// M-20261207-056]): one scrolling page in the profile's frame, like a bot page. A 150px banner with its round buttons
// (the banner button, the gear, then Close), the person's photo over the banner's lower edge, their name with their title beside it, one
// grey line and their own figures on the right; then tabs: General (the showcase, with the level card inside it, then My team and My computers),
// Achievements (the Achievements screen), Routines (the week's digest) and Knowledge (what their bots know and
// follow). The gear opens the profile's own settings window, the `profile-edit` view.
//
// Each piece is a part of its own (MyProfilePage.tsx-parts/), so a later lot owns one part: the banner bar, the head,
// the tabs, each tab's body and the settings window. A colleague's profile page (ColleagueProfilePage.tsx,
// D-20261207-003) draws the same banner bar, head, figures and level card from here.
import { useContext, useEffect, useMemo, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { loadAchievements, useAchievements } from "@/lib/achievements";
import { profileTabs, profileTabShown, type ProfileTab } from "@/lib/my-profile";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { achievementCategoryCounts } from "../achievements/achievement-filters";
import { PluginsPanel } from "../lazy-panels";
import { AchievementsScreen } from "../lazy-profile-screens";
import type { OpenProfileView } from "./profile-sections";
import { ProfileHostContext, useProfileInnerBack } from "./ProfileViewFrame";
import { AnalyticsTab } from "./MyProfilePage.tsx-parts/AnalyticsTab";
import { GeneralTab } from "./MyProfilePage.tsx-parts/GeneralTab";
import { KnowledgeTab } from "./MyProfilePage.tsx-parts/KnowledgeTab";
import { MyProfileHead } from "./MyProfilePage.tsx-parts/ProfileHead";
import { ProfileSettingsWindow } from "./MyProfilePage.tsx-parts/ProfileSettingsWindow";
import { ProfileTabPanel, ProfileTabs } from "./MyProfilePage.tsx-parts/ProfileTabs";
import { RoutinesTab } from "./MyProfilePage.tsx-parts/RoutinesTab";

export { MyProfileBanner, ProfileBannerBar } from "./MyProfilePage.tsx-parts/ProfileBannerBar";
export { LevelCard, ProfileHead, ProfileStats } from "./MyProfilePage.tsx-parts/ProfileHead";

/** The views that draw this page: the profile, its settings window over it, and the Achievements tab. */
export type MyProfilePageView = "profile" | "profile-edit" | "achievements";

export function MyProfilePage({ organization, view = "profile" }: {
  /** The server is linked to a Perspicax organization. */
  organization: boolean;
  view?: MyProfilePageView;
}) {
  const dispatch = useStoreDispatch();
  const storedTab = useStoreSelector((state) => state.profileView.tab);
  const appSettingsOpen = useStoreSelector((state) => state.appSettingsOpen);
  const sidePanelOpen = useStoreSelector((state) => state.settingsOpen || state.computerOpen);
  const pluginsOpen = useStoreSelector((state) => state.pluginsOpen);
  const profileSettings = view === "profile-edit";
  // The tab's own back step (the Achievements screen's open achievement, the Knowledge rules window) is named to the
  // page, not to the host, so the page asks it after its own: Escape and Cmd+[ close what is open over the profile
  // first (Sagax's Settings, opened by the photo's crop, then Connect apps, then the profile settings window, then
  // the bot or room side panel), then what the tab has open, then leave.
  const host = useContext(ProfileHostContext);
  const tabStep = useRef<(() => boolean) | null>(null);
  const tabHost = useMemo(() => (host ? { ...host, innerBack: tabStep } : null), [host]);
  useProfileInnerBack(() => {
    if (appSettingsOpen) {
      dispatch({ type: "toggleAppSettings", open: false });
      return true;
    }
    if (pluginsOpen) {
      dispatch({ type: "togglePlugins", open: false });
      return true;
    }
    if (profileSettings) {
      dispatch({ type: "profileBack" });
      return true;
    }
    if (sidePanelOpen) {
      dispatch({ type: "toggleSettings", open: false });
      dispatch({ type: "toggleComputer", open: false });
      return true;
    }
    return tabStep.current?.() ?? false;
  });
  const achievements = useAchievements();
  useEffect(() => { void loadAchievements(); }, []);
  const snapshot = achievements.status === "ready" ? achievements.snapshot : null;
  const counts = useMemo(() => snapshot
    ? achievementCategoryCounts(new Set(snapshot.items.filter((item) => item.unlockedAt).map((item) => item.id))).all
    : null, [snapshot]);
  const tab = profileTabShown(view, storedTab);
  const tabs = profileTabs({ achievements: achievements.status !== "unavailable", current: tab });
  const remoteClient = window.ogb?.remoteClient?.active === true;
  const open: OpenProfileView = (target, on) => dispatch({ type: "showProfile", view: target, ...on });

  const body: Record<ProfileTab, () => ReactNode> = {
    general: () => <GeneralTab organization={organization} snapshot={snapshot} remoteClient={remoteClient} onOpen={open} />,
    achievements: () => <AchievementsScreen profileView="achievements" />,
    routines: () => <RoutinesTab onOpen={open} />,
    knowledge: () => <KnowledgeTab onOpen={open} />,
    analytics: () => <AnalyticsTab snapshot={snapshot} />,
  };

  return (
    <>
      <MyProfileHead snapshot={snapshot} counts={counts} />
      <ProfileTabs tabs={tabs} tab={tab} onTab={(next) => dispatch({ type: "showProfileTab", tab: next })} />
      <ProfileHostContext value={tabHost}>
        <ProfileTabPanel tab={tab}>{body[tab]()}</ProfileTabPanel>
      </ProfileHostContext>
      {profileSettings && <ProfileSettingsWindow onClose={() => dispatch({ type: "profileBack" })} />}
      {pluginsOpen && (typeof document === "undefined" ? <PluginsPanel /> : createPortal(<PluginsPanel />, document.body))}
    </>
  );
}
