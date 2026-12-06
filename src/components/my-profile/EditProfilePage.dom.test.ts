// @vitest-environment happy-dom
// Edit profile (#6179, the approved mock-up version 12, D-20261202-019): the card preview as a colleague sees it, then
// the six settings that were the Achievements page's Settings, each saving as it did; Done, back and Escape return to
// the profile; `#achievements/settings` and the Achievements settings action land here.
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { currentProfileView } from "@/state/store/reduce-profile";
import { mountProfile, profileSnapshot, type MountedProfile, type ProfileFixture } from "./my-profile-fixture";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../lazy-screens", () => {
  const page = (name: string) => () => createElement("div", { "data-stand-in": name });
  return { AchievementsScreen: page("achievements"), MemoryManagerPanel: page("memory"), RemoteSessionsAdminPage: page("remote"), RoutinesPage: page("routines"), TeamMapPage: page("team-map") };
});
vi.mock("../lazy-bot-catalog", () => ({ BotCatalogPane: () => null }));

const { MyProfileHost } = await import("./MyProfileHost");

let page: MountedProfile | null = null;
const open = async (fixture: ProfileFixture = {}) => { page = await mountProfile(MyProfileHost, "profile-edit", fixture); return page; };
afterEach(() => { page?.unmount(); page = null; });

const view = (mounted: MountedProfile) => currentProfileView(mounted.state());
const groups = (root: ParentNode) => [...root.querySelectorAll("[data-settings-group]")].map((group) => [group.getAttribute("data-settings-group"), group.querySelector("h3")?.textContent]);
const settingNames = (root: ParentNode, group: string) => [...root.querySelectorAll(`[data-settings-group="${group}"] [data-settings-rowkind] [id]`)].map((label) => label.textContent);
const toggle = (name: string) => `[role="switch"][aria-label="${name}"]`;

describe("Edit profile", () => {
  it("is a view of the frame: the title row with Done as its one primary action, back to the profile", async () => {
    const mounted = await open();
    const frame = mounted.container.querySelector("[data-profile-frame]")!;
    expect(frame.getAttribute("data-profile-view")).toBe("profile-edit");
    expect(frame.querySelector("[data-page-header] h1")?.textContent).toBe("Edit profile");
    expect(frame.querySelector("[data-page-subtitle]")?.textContent).toBe("What colleagues see on your card and how unlocks reach you.");
    const actions = frame.querySelectorAll("[data-page-actions] button");
    expect([...actions].map((button) => button.textContent)).toEqual(["Done"]);
    expect(actions[0]!.className).toContain("ui-button-primary");
    // the frame's own bar, never the host's too; its back says where it goes
    expect(mounted.container.querySelector("[data-my-profile-bar]")).toBeNull();
    expect(frame.querySelector("[data-profile-frame-back]")?.getAttribute("aria-label")).toBe("My profile");
  });

  it("holds the preview card, Your card (Title and three switches) and When you unlock one (two switches)", async () => {
    const { container } = await open();
    expect(groups(container)).toEqual([["my-profile.preview", "How colleagues see you"], ["achievements.settings", "Your card"], ["achievements.notifications", "When you unlock one"]]);
    expect(settingNames(container, "achievements.settings")).toEqual(["Title", "Show my points", "Show my title", "Show my points to colleagues"]);
    expect(settingNames(container, "achievements.notifications")).toEqual(["Unlock banners", "System notification in the background"]);
    expect(container.querySelectorAll('[role="switch"]')).toHaveLength(5);
    // each setting says what it does under its name, in the page (no info button to open)
    expect(container.querySelector('[data-settings-row="achievements.title"]')?.textContent).toContain("Shown under your name. Titles come from achievements.");
    expect(container.querySelector('[data-settings-group="achievements.notifications"]')?.textContent).toContain("When the app is not in front, your computer shows the unlock.");
  });

  it("saves each switch as the Achievements settings did", async () => {
    const mounted = await open();
    for (const name of ["Show my points", "Show my title", "Show my points to colleagues", "Unlock banners"]) await mounted.click(toggle(name));
    expect(mounted.saved).toEqual([{ showPoints: false }, { showTitle: false }, { public: false }, { toasts: false }]);
    expect(mounted.container.querySelector(toggle("Show my points"))?.getAttribute("aria-checked")).toBe("false");
  });

  it("previews the card as a colleague sees it, following each switch", async () => {
    const snapshot = profileSnapshot("full");
    const mounted = await open();
    const preview = () => mounted.container.querySelector("[data-my-profile-preview]")!.textContent;
    expect(preview()).toBe(`SRSam RiveraRookie·${snapshot.points} points·Level ${snapshot.level.level}`);
    await mounted.click(toggle("Show my title"));
    expect(preview()).toBe(`SRSam Rivera${snapshot.points} points·Level ${snapshot.level.level}`);
    await mounted.click(toggle("Show my points"));
    expect(preview()).toBe("SRSam RiveraColleagues see your name only.");
  });

  it("shows no title choice until a title is earned", async () => {
    const { container } = await open({ data: "empty" });
    expect(settingNames(container, "achievements.settings")).toEqual(["Show my points", "Show my title", "Show my points to colleagues"]);
  });

  it("Done, the round back and Escape each go back to the profile", async () => {
    const mounted = await open();
    await mounted.click("[data-my-profile-edit-done]");
    expect(view(mounted)).toBe("profile");
    await mounted.click("[data-my-profile-edit]");
    await mounted.click("[data-profile-frame-back]");
    expect(view(mounted)).toBe("profile");
    await mounted.click("[data-my-profile-edit]");
    await mounted.press({ key: "Escape" });
    expect(view(mounted)).toBe("profile");
  });

  it("is where the Achievements settings action and its address land (D-20261202-019, D-20261202-020)", async () => {
    const mounted = await open();
    await mounted.send({ type: "showChat" });
    await mounted.send({ type: "showAchievements", category: "settings" });
    expect(view(mounted)).toBe("profile-edit");
    expect(mounted.container.querySelector("[data-my-profile-edit]")).toBeNull();
    expect(mounted.container.querySelector('[data-settings-group="achievements.settings"]')).not.toBeNull();
  });

  it("says so where the server keeps no achievements", async () => {
    const { container } = await open({ data: "none" });
    expect(container.querySelector("[data-achievements-unavailable]")?.textContent).toBe("This server does not keep achievements yet.Your card settings come back once it does.");
    expect(container.querySelectorAll('[role="switch"]')).toHaveLength(0);
    expect(container.querySelector("[data-my-profile-preview]")).toBeNull();
  });
});
