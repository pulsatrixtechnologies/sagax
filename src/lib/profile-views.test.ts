// My profile's views (#6129): the 17 names of the approved mock-up
// (version 12), each one's parent (the mock-up's data-back), the page each
// grew from, and the `#profile` address.
import { describe, expect, it, vi } from "vitest";

import {
  PROFILE_VIEWS, isProfilePage, isProfileViewName, legacyProfileView, profileHashTarget, profileViewDepth, profileViewPage, profileViewParent,
  type ProfileViewName,
} from "./profile-views";

vi.mock("@/lib/routines-calendar-availability", () => ({ ROUTINES_CALENDAR_ENABLED: true }));

describe("profile views", () => {
  it("are the mock-up's 17 views, in its order", () => {
    expect(PROFILE_VIEWS).toEqual([
      "profile", "profile-edit", "achievements", "routines", "routines-calendar", "routines-logs", "routines-webhooks", "routine-detail",
      "team-map", "memory", "memory-map", "memory-tags", "memory-quality", "memory-note", "remote", "remote-sessions", "browse-bots",
    ]);
    expect(new Set(PROFILE_VIEWS).size).toBe(17);
  });

  it("go back to their own view for Edit profile, a routine, Webhooks and a note, else to the profile", () => {
    const own: Partial<Record<ProfileViewName, ProfileViewName>> = {
      "profile-edit": "profile", "routine-detail": "routines", "routines-webhooks": "routines", "memory-note": "memory",
    };
    for (const view of PROFILE_VIEWS) {
      const expected = view === "profile" ? null : own[view] ?? "profile";
      expect(profileViewParent(view), view).toBe(expected);
    }
    expect(profileViewDepth("profile")).toBe(0);
    expect(profileViewDepth("routines")).toBe(1);
    expect(profileViewDepth("routine-detail")).toBe(2);
    expect(profileViewDepth("memory-note")).toBe(2);
    expect(profileViewDepth("profile-edit")).toBe(1);
  });

  it("each show under the page they grew from, Edit profile under Achievements (D-20261202-019)", () => {
    expect(profileViewPage("profile")).toBe("profile");
    expect(profileViewPage("profile-edit")).toBe("achievements");
    expect(profileViewPage("routine-detail")).toBe("routines");
    expect(profileViewPage("memory-quality")).toBe("memory");
    expect(profileViewPage("remote")).toBe("remote-sessions");
    expect(profileViewPage("browse-bots")).toBe("browse-bots");
    for (const view of PROFILE_VIEWS) expect(isProfilePage(profileViewPage(view)), view).toBe(true);
    for (const other of ["chat", "code", "approvals", "apps"]) expect(isProfilePage(other)).toBe(false);
    expect(isProfileViewName("routines-calendar")).toBe(true);
    expect(isProfileViewName("settings")).toBe(false);
  });

  it("names the view a Tools page's own action opened", () => {
    const base = { routinesFocus: {}, achievementsFocus: { category: "all" }, profileView: { view: "profile" as ProfileViewName } };
    const routines = (routinesFocus: Record<string, string>) => legacyProfileView({ ...base, activeView: "routines", routinesFocus });
    expect(routines({})).toBe("routines");
    expect(routines({ view: "list" })).toBe("routines");
    expect(routines({ view: "calendar" })).toBe("routines-calendar");
    expect(routines({ section: "logs" })).toBe("routines-logs");
    // a routine's runs stay the run log; the routine alone, or its editor, is the address the store opens as the list plus the side panel
    expect(routines({ section: "logs", routineId: "r1" })).toBe("routines-logs");
    expect(routines({ routineId: "r1" })).toBe("routine-detail");
    expect(routines({ editRoutineId: "r1" })).toBe("routine-detail");
    expect(routines({ section: "webhooks" })).toBe("routines-webhooks");
    expect(legacyProfileView({ ...base, activeView: "achievements" })).toBe("achievements");
    expect(legacyProfileView({ ...base, activeView: "achievements", achievementsFocus: { category: "settings" } })).toBe("profile-edit");
    expect(legacyProfileView({ ...base, activeView: "team-map" })).toBe("team-map");
    expect(legacyProfileView({ ...base, activeView: "memory" })).toBe("memory");
    expect(legacyProfileView({ ...base, activeView: "remote-sessions" })).toBe("remote");
    expect(legacyProfileView({ ...base, activeView: "browse-bots" })).toBe("browse-bots");
    expect(legacyProfileView({ ...base, activeView: "profile" })).toBe("profile");
  });

  it("reads `#profile` and `#profile/<view>`, and nothing else", () => {
    expect(profileHashTarget("#profile")).toEqual({ view: "profile" });
    expect(profileHashTarget("#profile/")).toEqual({ view: "profile" });
    expect(profileHashTarget("#profile/routines-calendar")).toEqual({ view: "routines-calendar" });
    expect(profileHashTarget("#profile/profile-edit")).toEqual({ view: "profile-edit" });
    for (const other of ["", "#profile/nope", "#profile-edit", "#profiles", "#achievements", "#profile/routines/x"]) {
      expect(profileHashTarget(other), other).toBeNull();
    }
  });
});
