// My profile's view state (#6129, lot L1; #6476): showProfile and
// profileBack, and every Tools page action naming the view it opened.
import { describe, expect, it } from "vitest";

import { PROFILE_VIEWS, profileViewPage, profileViewParent, type ProfileViewName } from "@/lib/profile-views";
import { initialState, type Action, type AppState } from "./model";
import { reducer } from "./reducer";
import { currentProfileView, ownProfileShown, profilePersonId } from "./reduce-profile";

const on: AppState = { ...initialState, connected: true, hydrated: true, selectedId: "ada" };
const run = (state: AppState, ...actions: Action[]) => actions.reduce(reducer, state);

describe("showProfile", () => {
  it("opens the profile whatever the config says, an older `profilePage: false` included (#6476)", () => {
    expect(reducer({ ...on, config: null }, { type: "showProfile" }).activeView).toBe("profile");
    const stale = { ...on, config: { features: { skillAuthoring: true, profilePage: false } } as unknown as AppState["config"] };
    expect(reducer(stale, { type: "showProfile", view: "routines" }).activeView).toBe("routines");
    expect(currentProfileView(reducer(stale, { type: "showProfile", view: "routines" }))).toBe("routines");
  });

  it("a tab switch leaves a side panel open behind the profile (M-20261207-047)", () => {
    const profile = reducer({ ...on, bots: [{ id: "ada" } as never] }, { type: "showProfile", tab: "general" });
    const panel = reducer(profile, { type: "toggleSettings", open: true, botId: "ada" });
    expect(panel).toMatchObject({ activeView: "profile", settingsOpen: true, selectedId: "ada" });
    const tabbed = reducer(panel, { type: "showProfileTab", tab: "routines" });
    expect(tabbed.activeView).toBe("profile");
    expect(tabbed.settingsOpen).toBe(true);
    expect(tabbed.profileView.tab).toBe("routines");
  });

  it("opens the profile as a full page: every right panel and window over the chat closes", () => {
    const open: AppState = {
      ...on, settingsOpen: true, computerOpen: true, personPanelId: "p1", inspectorOpen: true, activityOpen: true, appSettingsOpen: true,
      artifactPanel: { botId: "ada", artifactId: "a1", title: "Table" }, pluginsOpen: true, memoryManagerOpen: true, botWizard: { botId: null },
    };
    const next = reducer(open, { type: "showProfile" });
    expect(next.activeView).toBe("profile");
    expect(next.profileView).toMatchObject({ view: "profile", nonce: 1 });
    expect(next).toMatchObject({
      settingsOpen: false, computerOpen: false, personPanelId: null, inspectorOpen: false, activityOpen: false, appSettingsOpen: false,
      artifactPanel: null, pluginsOpen: false, memoryManagerOpen: false, botWizard: null,
    });
    expect(currentProfileView(next)).toBe("profile");
  });

  it("opens each of the 17 views on the page it grew from", () => {
    for (const view of PROFILE_VIEWS) {
      const next = reducer(on, { type: "showProfile", view });
      expect(next.activeView, view).toBe(profileViewPage(view));
      expect(currentProfileView(next), view).toBe(view);
    }
  });

  it("opens a Tools view through the page's own action, so it lands where the older links land", () => {
    expect(reducer(on, { type: "showProfile", view: "routines-calendar" }).routinesFocus).toMatchObject({ view: "calendar", nonce: 1 });
    expect(reducer(on, { type: "showProfile", view: "routines-logs" }).routinesFocus).toMatchObject({ section: "logs" });
    expect(reducer(on, { type: "showProfile", view: "routines-webhooks" }).routinesFocus).toMatchObject({ section: "webhooks" });
    const routine = reducer(on, { type: "showProfile", view: "routine-detail", routineId: "r1" });
    expect(routine.routinesFocus).toMatchObject({ routineId: "r1" });
    expect(routine.profileView).toMatchObject({ view: "routine-detail", routineId: "r1" });
    expect(reducer(on, { type: "showProfile", view: "profile-edit" }).achievementsFocus).toMatchObject({ category: "settings" });
    const memory = reducer(on, { type: "showProfile", view: "memory-note", noteId: "n1" });
    expect(memory).toMatchObject({ activeView: "memory", memoryManagerOpen: true });
    expect(memory.profileView).toMatchObject({ view: "memory-note", noteId: "n1" });
    expect(memory.profileView.focusSearch).toBeUndefined();
  });

  it("Knowledge's Search opens Memory with its search focused, and back drops the flag (M-20261207-056)", () => {
    const focused = reducer(on, { type: "showProfile", view: "memory", focusSearch: true, tab: "knowledge" });
    expect(focused.profileView).toMatchObject({ view: "memory", focusSearch: true, tab: "knowledge" });
    expect(reducer(on, { type: "showProfile", view: "memory" }).profileView.focusSearch).toBeUndefined();
    const back = reducer(focused, { type: "profileBack" });
    expect(back.profileView).toMatchObject({ view: "profile", tab: "knowledge" });
    expect(back.profileView.focusSearch).toBeUndefined();
  });

  it("a second link to the view on screen changes its nonce, so the view follows it", () => {
    const first = reducer(on, { type: "showProfile", view: "routine-detail", routineId: "r1" });
    const second = reducer(first, { type: "showProfile", view: "routine-detail", routineId: "r2" });
    expect(second.profileView.nonce).toBeGreaterThan(first.profileView.nonce);
    expect(second.profileView.routineId).toBe("r2");
  });
});

