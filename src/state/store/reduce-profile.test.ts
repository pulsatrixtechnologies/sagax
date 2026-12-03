// My profile's view state (#6129, lot L1): showProfile and profileBack, and
// every Tools page action naming the view it opened, switch on and off.
import { describe, expect, it } from "vitest";

import { PROFILE_VIEWS, profileViewPage, profileViewParent, type ProfileViewName } from "@/lib/profile-views";
import { initialState, type Action, type AppState } from "./model";
import { reducer } from "./reducer";
import { currentProfileView } from "./reduce-profile";

const config = (profilePage: boolean | undefined) =>
  ({ features: { skillAuthoring: true, ...(profilePage === undefined ? {} : { profilePage }) } }) as AppState["config"];
const on: AppState = { ...initialState, connected: true, hydrated: true, selectedId: "ada", config: config(true) };
const off: AppState = { ...on, config: config(undefined) };
const run = (state: AppState, ...actions: Action[]) => actions.reduce(reducer, state);

describe("showProfile", () => {
  it("does nothing while the switch is off, or before the config is known", () => {
    expect(reducer(off, { type: "showProfile" })).toBe(off);
    expect(reducer(off, { type: "showProfile", view: "routines" })).toBe(off);
    const unknown = { ...on, config: null };
    expect(reducer(unknown, { type: "showProfile" })).toBe(unknown);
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
  for (const [state, label] of [[on, "switch on"], [off, "switch off"]] as const) {
    for (const [action, page, view] of cases) {
      it(`${label}: ${JSON.stringify(action)} opens ${page}, view ${view}`, () => {
        const next = reducer(state, action);
        expect(next.activeView).toBe(page);
        expect(next.profileView.view).toBe(view);
        expect(currentProfileView(next)).toBe(view);
      });
    }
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

  it("switch off: a Tools page opens exactly as before (its page, its focus), only the view is named", () => {
    const next = reducer(off, { type: "showRoutines", section: "logs", routineId: "r1" });
    expect(next.activeView).toBe("routines");
    expect(next.routinesFocus).toMatchObject({ section: "logs", routineId: "r1", nonce: 1 });
    const settings = reducer(off, { type: "showAchievements", category: "settings" });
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
