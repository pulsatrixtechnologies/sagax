// Refs #5722 (mockup A): the room composer's "@" list offers the viewer's own
// team, the bots' sidebar section, as one row after the bots. A team belongs
// to a person, so the room's team of another person is never offered, and a
// tag for it reaches exactly those bots, the way @all reaches everyone.
import { describe, expect, it } from "vitest";
import { setLocale } from "./i18n";
import { roomMentionTeams } from "./room-teams";
import { mentionRowDescription } from "./mentions";
import { roomRespondersForComposer } from "./group-routing";

const bot = (id: string, name: string, section?: string, ownerUserId?: string) =>
  ({ id, name, section, ownerUserId } as unknown as import("@/state/store").Bot);

const members = [
  bot("vesta", "Vesta", "Sales"),
  bot("atlas", "Atlas", "Sales"),
  bot("boreal", "Boreal", "Support"),
  { ...bot("hidden-one", "Ghost", "Sales"), hidden: true },
];

describe("roomMentionTeams (Refs #5722)", () => {
  it("offers each team the viewer has bots in, once, counting its visible bots", () => {
    const teams = roomMentionTeams(members, () => true);
    expect(teams.map((team) => team.name)).toEqual(["Sales", "Support"]);
    expect(teams[0]?.count).toBe(2);
  });

  it("offers a team only when a viewer bot is filed under it", () => {
    const shared = [
      bot("ana-1", "Atlas", "Sales", "ana"),
      bot("ben-1", "Birch", "Sales", "ben"),
    ];
    expect(roomMentionTeams(shared, (member) => member.ownerUserId === "ana").map((team) => team.name)).toEqual(["Sales"]);
    expect(roomMentionTeams(shared, () => false)).toEqual([]);
  });

  it("never offers a team with no visible bot in it", () => {
    const hiddenOnly = [{ ...members[0]!, hidden: true }];
    expect(roomMentionTeams(hiddenOnly, () => true)).toEqual([]);
  });
});

describe("the team row's line (Refs #5722)", () => {
  it("counts the team's bots, in the locale t() answers in", () => {
    setLocale("en");
    expect(mentionRowDescription({ kind: "team", count: 1 })).toContain("1");
    expect(mentionRowDescription({ kind: "team", count: 2 })).toBe("2 bots of your team in this room");
    setLocale("fr");
    expect(mentionRowDescription({ kind: "team", count: 2 })).toBe("2 bots de ton équipe dans cette salle");
  });
});

describe("the team tag the composer writes (Refs #5722)", () => {
  it("routes like the room's existing tag: every visible bot of the viewer's team", () => {
    const shared = [
      { id: "ana-1", name: "Atlas", section: "Sales", ownerUserId: "ana" },
      { id: "ben-1", name: "Birch", section: "Sales", ownerUserId: "ben" },
      { id: "ana-2", name: "Aster", section: "Sales", ownerUserId: "ana" },
    ];
    const mentionsOnly = { defaultResponder: { kind: "mentions" } } as const;
    expect(roomRespondersForComposer("@Sales ready", shared, mentionsOnly, "ana").map((member) => member.id))
      .toEqual(["ana-1", "ana-2"]);
  });
});