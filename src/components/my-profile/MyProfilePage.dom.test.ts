// @vitest-environment happy-dom
// My profile's own page (#6179; My profile v2, lot 1 [M-20261207-034, M-20261207-037, M-20261207-041,
// M-20261207-056]): the head (the banner button, the gear and Close, no pencil; the name with the title beside it while it shows; the
// line; the figures; the photo's own control), the tabs (General, Achievements, Routines, Knowledge) switched in
// place, each tab's lines opening what they show, a view going back to the tab it was opened from, the sections that
// hide (My team on a remote client, Achievements where the server keeps none), the reduced My computers of a server
// without an organization (D-20261202-017), the empty states, and the frame: no second bar, Escape closes.
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ACHIEVEMENTS } from "../../../shared/achievements-catalog";
import { isMacPlatform } from "@/lib/keyboard-shortcuts";
import { currentProfileView } from "@/state/store/reduce-profile";
import { mountProfile, PIN, profileSnapshot, usageFixture, type MountedProfile } from "./my-profile-fixture";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The other views' pages come with their lots: a stand-in each, so a click's landing is what is read.
// Memory's slot loads MemoryProfilePage itself (not the Tools page above). The real page opens the named note and,
// when that read fails, leaves for the notes list, which hides the click's landing once the chunk is already warm.
/** The Achievements stand-in's own back step: what it has open in place (an achievement). */
const achievementsStep = vi.hoisted(() => ({ open: 0 }));
vi.mock("../lazy-profile-screens", async () => {
  const { createElement: element } = await import("react");
  const { useProfileInnerBack } = await import("./ProfileViewFrame");
  const page = (name: string) => () => element("div", { "data-stand-in": name });
  const AchievementsScreen = () => {
    useProfileInnerBack(() => { if (achievementsStep.open === 0) return false; achievementsStep.open -= 1; return true; });
    return element("div", { "data-stand-in": "achievements" });
  };
  return { AchievementsScreen, RemoteSessionsAdminPage: page("remote"), RoutinesPage: page("routines"), TeamMapPage: page("team-map") };
});
vi.mock("../memory-manager/MemoryProfilePage", () => ({
  MemoryProfilePage: () => createElement("div", { "data-stand-in": "memory" }),
}));
vi.mock("../lazy-bot-catalog", () => ({ BotCatalogPane: () => null }));

const { MyProfileHost } = await import("./MyProfileHost");

let page: MountedProfile | null = null;
const open = async (fixture: Parameters<typeof mountProfile>[2] = {}) => { page = await mountProfile(MyProfileHost, "profile", fixture); return page; };
afterEach(() => { page?.unmount(); page = null; achievementsStep.open = 0; });

const text = (root: ParentNode, selector: string) => root.querySelector(selector)?.textContent ?? null;
const sections = (root: ParentNode) => [...root.querySelectorAll("[data-my-profile-section]")].map((node) => node.getAttribute("data-my-profile-section"));
const rows = (root: ParentNode, section: string) => [...root.querySelectorAll(`[data-my-profile-section="${section}"] [data-bot-profile-row]`)].map((node) => node.getAttribute("data-bot-profile-row"));
const tabs = (root: ParentNode) => [...root.querySelectorAll("[data-my-profile-tab]")].map((tab) => [tab.getAttribute("data-my-profile-tab"), tab.textContent, tab.getAttribute("aria-selected")]);
const panel = (root: ParentNode) => root.querySelector("[role=tabpanel]")?.getAttribute("data-my-profile-panel");
const view = (mounted: MountedProfile) => currentProfileView(mounted.state());
const settingsWindow = () => document.body.querySelector('[data-bot-page-modal="my-profile-settings"]');
const tab = (mounted: MountedProfile, id: string) => mounted.click(`[data-my-profile-tab="${id}"]`);

