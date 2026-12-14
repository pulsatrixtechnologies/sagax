// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";

import { USER_PREFERENCE_KEYS } from "../../shared/user-preferences";
import { SHARE_TEAM_INTRO_SEEN_KEY, markShareTeamIntroSeen, shareTeamIntroSeen } from "./share-team-intro";

describe("share team intro", () => {
  it("follows the person: the key is one of the synced preferences", () => {
    expect(USER_PREFERENCE_KEYS).toContain(SHARE_TEAM_INTRO_SEEN_KEY);
  });

  it("stays closed once the person dismisses it", () => {
    localStorage.removeItem(SHARE_TEAM_INTRO_SEEN_KEY);
    expect(shareTeamIntroSeen()).toBe(false);
    markShareTeamIntroSeen(new Date("2026-12-11T12:00:00.000Z"));
    expect(shareTeamIntroSeen()).toBe(true);
    expect(localStorage.getItem(SHARE_TEAM_INTRO_SEEN_KEY)).toBe("2026-12-11T12:00:00.000Z");
    markShareTeamIntroSeen(new Date("2026-12-12T12:00:00.000Z"));
    expect(localStorage.getItem(SHARE_TEAM_INTRO_SEEN_KEY)).toBe("2026-12-11T12:00:00.000Z");
  });
});
