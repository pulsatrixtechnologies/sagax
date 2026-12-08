// What draws each view of My profile (#6129). Lot L1 (#6130) registers every
// view here; each page lot fills in only its own entries, named beside them,
// so the lots never meet in this file. Until its lot lands, a view draws
// today's page: the store opened it through that page's own action
// (src/state/store/reduce-profile.ts), so the page shows the part the view
// names (a routine's run log, the calendar, the Achievements settings).
// A view whose lot has landed draws itself inside the shared frame
// (ProfileViewFrame, the mock-up's look): its slot says so (`framedSlot`), and
// the host then draws no bar of its own and leaves the keys to the frame. The
// recipe of a page lot is at the top of ProfileViewFrame.tsx.
import { type ReactNode } from "react";

import { t } from "@/lib/i18n";
import type { ProfileViewName } from "@/lib/profile-views";
import { lazyScreen } from "../lazy-screen";
import { RoutinesPage, TeamMapPage } from "../lazy-profile-screens";
import { BotCatalogPane } from "../lazy-bot-catalog";
import { viewerActorId } from "@/lib/viewer";
import { profilePersonId } from "@/state/store/reduce-profile";
import { useStoreSelector } from "@/state/store-selector";
import { ColleagueProfileView } from "./ColleagueProfilePage";
import { MyProfileBanner, MyProfilePage, type MyProfilePageView } from "./MyProfilePage";
import { ProfileViewFrame } from "./ProfileViewFrame";
import type { ProfileViewContext } from "./profile-view-context";

export type { ProfileViewContext } from "./profile-view-context";

type ProfileViewSlot = ((context: ProfileViewContext) => ReactNode) & {
  /** The view draws its own ProfileFrame (its lot has landed). */
  framed?: boolean;
};

function framedSlot(slot: (context: ProfileViewContext) => ReactNode): ProfileViewSlot {
  return Object.assign(slot, { framed: true });
}

/** A view of Routines whose lot has landed: one wrapper and one page for the whole family, so the page stays mounted
 * from one view to the next. The round close is Routines' own way out (the Team map it opened from, else the chat),
 * so the page inside draws no close of its own. */
const routinesView = (view: ProfileViewName): ProfileViewSlot => framedSlot((context) => (
  <ProfileViewFrame view={view} label={t(view === "routines-webhooks" ? "routines.webhooks" : "sidebar.nav.automations")} onClose={context.onRoutinesBack}>
    <RoutinesPage fill onBack={context.onRoutinesBack} onOpenRoom={context.onOpenRoom} />
  </ProfileViewFrame>
));
// Keep one frame and one page mounted across the Memory views.
const MemoryProfilePage = lazyScreen("MemoryProfilePage", async () => (await import("../memory-manager/MemoryProfilePage")).MemoryProfilePage);
const memoryView = (view: ProfileViewName): ProfileViewSlot => framedSlot(() => (
  <ProfileViewFrame view={view} label={t("memoryManager.title")}>
    <MemoryProfilePage />
  </ProfileViewFrame>
));
const RemoteComputersProfilePage = lazyScreen("RemoteComputersProfilePage", async () => (await import("../remote-session/RemoteComputersProfilePage")).RemoteComputersProfilePage);
const computersView = (view: ProfileViewName): ProfileViewSlot => framedSlot((context) => (
  <ProfileViewFrame view={view} label={t("myProfile.computers.title")}>
    <RemoteComputersProfilePage organization={context.organization} />
  </ProfileViewFrame>
));

/** The viewer's own profile, or the colleague the view names (ColleagueProfilePage.tsx). The profile, its settings
 * window (`profile-edit`) and its Achievements tab (`achievements`) are one page (My profile v2, lot 1): one slot
 * component, so the page, its head and the tab on screen stay mounted from one of the three views to the next. */
function ProfileSlot({ view, context }: { view: MyProfilePageView; context: ProfileViewContext }) {
  const colleague = useStoreSelector((state) => profilePersonId(state, viewerActorId(state.config)));
  if (colleague) return <ColleagueProfileView key={colleague} personId={colleague} onClose={context.close} />;
  return (
    <ProfileViewFrame view={view} label={t("myProfile.title")} banner={<MyProfileBanner onClose={context.close} />}>
      <MyProfilePage organization={context.organization} view={view} />
    </ProfileViewFrame>
  );
}
const profileView = (view: MyProfilePageView): ProfileViewSlot => framedSlot((context) => <ProfileSlot view={view} context={context} />);

export const PROFILE_VIEW_SLOTS: Record<ProfileViewName, ProfileViewSlot> = {
  // L5: the profile page (MyProfilePage) on its tabs; a colleague's, read-only, when the view names one (D-20261207-003).
  profile: profileView("profile"),

  // L5: the profile settings window over the profile (the card and unlock settings), My profile v2 lot 1.
  "profile-edit": profileView("profile-edit"),

  // L6: Achievements, the profile's Achievements tab (My profile v2 lot 1).
  achievements: profileView("achievements"),

  // L7: Routines, the list.
  routines: routinesView("routines"),

  // L8: Routines, the calendar.
  "routines-calendar": routinesView("routines-calendar"),

  // L7: Routines, the run logs.
  "routines-logs": routinesView("routines-logs"),

  // L9: Webhooks.
  "routines-webhooks": routinesView("routines-webhooks"),

  // The address stays for released apps. The list draws; the store opens the side panel.
  "routine-detail": routinesView("routine-detail"),

  // L10: Team map.
  "team-map": framedSlot(() => (
    <ProfileViewFrame view="team-map" label={t("sidebar.nav.teamMap")}>
      <TeamMapPage />
    </ProfileViewFrame>
  )),

  // L11: Memory, the notes.
  memory: memoryView("memory"),

  // L12: Memory, the map.
  "memory-map": memoryView("memory-map"),

  // L12: Memory, the tags.
  "memory-tags": memoryView("memory-tags"),

  // L12: Memory, the quality.
  "memory-quality": memoryView("memory-quality"),

  // L11: one note's page.
  "memory-note": memoryView("memory-note"),

  // L13: My computers.
  remote: computersView("remote"),

  // L13: My computers, the sessions.
  "remote-sessions": computersView("remote-sessions"),

  // L14: Browse Bots.
  "browse-bots": framedSlot((context) => (
    <ProfileViewFrame view="browse-bots" label={t("botCatalog.title")}>
      <BotCatalogPane onClose={context.close} />
    </ProfileViewFrame>
  )),
};
