// My profile's own page (#6179; My profile v2, lot 1): which tabs show, what each one holds and names, without a store.
import { describe, expect, it } from "vitest";

import {
  levelProgress, PROFILE_TABS, profileTabSections, profileTabShown, profileTabs, publicCardView, recentRoutineRows, routinesDigest, shownTitleId, teamDigest, webhookDigest,
} from "./my-profile";
import type { Routine, RoutineRun } from "./routines";

const NOW = Date.UTC(2026, 10, 30, 15, 0);
const HOUR = 3_600_000;

describe("the profile's tabs (M-20261207-034, M-20261207-037, M-20261207-056)", () => {
  it("are General, Achievements, Routines, Knowledge and Analytics, in the mock-up's order", () => {
    expect(PROFILE_TABS).toEqual(["general", "achievements", "routines", "knowledge", "analytics"]);
    expect(profileTabs({ achievements: true })).toEqual([...PROFILE_TABS]);
  });

  it("hide Achievements where the server keeps none, unless it is the tab on screen", () => {
    expect(profileTabs({ achievements: false })).toEqual(["general", "routines", "knowledge", "analytics"]);
    expect(profileTabs({ achievements: false, current: "achievements" })).toEqual([...PROFILE_TABS]);
  });

  it("General holds the level card, My team and My computers; Achievements, Routines, Knowledge and Analytics their own", () => {
    const all = { remoteClient: false, achievementsReady: true };
    expect(profileTabSections("general", all)).toEqual(["level", "team", "computers"]);
    expect(profileTabSections("achievements", all)).toEqual(["achievements"]);
    expect(profileTabSections("routines", all)).toEqual(["routines"]);
    expect(profileTabSections("knowledge", all)).toEqual(["memory"]);
    expect(profileTabSections("analytics", all)).toEqual(["analytics"]);
  });

  it("hide My team on a remote client and the level card until the achievements are read; My computers always shows (D-20261202-017)", () => {
    expect(profileTabSections("general", { remoteClient: true, achievementsReady: true })).toEqual(["level", "computers"]);
    expect(profileTabSections("general", { remoteClient: false, achievementsReady: false })).toEqual(["team", "computers"]);
    expect(profileTabSections("general", { remoteClient: true, achievementsReady: false })).toEqual(["computers"]);
  });

  it("the achievements view is the Achievements tab; the profile and its settings window show the stored tab, General by default", () => {
    expect(profileTabShown("achievements", undefined)).toBe("achievements");
    expect(profileTabShown("achievements", "routines")).toBe("achievements");
    expect(profileTabShown("profile", undefined)).toBe("general");
    expect(profileTabShown("profile", "knowledge")).toBe("knowledge");
    expect(profileTabShown("profile-edit", "achievements")).toBe("achievements");
  });

  it("names the chosen title beside the name only while Show my title is on (M-20261207-041)", () => {
    expect(shownTitleId({ title: "rookie", showTitle: true })).toBe("rookie");
    expect(shownTitleId({ title: "rookie", showTitle: false })).toBeNull();
    expect(shownTitleId({ showTitle: true })).toBeNull();
  });
});

const routine = (id: string, extra: Partial<Routine> = {}): Routine => ({ id, name: id, botId: "ada", enabled: true, schedule: { type: "daily", time: "08:00", weekdays: [1] }, ...extra } as unknown as Routine);
const run = (id: string, routineId: string, hoursAgo: number, status: RoutineRun["status"]): RoutineRun =>
  ({ id, routineId, botId: "ada", status, scheduledFor: NOW - hoursAgo * HOUR, createdAt: NOW - hoursAgo * HOUR } as unknown as RoutineRun);

describe("the Routines section", () => {
  it("counts the week's settled runs and names the routine that runs next with its last run", () => {
    const routines = [routine("later", { nextRunAt: NOW + 30 * HOUR }), routine("soon", { nextRunAt: NOW + 2 * HOUR }), routine("paused", { enabled: false })];
    const runs = [run("a", "soon", 1, "completed"), run("b", "soon", 30, "failed"), run("c", "later", 50, "completed"), run("old", "soon", 9 * 24, "failed"), run("live", "later", 0, "running")];
    const digest = routinesDigest(routines, runs, NOW);
    expect(digest.figures).toEqual({ total: 3, succeeded: 2, failed: 1, rate: 67 });
    expect(digest.next?.id).toBe("soon");
    expect(digest.last?.id).toBe("a");
  });

  it("falls back to the first routine when none is scheduled, and to nothing without a routine", () => {
    expect(routinesDigest([routine("paused", { enabled: false })], [], NOW).next?.id).toBe("paused");
    const none = routinesDigest([], [], NOW);
    expect(none.next).toBeNull();
    expect(none.figures.rate).toBeNull();
  });

  it("names the routines that ran last, two of them, the latest run first (M-20261207-047)", () => {
    const routines = [routine("quiet", { nextRunAt: NOW + 40 * HOUR }), routine("older", { nextRunAt: NOW + HOUR }), routine("fresh")];
    const runs = [run("old", "older", 5, "completed"), run("new", "fresh", 1, "failed")];
    expect(recentRoutineRows(routines, runs).map((row) => [row.routine.id, row.last?.id])).toEqual([["fresh", "new"], ["older", "old"]]);
  });
});

