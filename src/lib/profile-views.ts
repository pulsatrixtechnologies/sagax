// My profile (#6129): the pages of the Tools menu become one profile page and
// its views. Each view is named after its address in the approved mock-up
// (version 12: `#profile`, `#routines`, `#memory-note`, ...), and each one
// goes back to its parent (the mock-up's `data-back`): Edit profile, a
// routine, Webhooks and a note go back to the view they open from; every
// other view goes back to the profile. The centred pill always opens the
// profile and the round close button goes back to the chat, as the pages do
// today. Escape and Cmd+[ follow pageKeyAction (src/lib/back-shortcut.ts):
// back one view, and Escape on the profile itself closes.
//
// `page` is the store's activeView while the view shows: the page family the
// view grew from. A Tools page keeps its own action (showRoutines,
// showTeamMap, toggleMemoryManager, showRemoteSessions, showAchievements), and
// each of those lands on its view inside the profile's frame (#6476). Pure, so
// the rules are tested without a store.

import { routineCalendarView } from "./routine-appearance";
import { ROUTINES_CALENDAR_ENABLED } from "./routines-calendar-availability";

/** The views, in the mock-up's order. */
export const PROFILE_VIEWS = [
  "profile",
  "profile-edit",
  "achievements",
  "routines",
  "routines-calendar",
  "routines-logs",
  "routines-webhooks",
  "routine-detail",
  "team-map",
  "memory",
  "memory-map",
  "memory-tags",
  "memory-quality",
  "memory-note",
  "remote",
  "remote-sessions",
  "browse-bots",
] as const;

export type ProfileViewName = (typeof PROFILE_VIEWS)[number];

/** Profile sections in display order. Browse Bots lives in Connect apps. */
export const PROFILE_SECTIONS = ["achievements", "routines", "team-map", "memory", "remote"] as const satisfies readonly ProfileViewName[];

/** The store's activeView of each view's page family. */
export type ProfilePage = "profile" | "achievements" | "routines" | "team-map" | "memory" | "remote-sessions" | "browse-bots";

export const PROFILE_PAGES: readonly ProfilePage[] = ["profile", "achievements", "routines", "team-map", "memory", "remote-sessions", "browse-bots"];

interface ProfileViewRule {
  /** Where back (the round ‹, Escape, Cmd+[) goes; null for the profile itself. */
  parent: ProfileViewName | null;
  page: ProfilePage;
}

// Edit profile is the card settings that were the Achievements settings
// (D-20261202-019): its page family is Achievements, so `#achievements/settings`
// and every older link to those settings land on it.
const RULES: Record<ProfileViewName, ProfileViewRule> = {
  profile: { parent: null, page: "profile" },
  "profile-edit": { parent: "profile", page: "achievements" },
  achievements: { parent: "profile", page: "achievements" },
  routines: { parent: "profile", page: "routines" },
  "routines-calendar": { parent: "profile", page: "routines" },
  "routines-logs": { parent: "profile", page: "routines" },
  "routines-webhooks": { parent: "routines", page: "routines" },
  "routine-detail": { parent: "routines", page: "routines" },
  "team-map": { parent: "profile", page: "team-map" },
  memory: { parent: "profile", page: "memory" },
  "memory-map": { parent: "profile", page: "memory" },
  "memory-tags": { parent: "profile", page: "memory" },
  "memory-quality": { parent: "profile", page: "memory" },
  "memory-note": { parent: "memory", page: "memory" },
  remote: { parent: "profile", page: "remote-sessions" },
  "remote-sessions": { parent: "profile", page: "remote-sessions" },
  "browse-bots": { parent: "profile", page: "browse-bots" },
};

const VIEW_SET: ReadonlySet<string> = new Set(PROFILE_VIEWS);
const PAGE_SET: ReadonlySet<string> = new Set(PROFILE_PAGES);

export function isProfileViewName(value: string): value is ProfileViewName {
  return VIEW_SET.has(value);
}

/** Whether an activeView is one of the profile's page families. */
export function isProfilePage(activeView: string): activeView is ProfilePage {
  return PAGE_SET.has(activeView);
}

/** Where back goes from a view; null on the profile itself. */
export function profileViewParent(view: ProfileViewName): ProfileViewName | null {
  return RULES[view].parent;
}

/** Keep old Calendar addresses valid while opening List when Calendar is hidden. */
export function availableProfileView(view: ProfileViewName): ProfileViewName {
  return view === "routines-calendar" && !ROUTINES_CALENDAR_ENABLED && routineCalendarView.get() === "off" ? "routines" : view;
}

/** The activeView a view shows under. */
export function profileViewPage(view: ProfileViewName): ProfilePage {
  return RULES[view].page;
}

/** How many steps back lead to the profile: 0 on the profile, 1 on a view
 * the profile opens, 2 on a view another view opens. pageKeyAction reads it:
 * above 0, Escape and Cmd+[ go back one view. */
export function profileViewDepth(view: ProfileViewName): number {
  let depth = 0;
  for (let parent = profileViewParent(view); parent; parent = profileViewParent(parent)) depth += 1;
  return depth;
}

/** What a Tools page's own action opened, read from the store's focus of that
 * page, so every older link and button lands on the same view the profile's
 * own links open. A routine's run log (a routine named with `logs`) stays the
 * run log; a routine named alone, or its editor, is still `routine-detail`
 * (the address released apps know). The store opens the list and the
 * existing side panel instead of that page. */
export function legacyProfileView(state: {
  activeView: ProfilePage;
  routinesFocus: { section?: string; view?: string; routineId?: string; editRoutineId?: string };
  achievementsFocus: { category: string };
  profileView: { view: ProfileViewName };
}): ProfileViewName {
  switch (state.activeView) {
    case "routines": {
      const focus = state.routinesFocus;
      if (focus.section === "webhooks") return "routines-webhooks";
      if (focus.section === "logs") return "routines-logs";
      if (focus.routineId || focus.editRoutineId) return "routine-detail";
      return availableProfileView(focus.view === "calendar" ? "routines-calendar" : "routines");
    }
    case "achievements":
      return state.achievementsFocus.category === "settings" ? "profile-edit" : "achievements";
    case "team-map":
      return "team-map";
    case "memory":
      return "memory";
    case "remote-sessions":
      return "remote";
    case "browse-bots":
      return "browse-bots";
    case "profile":
      return profileViewPage(state.profileView.view) === "profile" ? state.profileView.view : "profile";
  }
}

/** `#profile` opens the profile, `#profile/<view>` that view (the mock-up's
 * names). Null for any other address, or for a view no one knows. */
export function profileHashTarget(hash: string): { view: ProfileViewName } | null {
  const match = /^#profile(?:\/([a-z-]+))?\/?$/.exec(hash);
  if (!match) return null;
  const named = match[1] ?? "profile";
  return isProfileViewName(named) ? { view: named } : null;
}
