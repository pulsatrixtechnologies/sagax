// @vitest-environment happy-dom
// No action lost (#6179): every line of the redesign's inventory that the profile's own page and Edit profile carry,
// found where the approved mock-up (version 12) puts it. The inventory is the list of what the Tools menu and the
// Achievements settings offered before the redesign; each row names what was there and where it is now.
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { currentProfileView } from "@/state/store/reduce-profile";
import { mountProfile, type MountedProfile, type ProfileFixture } from "./my-profile-fixture";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../lazy-screens", () => {
  const page = (name: string) => () => createElement("div", { "data-stand-in": name });
  return { AchievementsScreen: page("achievements"), MemoryManagerPanel: page("memory"), RemoteSessionsAdminPage: page("remote"), RoutinesPage: page("routines"), TeamMapPage: page("team-map") };
});
vi.mock("../lazy-bot-catalog", () => ({ BotCatalogPane: () => null }));

const { MyProfileHost } = await import("./MyProfileHost");

let page: MountedProfile | null = null;
const open = async (view: "profile" | "profile-edit", fixture: ProfileFixture = {}) => { page = await mountProfile(MyProfileHost, view, fixture); return page; };
afterEach(() => { page?.unmount(); page = null; });

/** The Tools menu's pages (the menu's five entries): each is a section of the profile whose pill opens the page. */
const TOOLS_PAGES = [
  { was: "Tools › Routines", section: "routines", label: "Routines", opens: "routines" },
  { was: "Tools › Memory", section: "memory", label: "Memory", opens: "memory" },
  { was: "Tools › Team map", section: "team", label: "My team", opens: "team-map" },
  { was: "Tools › Remote sessions", section: "computers", label: "My computers", opens: "remote" },
  { was: "Tools › Achievements", section: "achievements", label: "Achievements", opens: "achievements" },
] as const;

/** The Achievements page's Settings (its gear and its ☰ menu's Settings): the six settings, now in Edit profile. */
const CARD_SETTINGS = [
  { was: "Title (No title or one earned)", row: '[data-settings-row="achievements.title"] [aria-haspopup]' },
  { was: "Show my points", row: '[role="switch"][aria-label="Show my points"]' },
  { was: "Show my title", row: '[role="switch"][aria-label="Show my title"]' },
  { was: "Show my points to colleagues", row: '[role="switch"][aria-label="Show my points to colleagues"]' },
  { was: "Unlock banners", row: '[role="switch"][aria-label="Unlock banners"]' },
  { was: "System notification in the background", row: '[role="switch"][aria-label="System notification in the background"]' },
] as const;

describe("inventory: the Tools menu's pages, from the profile", () => {
  it.each(TOOLS_PAGES)("$was is the section $label, whose pill opens the page", async ({ section, label, opens }) => {
    const mounted = await open("profile");
    const block = mounted.container.querySelector(`[data-my-profile-section="${section}"]`)!;
    expect(block.querySelector("h3")?.textContent).toBe(label);
    await mounted.click(`[data-my-profile-section="${section}"] [data-my-profile-open]`);
    expect(currentProfileView(mounted.state())).toBe(opens);
  });

  it("keeps each page's own rule: Team map hidden on a remote client, Achievements once the server's are read", async () => {
    const remote = await open("profile", { remoteClient: true });
    expect(remote.container.querySelector('[data-my-profile-section="team"]')).toBeNull();
    remote.unmount();
    const older = await open("profile", { data: "none" });
    expect(older.container.querySelector('[data-my-profile-section="achievements"]')).toBeNull();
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

describe("inventory: the Achievements settings, in Edit profile", () => {
  it("the Settings button and the ☰ menu's Settings are the profile's pencil", async () => {
    const mounted = await open("profile");
    await mounted.click("[data-my-profile-edit]");
    expect(currentProfileView(mounted.state())).toBe("profile-edit");
    expect(mounted.container.querySelector('[data-settings-group="achievements.settings"]')).not.toBeNull();
  });

  it.each(CARD_SETTINGS)("$was is in Edit profile", async ({ row }) => {
    const mounted = await open("profile-edit");
    expect(mounted.container.querySelector(row), row).not.toBeNull();
  });

  it("the level, the points, the streak and the unlocked count are in the profile's head", async () => {
    const { container } = await open("profile");
    for (const figure of ["[data-my-profile-level]", "[data-my-profile-points]", "[data-my-profile-streak]", "[data-my-profile-unlocked]"]) expect(container.querySelector(figure), figure).not.toBeNull();
  });
});

describe("inventory: the profile's own empty state", () => {
  it("draws every section with nothing in it, and where to start", async () => {
    const { container } = await open("profile", { data: "empty" });
    expect(container.querySelectorAll("[data-my-profile-section] [data-page-empty]")).toHaveLength(5);
    expect(container.querySelector("[data-my-profile-new-routine]")).not.toBeNull();
    expect(container.querySelector("[data-my-profile-add-computer]")).not.toBeNull();
  });
});