describe("the webhooks digest (M-20261207-047)", () => {
  it("counts webhook calls this week, never a lifetime total, and stays hidden with no webhook", () => {
    expect(webhookDigest([], [], [], NOW)).toBeNull();
    const hooks = [
      { id: "wh-old", name: "Old", botId: "ada", enabled: false, lastReceivedAt: NOW - 10 * HOUR },
      { id: "wh-brief", name: "Inbound", botId: "ada", enabled: true, routineId: "soon", lastReceivedAt: NOW - HOUR },
      { id: "wh-extra", name: "Extra", botId: "nimbus", enabled: true, lastReceivedAt: NOW - 2 * HOUR },
    ];
    const routines = [routine("soon", { groupId: "crew" })];
    const runs = [
      { ...run("w1", "soon", 2, "completed"), triggerSource: "webhook" as const, webhookId: "wh-brief" },
      { ...run("w2", "soon", 3, "failed"), triggerSource: "webhook" as const, webhookId: "wh-brief" },
      { ...run("life", "soon", 1, "completed"), triggerSource: "schedule" as const },
      { ...run("old", "soon", 8 * 24, "completed"), triggerSource: "webhook" as const, webhookId: "wh-brief" },
    ];
    const digest = webhookDigest(hooks, routines, runs, NOW);
    expect(digest?.enabled).toBe(2);
    expect(digest?.rows).toEqual([
      { id: "wh-brief", name: "Inbound", botId: "ada", routineId: "soon", groupId: "crew", weekRuns: 2 },
      { id: "wh-extra", name: "Extra", botId: "nimbus", weekRuns: 0 },
    ]);
  });
});

describe("the My team section", () => {
  const bots = [
    { id: "pixel", name: "Pixel", section: "Design" },
    { id: "orion", name: "Orion", section: "Research" },
    { id: "nimbus", name: "Nimbus", section: "Research", activity: "waiting-on-you" as const },
    { id: "ada", name: "Ada", chiefOfStaff: true, activity: "working" as const },
    { id: "ghost", name: "Ghost", hidden: true },
  ];

  it("names the Primary Bot first, then who needs the person, and counts the rest with their teams", () => {
    const digest = teamDigest(bots);
    expect(digest.total).toBe(4);
    expect(digest.lead?.id).toBe("ada");
    expect(digest.shown.map((entry) => [entry.bot.id, entry.state, entry.lead])).toEqual([["ada", "working", true], ["nimbus", "waiting", false]]);
    expect(digest.more.map((bot) => bot.id)).toEqual(["orion", "pixel"]);
    expect(digest.teams).toBe(2);
  });

  it("on a server several people use, another person's Primary Bot is not the viewer's lead", () => {
    const shared = [{ id: "theirs", name: "Theirs", chiefOfStaff: true, ownerUserId: "someone" }, { id: "mine", name: "Mine", chiefOfStaff: true, ownerUserId: "me" }];
    expect(teamDigest(shared, "me").lead?.id).toBe("mine");
    expect(teamDigest([shared[0]!], "me").lead).toBeNull();
  });

  it("is empty without a visible bot", () => {
    expect(teamDigest([{ id: "ghost", name: "Ghost", hidden: true }])).toMatchObject({ total: 0, lead: null, shown: [], more: [], teams: 0 });
  });
});

describe("the level card and the card preview", () => {
  it("draws the bar from the level's own span", () => {
    expect(levelProgress({ points: 150, level: { level: 3, from: 100, to: 300 } })).toBe(25);
    expect(levelProgress({ points: 100, level: { level: 3, from: 100, to: 300 } })).toBe(0);
    expect(levelProgress({ points: 999, level: { level: 3, from: 100, to: 300 } })).toBe(100);
  });

  it("shows colleagues what the server's public card shows: each switch hides its part, a private card everything", () => {
    const base = { points: 3850, level: { level: 12, from: 3000, to: 4000 } };
    const settings = { showPoints: true, showTitle: true, toasts: true, native: false, public: true, title: "rookie" };
    expect(publicCardView({ ...base, settings })).toEqual({ title: "rookie", points: 3850, level: 12 });
    expect(publicCardView({ ...base, settings: { ...settings, showPoints: false } })).toEqual({ title: "rookie", points: null, level: null });
    expect(publicCardView({ ...base, settings: { ...settings, showTitle: false } })).toEqual({ title: null, points: 3850, level: 12 });
    expect(publicCardView({ ...base, settings: { ...settings, public: false } })).toEqual({ title: null, points: null, level: null });
  });
});