describe("profileBack", () => {
  it("goes to the view's parent, as the mock-up's back does", () => {
    for (const view of PROFILE_VIEWS) {
      const parent = profileViewParent(view);
      const shown = reducer(on, { type: "showProfile", view });
      const back = reducer(shown, { type: "profileBack" });
      if (parent === null) expect(back, view).toBe(shown);
      else expect(currentProfileView(back), view).toBe(parent);
    }
  });

  it("walks a routine's page back to Routines, then to the profile, then stays", () => {
    const routine = reducer(on, { type: "showProfile", view: "routine-detail", routineId: "r1" });
    const routines = reducer(routine, { type: "profileBack" });
    expect(routines.activeView).toBe("routines");
    expect(routines.routinesFocus).toMatchObject({ view: "list" });
    expect(routines.routinesFocus.routineId).toBeUndefined();
    const profile = reducer(routines, { type: "profileBack" });
    expect(currentProfileView(profile)).toBe("profile");
    expect(reducer(profile, { type: "profileBack" })).toBe(profile);
  });

  it("does nothing outside the profile", () => {
    expect(reducer(on, { type: "profileBack" })).toBe(on);
    const code = reducer(on, { type: "showCode" });
    expect(reducer(code, { type: "profileBack" })).toBe(code);
  });
});

