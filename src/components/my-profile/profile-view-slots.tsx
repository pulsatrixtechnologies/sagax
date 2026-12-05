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
import type { MutableRefObject, ReactNode } from "react";

import { t } from "@/lib/i18n";
import type { ProfileViewName } from "@/lib/profile-views";
import { lazyScreen } from "../lazy-screen";
import { AchievementsScreen, RemoteSessionsAdminPage, RoutinesPage, TeamMapPage } from "../lazy-screens";
import { BotCatalogPane } from "../lazy-bot-catalog";
import { ProfileIndex } from "./ProfileIndex";
import { ProfileViewFrame } from "./ProfileViewFrame";

export interface ProfileViewContext {
  /** The server is linked to a Perspicax organization. */
  organization: boolean;
  /** Back to the chat (the round close). */
  close: () => void;
  /** Routines' own back, as today's page has it. */
  onRoutinesBack: () => void;
  onOpenRoom: (id: string) => void;
  /** Set to a view's own back step (a detail inside it); Escape and Cmd+[
   * try it before going back one view. A page inside ProfileViewFrame sets it
   * with useProfileInnerBack. */
  innerBack: MutableRefObject<(() => boolean) | null>;
}

type ProfileViewSlot = ((context: ProfileViewContext) => ReactNode) & {
  /** The view draws its own ProfileFrame (its lot has landed). */
  framed?: boolean;
};

function framedSlot(slot: (context: ProfileViewContext) => ReactNode): ProfileViewSlot {
  return Object.assign(slot, { framed: true });
}

const achievementsView = (view: "achievements" | "profile-edit"): ProfileViewSlot => framedSlot(() => (
  <ProfileViewFrame view={view} label={t(view === "achievements" ? "achievements.menu" : "myProfile.edit.title")}>
    <AchievementsScreen profileView={view} />
  </ProfileViewFrame>
));
const routines: ProfileViewSlot = (context) => <RoutinesPage fill onBack={context.onRoutinesBack} onOpenRoom={context.onOpenRoom} />;
/** A view of Routines whose lot has landed: one wrapper and one page for the whole family, so the page stays mounted
 * from one view to the next. The round close is Routines' own way out (the Team map it opened from, else the chat),
 * so the page inside draws no close of its own. */
const routinesView = (view: ProfileViewName): ProfileViewSlot => framedSlot((context) => (
  <ProfileViewFrame view={view} label={t("sidebar.nav.automations")} onClose={context.onRoutinesBack}>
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
// Remote sessions need an organization today; the reduced My computers of a
// server without one (D-20261202-017) lands with L13.
const computers: ProfileViewSlot = (context) => context.organization ? <RemoteSessionsAdminPage /> : <ProfileIndex organization={false} />;

export const PROFILE_VIEW_SLOTS: Record<ProfileViewName, ProfileViewSlot> = {
  // L5: the profile page (MyProfilePage); until then, the list of its views.
  profile: (context) => <ProfileIndex organization={context.organization} />,

  // L5: Edit profile (EditProfilePage); until then, the card and unlock settings.
  "profile-edit": achievementsView("profile-edit"),

  // L6: Achievements.
  achievements: achievementsView("achievements"),

  // L7: Routines, the list.
  routines: routinesView("routines"),

  // L8: Routines, the calendar.
  "routines-calendar": routines,

  // L7: Routines, the run logs.
  "routines-logs": routinesView("routines-logs"),

  // L9: Webhooks.
  "routines-webhooks": routines,

  // L9: one routine's page.
  "routine-detail": routines,

  // L10: Team map.
  "team-map": () => <TeamMapPage />,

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
  remote: computers,

  // L13: My computers, the sessions.
  "remote-sessions": computers,

  // L14: Browse Bots.
  "browse-bots": (context) => <BotCatalogPane onClose={context.close} backRef={context.innerBack} />,
};