describe("My profile: the head", () => {
  it("draws the banner with its button, the gear and Close (no pencil), the name with its title, the line and the figures", async () => {
    const { container } = await open();
    const snapshot = profileSnapshot("full");
    expect(container.querySelector("[data-my-profile-banner]")).not.toBeNull();
    // the banner button joined the gear (M-20261207-034); the gear and Close stay, in that order
    expect([...container.querySelectorAll("[data-my-profile-banner-bar] button")].map((button) => button.getAttribute("aria-label"))).toEqual(["Edit banner", "Profile settings", "Close"]);
    expect(container.querySelector("[data-my-profile-edit]")).toBeNull();
    expect(text(container, "[data-my-profile-name]")).toBe("Sam Rivera");
    expect(text(container, "[data-my-profile-title]")).toBe("Rookie");
    // the title sits beside the name, in the heading, never in the grey line
    expect(text(container, "[data-my-profile-heading]")).toBe("Sam Rivera·Rookie");
    expect(text(container, "[data-my-profile-line]")).toBe(`Level ${snapshot.level.level} · 4 bots`);
    expect(container.querySelector("[data-my-profile-points]")?.getAttribute("aria-label")).toBe(`${snapshot.points} points`);
    expect(container.querySelector("[data-my-profile-streak]")?.getAttribute("aria-label")).toBe("6-day streak");
    expect(text(container, "[data-my-profile-unlocked]")).toBe(`12 / ${ACHIEVEMENTS.length}`);
  });

  it("names no title while Show my title is off (M-20261207-041)", async () => {
    const { container } = await open({ settings: { showTitle: false } });
    expect(container.querySelector("[data-my-profile-title]")).toBeNull();
    expect(text(container, "[data-my-profile-heading]")).toBe("Sam Rivera");
    expect(text(container, "[data-my-profile-line]")).not.toContain("Rookie");
  });

  it("uses the app catalog for the unlocked figure when the server catalog differs", async () => {
    const snapshot = profileSnapshot("full");
    snapshot.count += 1;
    snapshot.unlockedCount += 1;
    snapshot.items.push({ id: "future-achievement", current: 1, target: 1, unlockedAt: Date.now() });
    const { container } = await open({ snapshot });
    expect(text(container, "[data-my-profile-unlocked]")).toBe(`12 / ${ACHIEVEMENTS.length}`);
  });

  it("the gear opens the profile's own settings window, never Sagax's settings; the round close goes back to the chat", async () => {
    const mounted = await open();
    await mounted.click("[data-my-profile-settings]");
    expect(view(mounted)).toBe("profile-edit");
    expect(mounted.state().appSettingsOpen).toBe(false);
    expect(settingsWindow()?.querySelector("h2")?.textContent).toBe("Profile settings");
    // the profile stays drawn behind it
    expect(mounted.container.querySelector("[data-my-profile-head]")).not.toBeNull();
    await mounted.click('[data-bot-page-modal="my-profile-settings"] [data-dialog-close]');
    expect(view(mounted)).toBe("profile");
    expect(settingsWindow()).toBeNull();
    await mounted.click("[data-my-profile-close]");
    expect(mounted.state().activeView).toBe("chat");
  });

  it.each([{ key: "Escape" }, { key: "[", metaKey: isMacPlatform(), ctrlKey: !isMacPlatform() }])("closes Sagax's Settings (the photo's crop) before leaving the profile with $key", async (shortcut) => {
    const mounted = await open();
    await mounted.send({ type: "toggleAppSettings", open: true, section: "account" });
    await mounted.press(shortcut);
    expect(mounted.state().appSettingsOpen).toBe(false);
    expect(view(mounted)).toBe("profile");
    await mounted.press(shortcut);
    expect(mounted.state().activeView).toBe(shortcut.key === "Escape" ? "chat" : "profile");
  });

  it("is drawn in the profile's frame alone: no second bar, and Escape closes", async () => {
    const mounted = await open();
    expect(mounted.container.querySelector("[data-profile-frame]")?.getAttribute("data-profile-view")).toBe("profile");
    expect(mounted.container.querySelector("[data-my-profile-bar]")).toBeNull();
    expect(mounted.container.querySelector("[data-profile-frame-bar]")).toBeNull();
    await mounted.press({ key: "Escape" });
    expect(mounted.state().activeView).toBe("chat");
  });

  it("a click on the photo opens the same menu on an organization server", async () => {
    const mounted = await open({ viewer: { principalId: "pr_sam", operator: false, profileManagedBy: "perspicax", name: "Sam Rivera", avatarUrl: "/api/people/pr_sam/avatar" } });
    const photo = mounted.container.querySelector<HTMLElement>("[data-my-profile-photo] [data-my-profile-avatar]");
    expect(photo?.getAttribute("aria-label")).toBe("Change your photo");
    expect(photo?.className).toContain("size-[88px]");
    await mounted.click("[data-my-profile-avatar]");
    const menu = document.body.querySelector("[data-my-profile-avatar-menu]");
    expect(menu?.textContent).toContain("Upload an image");
    expect(menu?.textContent).toContain("Upload an animated avatar");
    expect(menu?.textContent).toContain("Back to my initials");
  });

  it("opens that same menu for the operator of a personal server, and leaves Sagax's settings closed", async () => {
    const mounted = await open();
    await mounted.click("[data-my-profile-avatar]");
    expect(document.body.querySelector("[data-my-profile-avatar-menu]")?.textContent).toContain("Upload an image");
    expect(mounted.state().appSettingsOpen).toBe(false);
  });

  it("opens that same menu for another member on their own profile", async () => {
    const mounted = await open({ viewer: { principalId: "pr_sam", operator: false, name: "Sam Rivera" } });
    await mounted.click("[data-my-profile-photo] [data-my-profile-avatar]");
    expect(document.body.querySelector("[data-my-profile-avatar-upload]")).not.toBeNull();
    expect(document.body.querySelector("[data-my-profile-avatar-initials]")).toBeNull();
  });
});

