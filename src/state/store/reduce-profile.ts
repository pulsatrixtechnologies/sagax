// Domain slice of the client store: My profile's views (#6129). Returns the
// next state when it handles the action, otherwise undefined.
//
// A view that grew from a Tools page opens through that page's own action
// (showRoutines, showTeamMap, toggleMemoryManager, showRemoteSessions,
// showAchievements), and those actions, from any caller, name the view they
// opened (followToolsPageView): one state, whichever way the person came.
//
// The profile's tabs (My profile v2, lot 1, M-20261207-034): a tab is a
// parameter of the `profile` view, and the `achievements` view is the
// Achievements tab. A tab switches in place (showProfileTab) and leaves the
// right panels alone, as a bot page's tabs do; a view the profile opens keeps
// the tab it was opened from, so back lands on it.
import type { ProfileTab } from "@/lib/my-profile";
import {
  availableProfileView, isProfilePage, legacyProfileView, profileViewPage, profileViewParent, type ProfileViewName,
} from "@/lib/profile-views";
import { applyRoutineSidePanel } from "@/lib/routine-side-panel";
import { viewerActorId } from "@/lib/viewer";
import type { Action, AppState } from "./model";
import type { ProfileViewParams } from "./profile-view";
import { closedRightPanels, type ReduceFn } from "./reduce-views";

/** The Tools page action a view opens through; null for the views that are
 * the profile's own (the profile, Browse Bots). */
function toolsPageAction(view: ProfileViewName, params: ProfileViewParams): Action | null {
  switch (view) {
    case "profile-edit": return { type: "showAchievements", category: "settings" };
    case "achievements": return { type: "showAchievements" };
    case "routines": return { type: "showRoutines", view: "list" };
    case "routines-calendar": return { type: "showRoutines", view: "calendar" };
    case "routines-logs": return { type: "showRoutines", section: "logs" };
    case "routines-webhooks": return { type: "showRoutines", section: "webhooks" };
    case "routine-detail": return { type: "showRoutines", ...(params.routineId ? { routineId: params.routineId } : {}) };
    case "team-map": return { type: "showTeamMap" };
    case "memory":
    case "memory-map":
    case "memory-tags":
    case "memory-quality":
    case "memory-note": return { type: "toggleMemoryManager", open: true };
    case "remote":
    case "remote-sessions": return { type: "showRemoteSessions" };
    case "profile":
    case "browse-bots": return null;
  }
}

/** A full page opens: as the Achievements page does, every right panel and
 * every window over the chat closes (2026-11-02). */
const pageOpened = {
  ...closedRightPanels,
  appSettingsSubPage: null,
  pluginsOpen: false,
  triggersOpen: false,
  memoryManagerOpen: false,
  newBotOpen: false,
  shortcutsOpen: false,
  personaEditor: null,
  botWizard: null,
} satisfies Partial<AppState>;

function withParams(params: ProfileViewParams): ProfileViewParams {
  return {
    ...(params.routineId ? { routineId: params.routineId } : {}),
    ...(params.noteId ? { noteId: params.noteId } : {}),
    ...(params.focusSearch ? { focusSearch: true } : {}),
    ...(params.personId?.trim() ? { personId: params.personId.trim() } : {}),
    // General is the profile's first tab: kept as no tab at all
    ...(params.tab && params.tab !== "general" && !params.personId?.trim() ? { tab: params.tab } : {}),
  };
}

/** The tab the profile shows now, carried to a view it opens; none when the profile is not on screen (a page opened
 * from elsewhere goes back to General). */
function shownTab(state: AppState): ProfileTab | undefined {
  const view = currentProfileView(state);
  if (!view) return undefined;
  return view === "achievements" ? "achievements" : state.profileView.tab;
}

/** The Achievements tab: the `achievements` view, without the Achievements action's closing of the right panels. A
 * tab picked fresh opens the screen on All, as the action does; back from the settings window the screen keeps its
 * place (its focus changes no nonce, so a screen on screen follows nothing). */
function achievementsTab(state: AppState, fresh: boolean): AppState {
  const focus = state.achievementsFocus;
  return {
    ...state,
    activeView: "achievements",
    achievementsFocus: { category: "all", nonce: fresh ? focus.nonce + 1 : focus.nonce },
    profileView: { view: "achievements", tab: "achievements", nonce: state.profileView.nonce + 1 },
  };
}

/** The view on screen, or null when no profile page shows. Reads the stored
 * view, and the page's own focus when the two disagree (a page opened
 * without its action, as a gallery does). */
export function currentProfileView(state: Pick<AppState, "activeView" | "profileView" | "routinesFocus" | "achievementsFocus">): ProfileViewName | null {
  const page = state.activeView;
  if (!isProfilePage(page)) return null;
  return profileViewPage(state.profileView.view) === page ? availableProfileView(state.profileView.view) : legacyProfileView({ ...state, activeView: page });
}

