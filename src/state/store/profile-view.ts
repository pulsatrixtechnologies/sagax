// The store's part of My profile (#6129): which view of the profile is on
// screen, what it was opened on and which tab the profile shows (My profile
// v2, lot 1, M-20261207-034). The views and their parents are in
// src/lib/profile-views.ts, the tabs in src/lib/my-profile.ts; the actions
// are reduced in reduce-profile.ts.
import type { ProfileTab } from "@/lib/my-profile";
import type { ProfileViewName } from "@/lib/profile-views";

/** What a view opens on, when it shows one record. A type, not an
 * interface: an action stays a plain record (GroupCallView's dispatch). */
export type ProfileViewParams = {
  /** routine-detail: the routine. */
  routineId?: string;
  /** profile: another person of the organization, whose profile page shows read-only in place of the viewer's own
   * (D-20261207-003); absent, the viewer's own My profile. */
  personId?: string;
  /** memory-note: the note. */
  noteId?: string;
  /** memory: put the caret in the notes search. Set only by Knowledge's Search pill. */
  focusSearch?: boolean;
  /** The tab the profile shows (General when absent); the `achievements` view is the Achievements tab. Kept while a
   * view the profile opened shows (its settings window, a Tools page), so back lands on the tab the person left. */
  tab?: ProfileTab;
};

export type ProfileViewState = ProfileViewParams & {
  view: ProfileViewName;
  /** Changes on every open, so a view already on screen follows a second
   * link to it (another routine, another note). */
  nonce: number;
};

export const INITIAL_PROFILE_VIEW: ProfileViewState = { view: "profile", nonce: 0 };

export type ProfileAction =
  /** Opens My profile on a view (the profile itself when none is named). A
   * view that grew from a Tools page opens through that page's own action,
   * so it lands exactly where the older links land. */
  | ({ type: "showProfile"; view?: ProfileViewName } & ProfileViewParams)
  /** Back one view, to the view's parent; nothing on the profile itself. */
  | { type: "profileBack" }
  /** A tab of the profile, switched in place as a bot page's: the right panels (a bot's side panel) stay as they are. */
  | { type: "showProfileTab"; tab: ProfileTab };
