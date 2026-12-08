// @vitest-environment happy-dom
// No action lost (#6179; My profile v2, lot 1): every line of the redesign's inventory that the profile's own page and
// its settings carry, found where the approved mock-up puts it. The inventory is the list of what the Tools menu and
// the Achievements settings offered before the redesign; each row names what was there and where it is now: a tab's
// section or row, the Achievements tab, the profile settings window behind the gear.
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { currentProfileView } from "@/state/store/reduce-profile";
import { mountProfile, type MountedProfile, type ProfileFixture } from "./my-profile-fixture";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../lazy-profile-screens", () => {
  const page = (name: string) => () => createElement("div", { "data-stand-in": name });
  return { AchievementsScreen: page("achievements"), RemoteSessionsAdminPage: page("remote"), RoutinesPage: page("routines"), TeamMapPage: page("team-map") };
});
vi.mock("../memory-manager/MemoryProfilePage", () => ({ MemoryProfilePage: () => createElement("div", { "data-stand-in": "memory" }) }));
vi.mock("../lazy-bot-catalog", () => ({ BotCatalogPane: () => null }));

const { MyProfileHost } = await import("./MyProfileHost");

let page: MountedProfile | null = null;
const open = async (view: "profile" | "profile-edit", fixture: ProfileFixture = {}) => { page = await mountProfile(MyProfileHost, view, fixture); return page; };
afterEach(() => { page?.unmount(); page = null; });

/** The Tools menu's pages (the menu's five entries): each is on a tab of the profile, and its control opens the page. */
const TOOLS_PAGES = [
  { was: "Tools › Routines", tab: "routines", section: "routines", label: "Routines", control: '[data-my-profile-open="routines"]', opens: "routines" },
  { was: "Tools › Memory", tab: "knowledge", section: "knowledge", label: "What your bots know and follow", control: '[data-bot-profile-row="memory"] [data-card-row-open]', opens: "memory" },
  { was: "Tools › Team map", tab: "general", section: "team", label: "My team", control: '[data-my-profile-open="team-map"]', opens: "team-map" },
  { was: "Tools › Remote sessions", tab: "general", section: "computers", label: "My computers", control: '[data-my-profile-open="remote"]', opens: "remote" },
] as const;

/** The Achievements page's Settings (its gear and its ☰ menu's Settings): those rows, plus the fanfare switch and the
 * animated avatar switch, now in the profile settings window behind the profile's gear. */
const CARD_SETTINGS = [
  { was: "Title (No title or one earned)", row: '[data-settings-row="achievements.title"] [aria-haspopup]' },
  { was: "Show my points", row: '[role="switch"][aria-label="Show my points"]' },
  { was: "Show my title", row: '[role="switch"][aria-label="Show my title"]' },
  { was: "Show my points to colleagues", row: '[role="switch"][aria-label="Show my points to colleagues"]' },
  { was: "Animated avatar", row: '[data-settings-row="my-profile.avatar"] [role="switch"][aria-label="Animated avatar"]' },
  { was: "Unlock banners", row: '[role="switch"][aria-label="Unlock banners"]' },
  { was: "Sound when you earn an achievement", row: '[role="switch"][aria-label="Sound when you earn an achievement"]' },
  { was: "System notification in the background", row: '[role="switch"][aria-label="System notification in the background"]' },
] as const;

describe("inventory: the Tools menu's pages, from the profile", () => {
  it.each(TOOLS_PAGES)("$was is on the $tab tab, under $label, and opens the page", async ({ tab, section, label, control, opens }) => {
    const mounted = await open("profile");
    await mounted.click(`[data-my-profile-tab="${tab}"]`);
    const block = mounted.container.querySelector(`[data-my-profile-section="${section}"]`)!;
    expect(block.querySelector("h3")?.textContent).toBe(label);
    await mounted.click(`[data-my-profile-section="${section}"] ${control}`);
    expect(currentProfileView(mounted.state())).toBe(opens);
  });

  it("Tools › Achievements is the Achievements tab, the Achievements screen on it", async () => {
    const mounted = await open("profile");
    await mounted.click('[data-my-profile-tab="achievements"]');
    expect(currentProfileView(mounted.state())).toBe("achievements");
    expect(mounted.container.querySelector('[data-my-profile-panel="achievements"] [data-stand-in="achievements"]')).not.toBeNull();
  });

  it("keeps each page's own rule: Team map hidden on a remote client, Achievements where the server keeps some", async () => {
    const remote = await open("profile", { remoteClient: true });
    expect(remote.container.querySelector('[data-my-profile-section="team"]')).toBeNull();
    remote.unmount();
    const older = await open("profile", { data: "none" });
    expect(older.container.querySelector('[data-my-profile-tab="achievements"]')).toBeNull();
  });

  it("Remote sessions, an organization's page, is My computers for everyone: reduced without an organization", async () => {
    const solo = await open("profile", { organization: false });
    expect(solo.container.querySelector('[data-my-profile-section="computers"] [data-bot-profile-row]')).not.toBeNull();
  });

  it("Close is the banner's round close", async () => {
    const mounted = await open("profile");
    await mounted.click("[data-my-profile-close]");
    expect(mounted.state().activeView).toBe("chat");
  });
});

const settingsWindow = () => document.body.querySelector('[data-bot-page-modal="my-profile-settings"]');

describe("inventory: the Achievements settings, in the profile settings window", () => {
  it("the Settings button and the ☰ menu's Settings are the profile's gear (M-20261207-041)", async () => {
    const mounted = await open("profile");
    await mounted.click("[data-my-profile-settings]");
    expect(currentProfileView(mounted.state())).toBe("profile-edit");
    expect(settingsWindow()?.querySelector('[data-settings-group="achievements.settings"]')).not.toBeNull();
  });

  it.each(CARD_SETTINGS)("$was is in the profile settings window", async ({ row }) => {
    await open("profile-edit");
    expect(settingsWindow()?.querySelector(row), row).not.toBeNull();
  });

  it("the level, the points, the streak and the unlocked count are in the profile's head and its General tab", async () => {
    const { container } = await open("profile");
    for (const figure of ["[data-my-profile-level]", "[data-my-profile-points]", "[data-my-profile-streak]", "[data-my-profile-unlocked]"]) expect(container.querySelector(figure), figure).not.toBeNull();
  });
});

describe("inventory: the profile's own empty state", () => {
  it("draws every section with nothing in it, and where to start", async () => {
    const mounted = await open("profile", { data: "empty" });
    expect(mounted.container.querySelectorAll("[data-my-profile-section] [data-page-empty]")).toHaveLength(2);
    expect(mounted.container.querySelector("[data-my-profile-add-computer]")).not.toBeNull();
    await mounted.click('[data-my-profile-tab="routines"]');
    expect(mounted.container.querySelectorAll("[data-my-profile-section] [data-page-empty]")).toHaveLength(1);
    expect(mounted.container.querySelector("[data-my-profile-new-routine]")).not.toBeNull();
    // Knowledge's Memory row stays, with what shows there once the bots write notes
    await mounted.click('[data-my-profile-tab="knowledge"]');
    expect(mounted.container.querySelector('[data-bot-profile-row="memory"] [data-card-row-open]')).not.toBeNull();
  });
});