/** The colleague whose profile page shows (D-20261207-003), or null on the viewer's own My profile and off it. */
export function profilePersonId(state: Pick<AppState, "activeView" | "profileView" | "routinesFocus" | "achievementsFocus">, viewerId: string): string | null {
  const id = state.profileView.personId?.trim().toLowerCase();
  if (!id || id === viewerId.trim().toLowerCase() || currentProfileView(state) !== "profile") return null;
  return state.profileView.personId!.trim();
}

/** The viewer's own My profile is on screen (its row in the account menu reads as current), never a colleague's. */
export function ownProfileShown(state: Pick<AppState, "activeView" | "profileView" | "routinesFocus" | "achievementsFocus" | "config">): boolean {
  return isProfilePage(state.activeView) && profilePersonId(state, viewerActorId(state.config)) === null;
}

export function reduceProfile(state: AppState, action: Action, reduce: ReduceFn): AppState | undefined {
  switch (action.type) {
    case "showProfile": {
      const asked = availableProfileView(action.view ?? "profile");
      // routine-detail stays in the view table for released apps. It is no
      // longer a page: the list opens, and the routine's own link opens the
      // existing side panel (followToolsPageView).
      const view = asked === "routine-detail" ? "routines" : asked;
      const tab = asked === "achievements" ? "achievements" : action.tab ?? (asked === "profile" ? undefined : shownTab(state));
      // the profile on its Achievements tab is the `achievements` view
      if (view === "profile" && tab === "achievements" && !action.personId?.trim()) return achievementsTab({ ...state, ...pageOpened }, false);
      const through = toolsPageAction(asked, action);
      const opened = through ? reduce(state, through) : { ...state, ...pageOpened, activeView: profileViewPage(view) };
      return { ...opened, profileView: { view, ...withParams({ ...action, tab }), nonce: state.profileView.nonce + 1 } };
    }
    case "showProfileTab": {
      if (action.tab === "achievements") return achievementsTab(state, true);
      return { ...state, activeView: "profile", profileView: { view: "profile", ...withParams({ tab: action.tab }), nonce: state.profileView.nonce + 1 } };
    }
    case "profileBack": {
      const view = currentProfileView(state);
      const parent = view ? profileViewParent(view) : null;
      if (!parent) return state;
      // back to the profile lands on the tab the view was opened from; from the Achievements tab itself, on General
      const tab = parent === "profile" && view !== "achievements" ? state.profileView.tab : undefined;
      return reduce(state, { type: "showProfile", view: parent, ...(tab ? { tab } : {}) });
    }
  }
  return undefined;
}

function opensToolsPage(action: Action): boolean {
  switch (action.type) {
    case "showRoutines":
    case "showTeamMap":
    case "showRemoteSessions":
    case "showAchievements":
      return true;
    case "toggleMemoryManager":
    case "toggleTriggers":
      return action.open !== false;
    default:
      return false;
  }
}

/** The routine an older link named, in the existing side panel. No panel when
 * the routine and its bot are both unknown: the list stays, as the empty
 * page did. A run log or the webhooks view is not this. */
/** A routine address that arrived before the first listing stays on the list.
 * That listing resolves it. A later refresh does not, so a closed panel stays closed. */
export function settlePendingRoutinePanel(state: AppState, reduce: ReduceFn): AppState {
  if (state.activeView !== "routines" || state.settingsOpen) return state;
  if (legacyProfileView({ ...state, activeView: "routines" }) !== "routine-detail") return state;
  return shownRoutinePanel(state, reduce);
}

function shownRoutinePanel(state: AppState, reduce: ReduceFn): AppState {
  const id = state.routinesFocus.routineId ?? state.routinesFocus.editRoutineId;
  if (!id) return state;
  const routine = state.routines.find((entry) => entry.id === id);
  const botId = routine?.botId ?? state.routinesFocus.botId;
  if (!botId) return state;
  return applyRoutineSidePanel(state, reduce, { id, botId, ...(routine?.groupId ? { groupId: routine.groupId } : {}) });
}

/** After a Tools page's own action, from any caller (the widget, the palette,
 * the routines badge, a notification, a link): the view it opened, so the
 * profile's frame shows that view and its back goes to the right parent.
 * A named routine is the list plus the existing side panel (D-20261207-078). */
export function followToolsPageView(previous: AppState, next: AppState, action: Action, reduce: ReduceFn): AppState {
  if (!opensToolsPage(action) || !isProfilePage(next.activeView)) return next;
  const named = legacyProfileView({ ...next, activeView: next.activeView });
  const view = named === "routine-detail" ? "routines" : named;
  const opened = named === "routine-detail" ? shownRoutinePanel(next, reduce) : next;
  const routineId = named === "routine-detail" ? next.routinesFocus.routineId ?? next.routinesFocus.editRoutineId : undefined;
  return { ...opened, profileView: { view, ...withParams({ routineId }), nonce: previous.profileView.nonce + 1 } };
}
