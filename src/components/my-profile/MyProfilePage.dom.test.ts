// @vitest-environment happy-dom
// My profile's own page (#6179, the approved mock-up version 12): the head (banner buttons, name, line, figures, level
// card), the five sections in order with their pills, each line opening what it shows, the sections that hide (My
// team on a remote client, Achievements on a server that keeps none), the reduced My computers of a server without an
// organization (D-20261202-017), the empty states, and the frame: no second bar, Escape closes.
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ACHIEVEMENTS } from "../../../shared/achievements-catalog";
import { isMacPlatform } from "@/lib/keyboard-shortcuts";
import { currentProfileView } from "@/state/store/reduce-profile";
import { mountProfile, PIN, profileSnapshot, type MountedProfile } from "./my-profile-fixture";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The other views' pages come with their lots: a stand-in each, so a click's landing is what is read.
// Memory's slot loads MemoryProfilePage itself (not the Tools page above). The real page opens the named note and,
// when that read fails, leaves for the notes list, which hides the click's landing once the chunk is already warm.
vi.mock("../lazy-screens", () => {
  const page = (name: string) => () => createElement("div", { "data-stand-in": name });
  return { AchievementsScreen: page("achievements"), MemoryManagerPanel: page("memory"), RemoteSessionsAdminPage: page("remote"), RoutinesPage: page("routines"), TeamMapPage: page("team-map") };
});
vi.mock("../memory-manager/MemoryProfilePage", () => ({
  MemoryProfilePage: () => createElement("div", { "data-stand-in": "memory" }),
}));
vi.mock("../lazy-bot-catalog", () => ({ BotCatalogPane: () => null }));

const { MyProfileHost } = await import("./MyProfileHost");

let page: MountedProfile | null = null;
const open = async (fixture: Parameters<typeof mountProfile>[2] = {}) => { page = await mountProfile(MyProfileHost, "profile", fixture); return page; };
afterEach(() => { page?.unmount(); page = null; });

const text = (root: ParentNode, selector: string) => root.querySelector(selector)?.textContent ?? null;
const sections = (root: ParentNode) => [...root.querySelectorAll("[data-my-profile-section]")].map((node) => node.getAttribute("data-my-profile-section"));
const rows = (root: ParentNode, section: string) => [...root.querySelectorAll(`[data-my-profile-section="${section}"] [data-bot-profile-row]`)].map((node) => node.getAttribute("data-bot-profile-row"));
const view = (mounted: MountedProfile) => currentProfileView(mounted.state());

