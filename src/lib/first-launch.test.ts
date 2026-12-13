import { describe, expect, it } from "vitest";

import { firstLaunchBeats, firstLaunchWhatsNew, invitationsOnFirstLaunch } from "./first-launch";

describe("first launch", () => {
  it("offers the language on the way in, then the chat, with no what's-new wall", () => {
    expect(firstLaunchBeats({ dictation: true, reel: true })).toEqual(["hello", "engines", "permissions", "bot"]);
    expect(firstLaunchBeats({ dictation: false, reel: true })).not.toContain("reel");
    expect(firstLaunchBeats({ hosted: true, reel: true, dictation: false })).toEqual(["hello", "bot"]);
    expect(firstLaunchWhatsNew({
      version: "1.2.3",
      seenVersion: null,
      previouslyInstalled: false,
      dev: false,
    })).toEqual({ show: false, seenVersion: "1.2.3" });
  });

  it("keeps invitations on settings for an admin of a team, and nowhere else", () => {
    expect(invitationsOnFirstLaunch({ admin: true, team: true })).toBe("settings");
    expect(invitationsOnFirstLaunch({ admin: true, team: false })).toBe("none");
    expect(invitationsOnFirstLaunch({ admin: false, team: true })).toBe("none");
    expect(invitationsOnFirstLaunch({})).toBe("none");
  });
});