describe("My profile: the tabs", () => {
  it("are General, Achievements, Routines, Knowledge and Analytics, General first, holding the level card, My team and My computers", async () => {
    const { container } = await open();
    const snapshot = profileSnapshot("full");
    expect(tabs(container)).toEqual([["general", "General", "true"], ["achievements", "Achievements", "false"], ["routines", "Routines", "false"], ["knowledge", "Knowledge", "false"], ["analytics", "Analytics", "false"]]);
    expect(container.querySelector("[role=tablist]")?.getAttribute("aria-label")).toBe("My profile sections");
    expect(panel(container)).toBe("general");
    expect(text(container, "[data-my-profile-level] strong")).toBe(`Level ${snapshot.level.level}`);
    expect(container.querySelector("[data-my-profile-level] [role=progressbar]")).not.toBeNull();
    expect(sections(container)).toEqual(["team", "computers"]);
    expect([...container.querySelectorAll("[data-my-profile-open]")].map((pill) => [pill.getAttribute("data-my-profile-open"), pill.textContent])).toEqual([
      ["team-map", "4 bots · Open the map"],
      ["remote", "3 computers · Open"],
    ]);
    // Browse Bots is not a section of the profile (D-20261202-021)
    expect(container.textContent).not.toContain("Browse Bots");
  });

  it("each tab switches in place, the profile's view and head kept", async () => {
    const mounted = await open();
    const head = mounted.container.querySelector("[data-my-profile-head]");
    for (const [id, shown] of [["routines", "profile"], ["knowledge", "profile"], ["achievements", "achievements"], ["general", "profile"]] as const) {
      await tab(mounted, id);
      expect(panel(mounted.container), id).toBe(id);
      expect(view(mounted), id).toBe(shown);
      expect(mounted.container.querySelector(`[data-my-profile-tab="${id}"]`)?.getAttribute("aria-selected"), id).toBe("true");
      expect(mounted.container.querySelector("[data-my-profile-head]"), id).toBe(head);
    }
  });

  it("Achievements shows the Achievements screen, and the Achievements view is that tab (M-20261207-037)", async () => {
    const mounted = await open();
    await tab(mounted, "achievements");
    expect(mounted.container.querySelector('[data-my-profile-panel="achievements"] [data-stand-in="achievements"]')).not.toBeNull();
    await mounted.send({ type: "showChat" });
    await mounted.send({ type: "showAchievements", category: "mastery" });
    expect(view(mounted)).toBe("achievements");
    expect(mounted.container.querySelector('[data-my-profile-tab="achievements"]')?.getAttribute("aria-selected")).toBe("true");
    expect(mounted.container.querySelector("[data-my-profile-head]")).not.toBeNull();
  });

  it("on the Achievements tab, Escape closes what the screen has open, then the profile; a window over it closes first", async () => {
    const mounted = await open();
    await tab(mounted, "achievements");
    achievementsStep.open = 1;
    await mounted.press({ key: "Escape" });
    expect(achievementsStep.open).toBe(0);
    expect(view(mounted)).toBe("achievements");
    await mounted.send({ type: "toggleAppSettings", open: true, section: "account" });
    achievementsStep.open = 1;
    await mounted.press({ key: "Escape" });
    expect(mounted.state().appSettingsOpen).toBe(false);
    expect(achievementsStep.open).toBe(1);
    await mounted.press({ key: "Escape" });
    expect(achievementsStep.open).toBe(0);
    await mounted.press({ key: "Escape" });
    expect(mounted.state().activeView).toBe("chat");
  });

  it("Routines holds the week's digest; its pill and each line open what they show", async () => {
    const mounted = await open();
    await tab(mounted, "routines");
    expect(sections(mounted.container)).toEqual(["routines"]);
    expect(text(mounted.container, '[data-my-profile-open="routines"]')).toBe("4 runs in 7 days · Open");
    expect(rows(mounted.container, "routines")).toEqual(["runs", "r-brief"]);
    expect(text(mounted.container, '[data-bot-profile-row="runs"]')).toContain("75% succeeded3 of 4 runs · 1 failed run to look at");
    expect(text(mounted.container, '[data-bot-profile-row="r-brief"]')).toContain("Morning brief");
    // M-20261207-047: the row opens the bot's side panel on that routine, and the profile stays.
    await mounted.click('[data-bot-profile-row="r-brief"] [data-card-row-open]');
    expect(view(mounted)).toBe("profile");
    expect(mounted.state()).toMatchObject({
      activeView: "profile", settingsOpen: true, selectedId: "ada",
      botActivityTarget: { botId: "ada", itemId: "routine:r-brief" },
    });
  });

  it("Escape closes the side panel first, then the profile (M-20261207-047)", async () => {
    const mounted = await open();
    await tab(mounted, "routines");
    await mounted.click('[data-bot-profile-row="r-brief"] [data-card-row-open]');
    expect(mounted.state().settingsOpen).toBe(true);
    await mounted.press({ key: "Escape" });
    expect(mounted.state().settingsOpen).toBe(false);
    expect(mounted.state().activeView).toBe("profile");
    await mounted.press({ key: "Escape" });
    expect(mounted.state().activeView).toBe("chat");
  });

  it("Knowledge is headed for all of it, never Memory: Memory is its first row, then today's digest (M-20261207-056)", async () => {
    const mounted = await open();
    await tab(mounted, "knowledge");
    const knowledge = mounted.container.querySelector('[data-my-profile-section="knowledge"]')!;
    expect(knowledge.querySelector("h3")?.textContent).toBe("What your bots know and follow");
    // Lot 11 [M-20261207-056]: Global rules and Skills are rows of this tab, after Memory's digest.
    // Lot 12 [M-20261207-056]: Library sits between them. The row was absent until a person-wide read existed.
    expect(rows(mounted.container, "knowledge")).toEqual(["memory", "proposals", "pinned", "rules", "library", "skills"]);
    expect(text(mounted.container, '[data-bot-profile-row="memory"]')).toContain("MemoryWhat your bots know about you · 128 notes");
    expect(text(mounted.container, '[data-bot-profile-row="proposals"]')).toContain("2 proposals to review");
    expect(text(mounted.container, '[data-bot-profile-row="pinned"]')).toContain("Release checklistPinned · Ada's memory · changed 2 hr ago");
  });

  it("each line opens what it shows, and back lands on the tab it was opened from", async () => {
    const mounted = await open();
    const cases: Array<[string, string, string, (state: ReturnType<MountedProfile["state"]>) => unknown, unknown]> = [
      ["routines", '[data-bot-profile-row="runs"] [data-card-row-open]', "routines-logs", () => null, null],
      ["general", '[data-my-profile-section="team"] [data-bot-profile-row="more"] [data-card-row-open]', "team-map", () => null, null],
      ["general", '[data-bot-profile-row="host:host-1"] [data-card-row-open]', "remote", () => null, null],
      ["knowledge", '[data-bot-profile-row="memory"] [data-card-row-open]', "memory", () => null, null],
      ["knowledge", '[data-bot-profile-row="proposals"] [data-card-row-open]', "memory", () => null, null],
      ["knowledge", '[data-bot-profile-row="pinned"] [data-card-row-open]', "memory-note", (state) => state.profileView.noteId, PIN],
    ];
    for (const [from, selector, target, read, expected] of cases) {
      await mounted.send({ type: "showProfile" });
      await tab(mounted, from);
      await mounted.click(selector);
      expect(view(mounted), selector).toBe(target);
      expect(read(mounted.state()), selector).toBe(expected);
      await mounted.click("[data-profile-frame-back]");
      if (view(mounted) !== "profile") await mounted.click("[data-profile-frame-back]");
      expect(view(mounted), selector).toBe("profile");
      expect(panel(mounted.container), selector).toBe(from);
    }
  });

  it("a bot of My team opens its panel on Activity; the more row stayed on the Team map above (M-20261207-047)", async () => {
    const mounted = await open();
    await mounted.click('[data-bot-profile-row="ada"] [data-card-row-open]');
    expect(view(mounted)).toBe("profile");
    expect(mounted.state()).toMatchObject({
      activeView: "profile", settingsOpen: true, selectedId: "ada",
      botPanelTab: { botId: "ada", tab: "activity" },
    });
  });

  it("a room's routine opens the room's panel, and a webhook row opens the routine it starts", async () => {
    const mounted = await open({
      groups: [{ id: "crew", name: "Crew", threadId: "t-crew", memberIds: ["ada"], messages: [] } as never],
      routines: [{ id: "r-room", name: "Room check", botId: "ada", groupId: "crew", enabled: true, schedule: { type: "daily", time: "09:00", weekdays: [1] } } as never],
      webhooks: [{ id: "wh-brief", name: "Inbound brief", botId: "ada", routineId: "r-brief", enabled: true, endpointId: "ep", prompt: "", runOn: "local", createdAt: 0, updatedAt: 0, deliveryCount: 9 } as never],
    });
    await tab(mounted, "routines");
    expect(sections(mounted.container)).toEqual(["routines", "webhooks"]);
    expect(text(mounted.container, '[data-my-profile-open="routines-webhooks"]')).toContain("1 webhook");
    await mounted.click('[data-bot-profile-row="r-room"] [data-card-row-open]');
    expect(mounted.state()).toMatchObject({
      activeView: "profile", settingsOpen: true, selectedId: "crew",
      botActivityTarget: { botId: "ada", itemId: "routine:r-room" },
    });
    await mounted.send({ type: "toggleSettings", open: false });
    await mounted.click('[data-bot-profile-row="wh-brief"] [data-card-row-open]');
    expect(mounted.state().botActivityTarget).toEqual({ botId: "ada", itemId: "routine:r-brief" });
    expect(mounted.state().activeView).toBe("profile");
  });

  it("each pill opens its section's view", async () => {
    const mounted = await open();
    for (const [from, target] of [["general", "team-map"], ["general", "remote"], ["routines", "routines"]] as const) {
      await mounted.send({ type: "showProfile" });
      await tab(mounted, from);
      await mounted.click(`[data-my-profile-open="${target}"]`);
      expect(view(mounted), target).toBe(target);
    }
  });

  it("hides My team on a remote client", async () => {
    const { container } = await open({ remoteClient: true });
    expect(sections(container)).toEqual(["computers"]);
  });

  it("without an organization, My computers lists this person's own computers and paired phones only", async () => {
    const mounted = await open({ organization: false });
    expect(rows(mounted.container, "computers")).toEqual(["computer:0", "phone:1", "more"]);
    expect(text(mounted.container, '[data-bot-profile-row="computer:0"]')).toContain("Studio MacComputerLast opened");
    expect(text(mounted.container, '[data-bot-profile-row="phone:1"]')).toContain("Pocket phonePhoneLast opened 5 hr ago");
    const computers = mounted.container.querySelector('[data-my-profile-section="computers"]')!;
    expect(computers.textContent).toContain("3 computers");
    expect(computers.querySelectorAll("button, [data-card-row-open]")).toHaveLength(0);
    expect(computers.textContent).not.toContain("· Open");
    // the organization's lists are never asked there
    expect(mounted.asked).not.toContain("/api/admin/remote-sessions/hosts");
    expect(mounted.asked).not.toContain("/api/me/desktop-bridge");
  });

  it("without an organization, the My computers view stays on this person's computers (L13, D-20261202-017)", async () => {
    const mounted = await open({ organization: false });
    await mounted.send({ type: "showProfile", view: "remote" });
    expect(view(mounted)).toBe("remote");
    expect(mounted.container.querySelector("[data-profile-frame][data-profile-view='remote']")).not.toBeNull();
    expect(mounted.container.querySelector("[data-stand-in]")).toBeNull();
  });
});