describe("a Tools page's own action names its view (every caller lands in the frame)", () => {
  const cases: Array<[Action, string, ProfileViewName]> = [
    [{ type: "showRoutines" }, "routines", "routines"],
    [{ type: "showRoutines", view: "calendar" }, "routines", "routines-calendar"],
    [{ type: "showRoutines", section: "logs", runStatus: "problems", period: "week" }, "routines", "routines-logs"],
    [{ type: "showRoutines", section: "logs", botId: "ada", routineId: "r1" }, "routines", "routines-logs"],
    [{ type: "showRoutines", section: "webhooks" }, "routines", "routines-webhooks"],
    [{ type: "toggleTriggers" }, "routines", "routines-webhooks"],
    [{ type: "showRoutines", botId: "ada", routineId: "r1" }, "routines", "routine-detail"],
    [{ type: "showRoutines", editRoutineId: "r1" }, "routines", "routine-detail"],
    [{ type: "showTeamMap" }, "team-map", "team-map"],
    [{ type: "toggleMemoryManager", open: true }, "memory", "memory"],
    [{ type: "showRemoteSessions" }, "remote-sessions", "remote"],
    [{ type: "showAchievements" }, "achievements", "achievements"],
    [{ type: "showAchievements", category: "mastery" }, "achievements", "achievements"],
    // `#achievements/settings` and every older link to the card settings: Edit profile (D-20261202-019)
    [{ type: "showAchievements", category: "settings" }, "achievements", "profile-edit"],
  ];
  for (const [action, page, view] of cases) {
    it(`${JSON.stringify(action)} opens ${page}, view ${view}`, () => {
      const next = reducer(on, action);
      expect(next.activeView).toBe(page);
      expect(next.profileView.view).toBe(view);
      expect(currentProfileView(next)).toBe(view);
    });
  }

  it("keeps the routine a routine's page was opened on", () => {
    expect(reducer(on, { type: "showRoutines", routineId: "r1" }).profileView).toMatchObject({ view: "routine-detail", routineId: "r1" });
  });

  it("leaves the view alone for anything else, and closing Memory goes back to the chat", () => {
    const memory = reducer(on, { type: "toggleMemoryManager", open: true });
    const closed = reducer(memory, { type: "toggleMemoryManager", open: false });
    expect(closed.activeView).toBe("chat");
    expect(closed.profileView).toBe(memory.profileView);
    const chat = run(on, { type: "showTeamMap" }, { type: "showChat" });
    expect(chat.activeView).toBe("chat");
    expect(currentProfileView(chat)).toBeNull();
  });

  it("a Tools page opens on its page and its focus, and the view is named beside it", () => {
    const next = reducer(on, { type: "showRoutines", section: "logs", routineId: "r1" });
    expect(next.activeView).toBe("routines");
    expect(next.routinesFocus).toMatchObject({ section: "logs", routineId: "r1", nonce: 1 });
    const settings = reducer(on, { type: "showAchievements", category: "settings" });
    expect(settings.activeView).toBe("achievements");
    expect(settings.achievementsFocus).toMatchObject({ category: "settings" });
  });
});

describe("currentProfileView", () => {
  it("reads the page's own focus when a page was opened without its action (a gallery)", () => {
    const set: AppState = { ...on, activeView: "routines", routinesFocus: { view: "calendar", nonce: 3 } };
    expect(currentProfileView(set)).toBe("routines-calendar");
    expect(currentProfileView({ ...on, activeView: "chat" })).toBeNull();
  });
});

describe("a colleague's profile page (D-20261207-003)", () => {
  const viewer: AppState = { ...on, config: { viewer: { principalId: "pr_sam" } } as unknown as AppState["config"] };

  it("opens the profile on the colleague a person panel names, and My profile stays the viewer's own", () => {
    const colleague = reducer({ ...viewer, personPanelId: "pr_ada" }, { type: "showProfile", personId: "pr_ada" });
    expect(colleague.activeView).toBe("profile");
    expect(colleague.personPanelId).toBeNull();
    expect(profilePersonId(colleague, "pr_sam")).toBe("pr_ada");
    expect(ownProfileShown(colleague)).toBe(false);
    const own = reducer(colleague, { type: "showProfile" });
    expect(profilePersonId(own, "pr_sam")).toBeNull();
    expect(ownProfileShown(own)).toBe(true);
  });

  it("reads the viewer's own id as My profile, and drops the colleague once another view opens", () => {
    expect(profilePersonId(reducer(viewer, { type: "showProfile", personId: "PR_SAM" }), "pr_sam")).toBeNull();
    const away = run(viewer, { type: "showProfile", personId: "pr_ada" }, { type: "showAchievements" });
    expect(profilePersonId(away, "pr_sam")).toBeNull();
    expect(away.profileView.personId).toBeUndefined();
    expect(profilePersonId(run(viewer, { type: "showProfile", personId: "pr_ada" }, { type: "showChat" }), "pr_sam")).toBeNull();
  });
});