describe("My profile: the head", () => {
  it("draws the banner with Edit profile, Settings and Close, the name, the line, the figures and the level card", async () => {
    const { container } = await open();
    const snapshot = profileSnapshot("full");
    expect(container.querySelector("[data-my-profile-banner]")).not.toBeNull();
    expect([...container.querySelectorAll("[data-my-profile-banner-bar] button")].map((button) => button.getAttribute("aria-label"))).toEqual(["Edit profile", "Settings", "Close"]);
    expect(text(container, "[data-my-profile-name]")).toBe("Sam Rivera");
    expect(text(container, "[data-my-profile-line]")).toBe(`Level ${snapshot.level.level} · Title: Rookie · 4 bots`);
    expect(container.querySelector("[data-my-profile-points]")?.getAttribute("aria-label")).toBe(`${snapshot.points} points`);
    expect(container.querySelector("[data-my-profile-streak]")?.getAttribute("aria-label")).toBe("6-day streak");
    expect(text(container, "[data-my-profile-unlocked]")).toBe(`12 / ${ACHIEVEMENTS.length}`);
    expect(text(container, "[data-my-profile-level] strong")).toBe(`Level ${snapshot.level.level}`);
    expect(container.querySelector("[data-my-profile-level] [role=progressbar]")).not.toBeNull();
  });

  it("uses the app catalog for both unlocked figures when the server catalog differs", async () => {
    const snapshot = profileSnapshot("full");
    snapshot.count += 1;
    snapshot.unlockedCount += 1;
    snapshot.items.push({ id: "future-achievement", current: 1, target: 1, unlockedAt: Date.now() });

    const { container } = await open({ snapshot });
    expect.soft(text(container, "[data-my-profile-unlocked]")).toBe(`12 / ${ACHIEVEMENTS.length}`);
    expect(text(container, '[data-my-profile-open="achievements"]')).toBe(`12 of ${ACHIEVEMENTS.length} · See all`);
  });

  it.each([{ key: "Escape" }, { key: "[", metaKey: isMacPlatform(), ctrlKey: !isMacPlatform() }])("closes Settings before leaving the profile with $key", async (shortcut) => {
    const mounted = await open();
    await mounted.click("[data-my-profile-settings]");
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

  it("the pencil opens Edit profile, the gear opens Settings and the round close goes back to the chat", async () => {
    const mounted = await open();
    await mounted.click("[data-my-profile-settings]");
    expect(mounted.state().appSettingsOpen).toBe(true);
    await mounted.click("[data-my-profile-edit]");
    expect(view(mounted)).toBe("profile-edit");
    await mounted.send({ type: "showProfile" });
    await mounted.click("[data-my-profile-close]");
    expect(mounted.state().activeView).toBe("chat");
  });
});

describe("My profile: the sections", () => {
  it("are five, in order, each with its figure and its pill", async () => {
    const { container } = await open();
    expect(sections(container)).toEqual(["achievements", "routines", "team", "memory", "computers"]);
    expect([...container.querySelectorAll("[data-my-profile-open]")].map((pill) => [pill.getAttribute("data-my-profile-open"), pill.textContent])).toEqual([
      ["achievements", `12 of ${ACHIEVEMENTS.length} · See all`],
      ["routines", "4 runs in 7 days · Open"],
      ["team-map", "4 bots · Open the map"],
      ["memory", "128 notes · Open"],
      ["remote", "3 computers · Open"],
    ]);
    // Browse Bots is not a section of the profile (D-20261202-021)
    expect(container.textContent).not.toContain("Browse Bots");
  });

  it("each pill opens its section's view", async () => {
    const mounted = await open();
    for (const target of ["achievements", "routines", "team-map", "memory", "remote"] as const) {
      await mounted.send({ type: "showProfile" });
      await mounted.click(`[data-my-profile-open="${target}"]`);
      expect(view(mounted), target).toBe(target);
    }
  });

  it("names two or three lines per section", async () => {
    const { container } = await open();
    expect(container.querySelectorAll("[data-recent-achievement]")).toHaveLength(3);
    expect(rows(container, "routines")).toEqual(["runs", "next"]);
    expect(text(container, '[data-bot-profile-row="runs"]')).toContain("75% succeeded3 of 4 runs · 1 failed run to look at");
    expect(text(container, '[data-bot-profile-row="next"]')).toContain("Morning brief");
    expect(rows(container, "team")).toEqual(["ada", "nimbus", "more"]);
    expect(text(container, '[data-bot-profile-row="ada"]')).toContain("AdaLead · Primary Bot · Auto● Working");
    expect(text(container, '[data-bot-profile-row="nimbus"]')).toContain("Research · Auto● Needs you");
    expect(text(container, '[data-my-profile-section="team"] [data-bot-profile-row="more"]')).toContain("2 more botsOrion, Pixel · 2 teams");
    expect(rows(container, "memory")).toEqual(["proposals", "pinned"]);
    expect(text(container, '[data-bot-profile-row="proposals"]')).toContain("2 proposals to review");
    expect(text(container, '[data-bot-profile-row="pinned"]')).toContain("Release checklistPinned · Ada's memory · changed 2 hr ago");
    expect(rows(container, "computers")).toEqual(["device:studio", "host:host-1", "more"]);
    expect(text(container, '[data-bot-profile-row="device:studio"]')).toContain("Studio MacComputer · This device● Online now");
    expect(text(container, '[data-bot-profile-row="host:host-1"]')).toContain("demo-serverLinux · Unattended● Online now");
    expect(text(container, '[data-my-profile-section="computers"] [data-bot-profile-row="more"]')).toContain("1 more devicePocket phone");
  });

  it("each line opens what it shows", async () => {
    const mounted = await open();
    const cases: Array<[string, string, (state: ReturnType<MountedProfile["state"]>) => unknown, unknown]> = [
      ['[data-bot-profile-row="runs"] [data-card-row-open]', "routines-logs", () => null, null],
      ['[data-bot-profile-row="next"] [data-card-row-open]', "routine-detail", (state) => state.profileView.routineId, "r-brief"],
      ['[data-bot-profile-row="ada"] [data-card-row-open]', "team-map", () => null, null],
      ['[data-my-profile-section="team"] [data-bot-profile-row="more"] [data-card-row-open]', "team-map", () => null, null],
      ['[data-bot-profile-row="proposals"] [data-card-row-open]', "memory", () => null, null],
      ['[data-bot-profile-row="pinned"] [data-card-row-open]', "memory-note", (state) => state.profileView.noteId, PIN],
      ['[data-bot-profile-row="host:host-1"] [data-card-row-open]', "remote", () => null, null],
      ["[data-recent-achievement] button", "achievements", (state) => state.achievementsFocus.achievementId, profileSnapshot("full").recent[0]],
    ];
    for (const [selector, target, read, expected] of cases) {
      await mounted.send({ type: "showProfile" });
      await mounted.click(selector);
      expect(view(mounted), selector).toBe(target);
      expect(read(mounted.state()), selector).toBe(expected);
    }
  });

  it("hides My team on a remote client", async () => {
    const { container } = await open({ remoteClient: true });
    expect(sections(container)).toEqual(["achievements", "routines", "memory", "computers"]);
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
  it("draws each section's empty state, with its pill and no figure", async () => {
    const { container } = await open({ data: "empty" });
    expect(sections(container)).toEqual(["achievements", "routines", "team", "memory", "computers"]);
    expect([...container.querySelectorAll("[data-page-empty-title]")].map((title) => title.textContent)).toEqual([
      "No achievement yet", "No schedules yet.", "No bot yet", "No memory sources yet.", "No computer is enrolled for unattended access.",
    ]);
    expect([...container.querySelectorAll("[data-my-profile-open]")].map((pill) => pill.textContent)).toEqual([`0 of ${ACHIEVEMENTS.length} · See all`, "Open", "Open the map", "Open", "Open"]);
    expect(container.querySelectorAll("[data-bot-profile-row]")).toHaveLength(0);
    expect(text(container, "[data-my-profile-line]")).toBe("Level 1");
  });

  it("the empty states' buttons open their view", async () => {
    const mounted = await open({ data: "empty" });
    await mounted.click("[data-my-profile-new-routine]");
    expect(view(mounted)).toBe("routines");
    await mounted.send({ type: "showProfile" });
    await mounted.click("[data-my-profile-add-computer]");
    expect(view(mounted)).toBe("remote");
  });

  it("without an organization and without a device, My computers says so in its own words", async () => {
    const { container } = await open({ data: "empty", organization: false });
    expect(text(container, '[data-my-profile-section="computers"] [data-page-empty-title]')).toBe("No computer or phone yet.");
    expect(container.querySelector("[data-my-profile-add-computer]")).toBeNull();
  });

  it("on a server from before achievements and the summary: no level, no pencil, and the pills alone", async () => {
    const { container } = await open({ data: "none" });
    expect(sections(container)).toEqual(["routines", "team", "memory", "computers"]);
    expect(container.querySelector("[data-my-profile-level]")).toBeNull();
    expect(container.querySelector("[data-my-profile-stats]")).toBeNull();
    expect(container.querySelector("[data-my-profile-edit]")).toBeNull();
    expect(text(container, '[data-my-profile-open="memory"]')).toBe("Open");
    expect(container.querySelector('[data-my-profile-section="memory"] [data-page-empty]')).toBeNull();
    expect(container.querySelector("[data-my-profile-settings]")).not.toBeNull();
  });
});