describe("My profile: with nothing yet", () => {
  it("draws each tab's empty state, with its pill and no figure", async () => {
    const mounted = await open({ data: "empty" });
    const { container } = mounted;
    expect(sections(container)).toEqual(["team", "computers"]);
    expect([...container.querySelectorAll("[data-page-empty-title]")].map((title) => title.textContent)).toEqual(["No bot yet", "No computer is enrolled for unattended access."]);
    expect([...container.querySelectorAll("[data-my-profile-open]")].map((pill) => pill.textContent)).toEqual(["Open the map", "Open"]);
    expect(text(container, "[data-my-profile-line]")).toBe("Level 1");
    await tab(mounted, "routines");
    expect(text(container, "[data-page-empty-title]")).toBe("No schedules yet.");
    expect(text(container, '[data-my-profile-open="routines"]')).toBe("Open");
    await tab(mounted, "knowledge");
    // The rules, library and skills rows stay at zero, so add still has a place (M-20261207-056).
    // Lot 12: Library is always on this tab. This mount has no signed-in id, so the count stays the hint.
    expect(rows(container, "knowledge")).toEqual(["memory", "rules", "library", "skills"]);
    expect(text(container, '[data-bot-profile-row="library"]')).toContain("Your bots and your group chats");
    expect(text(container, '[data-bot-profile-row="library"]')).not.toContain("documents");
    expect(text(container, '[data-bot-profile-row="memory"]')).toContain("What your bots know about you · Your bots' notes show here once they write some.");
    expect(text(container, '[data-bot-profile-row="rules"]')).toContain("0 rules every bot follows");
    expect(text(container, '[data-bot-profile-row="skills"]')).toContain("0 installed");
  });

  it("the empty states' buttons open their view", async () => {
    const mounted = await open({ data: "empty" });
    await mounted.click("[data-my-profile-add-computer]");
    expect(view(mounted)).toBe("remote");
    await mounted.send({ type: "showProfile" });
    await tab(mounted, "routines");
    await mounted.click("[data-my-profile-new-routine]");
    expect(view(mounted)).toBe("routines");
  });

  it("without an organization and without a device, My computers says so in its own words", async () => {
    const { container } = await open({ data: "empty", organization: false });
    expect(text(container, '[data-my-profile-section="computers"] [data-page-empty-title]')).toBe("No computer or phone yet.");
    expect(container.querySelector("[data-my-profile-add-computer]")).toBeNull();
  });

  it("on a server from before achievements and the summary: no level, no gear, no Achievements tab, the Memory row alone", async () => {
    const mounted = await open({ data: "none" });
    const { container } = mounted;
    expect(tabs(container).map(([id]) => id)).toEqual(["general", "routines", "knowledge", "analytics"]);
    expect(sections(container)).toEqual(["team", "computers"]);
    expect(container.querySelector("[data-my-profile-level]")).toBeNull();
    expect(container.querySelector("[data-my-profile-stats]")).toBeNull();
    expect(container.querySelector("[data-my-profile-settings]")).toBeNull();
    expect([...container.querySelectorAll("[data-my-profile-banner-bar] button")].map((button) => button.getAttribute("aria-label"))).toEqual(["Close"]);
    await tab(mounted, "knowledge");
    // An older server has no rules, library or skills route: the rows stay, without a number (M-20261207-056).
    // Lot 12: Library stays on the tab. A missing route leaves the hint, with no count.
    expect(rows(container, "knowledge")).toEqual(["memory", "rules", "library", "skills"]);
    expect(text(container, '[data-bot-profile-row="library"]')).toContain("Your bots and your group chats");
    expect(text(container, '[data-bot-profile-row="library"]')).not.toContain("documents");
    expect(text(container, '[data-bot-profile-row="memory"] [data-card-row-open]')).toContain("What your bots know about you");
    expect(text(container, '[data-bot-profile-row="memory"]')).not.toContain("notes");
    expect(text(container, '[data-bot-profile-row="rules"]')).toContain("Add, change or remove");
    expect(text(container, '[data-bot-profile-row="rules"]')).not.toContain("rules every bot");
    expect(text(container, '[data-bot-profile-row="skills"]')).not.toContain("installed");
  });
});