describe("the profile's tabs (My profile v2, lot 1, M-20261207-034)", () => {
  const profile = reducer(on, { type: "showProfile" });

  it("a tab switches in place and leaves the right panels alone, as a bot page's tabs do", () => {
    const withPanels: AppState = { ...profile, settingsOpen: true, personPanelId: "p1", activityOpen: true };
    const routines = reducer(withPanels, { type: "showProfileTab", tab: "routines" });
    expect(routines).toMatchObject({ activeView: "profile", settingsOpen: true, personPanelId: "p1", activityOpen: true });
    expect(routines.profileView).toMatchObject({ view: "profile", tab: "routines" });
    expect(currentProfileView(routines)).toBe("profile");
    // General is the first tab: kept as no tab at all
    expect(reducer(routines, { type: "showProfileTab", tab: "general" }).profileView.tab).toBeUndefined();
  });

  it("the Achievements tab is the achievements view, opened on All, the right panels left alone", () => {
    const start: AppState = { ...profile, settingsOpen: true, achievementsFocus: { category: "mastery", nonce: 4, achievementId: "first-words" } };
    const tab = reducer(start, { type: "showProfileTab", tab: "achievements" });
    expect(tab).toMatchObject({ activeView: "achievements", settingsOpen: true });
    expect(currentProfileView(tab)).toBe("achievements");
    expect(tab.achievementsFocus).toEqual({ category: "all", nonce: 5 });
    expect(reducer(tab, { type: "showProfileTab", tab: "knowledge" })).toMatchObject({ activeView: "profile", profileView: { view: "profile", tab: "knowledge" } });
  });

  it("a view the profile opens keeps its tab, so back lands on it", () => {
    const routinesTab = reducer(profile, { type: "showProfileTab", tab: "routines" });
    const logs = reducer(routinesTab, { type: "showProfile", view: "routines-logs" });
    expect(logs.profileView).toMatchObject({ view: "routines-logs", tab: "routines" });
    expect(reducer(logs, { type: "profileBack" }).profileView).toMatchObject({ view: "profile", tab: "routines" });
    // a routine's page goes back to Routines, then to the profile on its Routines tab
    const detail = reducer(routinesTab, { type: "showProfile", view: "routine-detail", routineId: "r1" });
    const routinesView = reducer(detail, { type: "profileBack" });
    expect(currentProfileView(routinesView)).toBe("routines");
    expect(reducer(routinesView, { type: "profileBack" }).profileView).toMatchObject({ view: "profile", tab: "routines" });
  });

  it("the gear's settings window opens over the tab on screen and closes back to it", () => {
    const knowledge = reducer(profile, { type: "showProfileTab", tab: "knowledge" });
    const settings = reducer(knowledge, { type: "showProfile", view: "profile-edit" });
    expect(currentProfileView(settings)).toBe("profile-edit");
    expect(settings.profileView.tab).toBe("knowledge");
    expect(reducer(settings, { type: "profileBack" }).profileView).toMatchObject({ view: "profile", tab: "knowledge" });
  });

  it("from the Achievements tab, the settings window closes back to it without moving its screen", () => {
    const tab = reducer(profile, { type: "showProfileTab", tab: "achievements" });
    const settings = reducer(tab, { type: "showProfile", view: "profile-edit" });
    expect(settings.profileView.tab).toBe("achievements");
    expect(settings.achievementsFocus.category).toBe("settings");
    const back = reducer(settings, { type: "profileBack" });
    expect(back.activeView).toBe("achievements");
    expect(currentProfileView(back)).toBe("achievements");
    // the screen follows only a new nonce: the same one keeps its filters and its open row
    expect(back.achievementsFocus).toEqual({ category: "all", nonce: settings.achievementsFocus.nonce });
  });

  it("lands on General when opened afresh, from an address or from the settings' address", () => {
    const routinesTab = reducer(profile, { type: "showProfileTab", tab: "routines" });
    expect(reducer(routinesTab, { type: "showProfile" }).profileView.tab).toBeUndefined();
    const away = run(routinesTab, { type: "showChat" }, { type: "showAchievements", category: "settings" });
    expect(currentProfileView(away)).toBe("profile-edit");
    expect(away.profileView.tab).toBeUndefined();
    expect(run(routinesTab, { type: "showChat" }, { type: "showProfile", view: "routines" }).profileView.tab).toBeUndefined();
    // back from the Achievements tab itself goes to General
    const fromAchievements = run(on, { type: "showAchievements" }, { type: "profileBack" });
    expect(currentProfileView(fromAchievements)).toBe("profile");
    expect(fromAchievements.profileView.tab).toBeUndefined();
  });

  it("a colleague's page has no tab", () => {
    expect(reducer(on, { type: "showProfile", personId: "pr_ada", tab: "routines" }).profileView.tab).toBeUndefined();
  });
});