describe("My profile: the Analytics tab (lot 13, M-20261207-034)", () => {
  it("draws the person's own tiles, the per-day activity and each bot's share, from the routes they already read", async () => {
    const mounted = await open();
    await tab(mounted, "analytics");
    const container = mounted.container;
    expect(container.querySelector("[data-my-profile-section='analytics']")).not.toBeNull();
    // the range switch: 7, 30 and 90 days, 30 on screen
    expect([...container.querySelectorAll("[data-my-analytics-days]")].map((button) => [button.getAttribute("data-my-analytics-days"), button.getAttribute("aria-pressed")])).toEqual([
      ["7", "false"], ["30", "true"], ["90", "false"],
    ]);
    // the messages tile counts the person's own turns; the hours tile reads the route's own figures
    expect(text(container, "[data-my-analytics-tile='messages']")).toContain(usageFixture.total.turns.toLocaleString("en-US"));
    expect(text(container, "[data-my-analytics-tile='hours']")).toContain("12.5");
    // the streak tile is the achievements snapshot's own streak
    expect(text(container, "[data-my-analytics-tile='streak']")).toContain("6");
    // no "tasks finished" tile: the mock-up's figure has no source
    expect(container.querySelector("[data-my-analytics-tile='tasks']")).toBeNull();
    // the chart has one bar per day of the range
    const bars = container.querySelectorAll("[data-my-analytics-chart] [role=img] > div");
    expect(bars).toHaveLength(30);
    // the bots, most first
    expect(rows(container, "analytics")).toEqual(["ada", "nimbus"]);
    expect(text(container, '[data-bot-profile-row="ada"]')).toContain("600 messages");
    expect(text(container, '[data-bot-profile-row="ada"]')).toContain("60 %");
  });

  it("asks GET /api/me/usage for the range on screen, and refetches when the range changes", async () => {
    const mounted = await open();
    await tab(mounted, "analytics");
    const asks = () => mounted.asked.filter((path) => path.startsWith("/api/me/usage?"));
    expect(asks()).toHaveLength(1);
    expect(asks()[0]).toContain("groupBy=day");
    await mounted.click("[data-my-analytics-days='7']");
    expect(asks()).toHaveLength(2);
    const range = new URL(`http://localhost${asks()[1]}`).searchParams;
    expect(range.get("groupBy")).toBe("day");
    expect(Math.round((Date.parse(range.get("to")!) - Date.parse(range.get("from")!)) / 86_400_000)).toBe(6);
  });

  it("is empty when the server answers nothing, and never shows a card of zeros", async () => {
    const mounted = await open({ data: "empty" });
    await tab(mounted, "analytics");
    const container = mounted.container;
    expect(container.querySelector("[data-my-analytics-empty]")).not.toBeNull();
    expect(container.querySelector("[data-my-analytics-tiles]")).toBeNull();
    expect(container.querySelector("[data-my-analytics-chart]")).toBeNull();
    // the range switch stays, so the person can look at another range
    expect(container.querySelectorAll("[data-my-analytics-days]")).toHaveLength(3);
  });
});
