// @vitest-environment happy-dom
// The profile settings window (#6179, D-20261202-019; My profile v2, lot 1, M-20261207-041): the `profile-edit` view
// draws the profile with the window over it, in the bot page's dialog shell: the card preview as a colleague sees it,
// then the settings that were the Achievements page's Settings, plus the fanfare switch, each saving as it did, the head's title following
// "Show my title" at once; its close, Escape and a press outside go back to the profile on the tab it was opened from;
// `#achievements/settings` and the Achievements settings action land here.
import { createElement } from "react";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { currentProfileView } from "@/state/store/reduce-profile";
import { mountProfile, profileSnapshot, type MountedProfile, type ProfileFixture } from "./my-profile-fixture";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../lazy-profile-screens", () => {
  const page = (name: string) => () => createElement("div", { "data-stand-in": name });
  return { AchievementsScreen: page("achievements"), RemoteSessionsAdminPage: page("remote"), RoutinesPage: page("routines"), TeamMapPage: page("team-map") };
});
vi.mock("../lazy-bot-catalog", () => ({ BotCatalogPane: () => null }));

const { MyProfileHost } = await import("./MyProfileHost");

let page: MountedProfile | null = null;
const open = async (fixture: ProfileFixture = {}) => { page = await mountProfile(MyProfileHost, "profile-edit", fixture); return page; };
afterEach(() => { page?.unmount(); page = null; });

const view = (mounted: MountedProfile) => currentProfileView(mounted.state());
const settingsWindow = () => document.body.querySelector<HTMLElement>('[data-bot-page-modal="my-profile-settings"]');
const groups = (root: ParentNode) => [...root.querySelectorAll("[data-settings-group]")].map((group) => [group.getAttribute("data-settings-group"), group.querySelector("h3")?.textContent]);
const settingNames = (root: ParentNode, group: string) => [...root.querySelectorAll(`[data-settings-group="${group}"] [data-settings-rowkind] [id]`)].map((label) => label.textContent);
const toggle = (name: string) => `[data-bot-page-modal="my-profile-settings"] [role="switch"][aria-label="${name}"]`;
const escapeInWindow = () => act(async () => { settingsWindow()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });

describe("the profile settings window", () => {
  it("is a window over the profile, in the bot page's dialog shell, holding the profile's settings only", async () => {
    const mounted = await open();
    expect(mounted.container.querySelector("[data-profile-frame]")?.getAttribute("data-profile-view")).toBe("profile-edit");
    // the profile is drawn behind it, on General
    expect(mounted.container.querySelector("[data-my-profile-head]")).not.toBeNull();
    expect(mounted.container.querySelector('[data-my-profile-tab="general"]')?.getAttribute("aria-selected")).toBe("true");
    const window = settingsWindow()!;
    expect(window.getAttribute("role")).toBe("dialog");
    expect(window.getAttribute("aria-modal")).toBe("true");
    expect(window.querySelector("h2")?.textContent).toBe("Profile settings");
    expect(window.querySelector("[data-bot-page-modal-header] p")?.textContent).toBe("Only your profile. Sagax's settings stay in the account menu.");
    // never the old page's bar or Done: the window's close is its way out
    expect(mounted.container.querySelector("[data-my-profile-bar]")).toBeNull();
    expect(mounted.container.querySelector("[data-my-profile-edit-done]")).toBeNull();
    expect(window.querySelector("[data-dialog-close]")).not.toBeNull();
  });

  it("holds the preview card, Your card (Title and four switches) and When you unlock one (banner, fanfare, system notification)", async () => {
    await open();
    const window = settingsWindow()!;
    expect(groups(window)).toEqual([["my-profile.preview", "How colleagues see you"], ["achievements.settings", "Your card"], ["achievements.notifications", "When you unlock one"]]);
    expect(settingNames(window, "achievements.settings")).toEqual(["Title", "Show my points", "Show my title", "Show my points to colleagues", "Animated avatar"]);
    expect(settingNames(window, "achievements.notifications")).toEqual(["Unlock banners", "Sound when you earn an achievement", "System notification in the background"]);
    expect(window.querySelectorAll('[role="switch"]')).toHaveLength(7);
    expect(window.querySelector(toggle("Animated avatar"))?.getAttribute("aria-checked")).toBe("true");
    // each setting says what it does under its name (no info button to open)
    expect(window.querySelector('[data-settings-row="achievements.title"]')?.textContent).toContain("Shown under your name. Titles come from achievements.");
    expect(window.querySelector('[data-settings-group="achievements.notifications"]')?.textContent).toContain("When the app is not in front, your computer shows the unlock.");
  });

  it("saves each switch as the Achievements settings did", async () => {
    const mounted = await open();
    for (const name of ["Show my points", "Show my title", "Show my points to colleagues", "Unlock banners", "Sound when you earn an achievement"]) await mounted.click(toggle(name));
    expect(mounted.saved).toEqual([{ showPoints: false }, { showTitle: false }, { public: false }, { toasts: false }, { sound: false }]);
    expect(document.body.querySelector(toggle("Show my points"))?.getAttribute("aria-checked")).toBe("false");
  });

  it("saves the animated avatar switch on the card, on unless the person turns it off", async () => {
    const mounted = await open();
    expect(document.body.querySelector(toggle("Animated avatar"))?.getAttribute("aria-checked")).toBe("true");
    await mounted.click(toggle("Animated avatar"));
    expect(mounted.saved.at(-1)).toEqual({ avatar: { animate: false } });
    expect(document.body.querySelector(toggle("Animated avatar"))?.getAttribute("aria-checked")).toBe("false");
    await mounted.click(toggle("Animated avatar"));
    expect(mounted.saved.at(-1)).toEqual({ avatar: { animate: true } });
    expect(document.body.querySelector(toggle("Animated avatar"))?.getAttribute("aria-checked")).toBe("true");
  });

  it("previews the card as a colleague sees it and shows the title beside the name, each following the switches (M-20261207-041)", async () => {
    const snapshot = profileSnapshot("full");
    const mounted = await open();
    const preview = () => settingsWindow()!.querySelector("[data-my-profile-preview]")!.textContent;
    const title = () => mounted.container.querySelector("[data-my-profile-title]")?.textContent ?? null;
    expect(preview()).toBe(`SRSam RiveraRookie·${snapshot.points} points·Level ${snapshot.level.level}`);
    expect(title()).toBe("Rookie");
    await mounted.click(toggle("Show my title"));
    expect(preview()).toBe(`SRSam Rivera${snapshot.points} points·Level ${snapshot.level.level}`);
    expect(title()).toBeNull();
    await mounted.click(toggle("Show my points"));
    expect(preview()).toBe("SRSam RiveraColleagues see your name only.");
    await mounted.click(toggle("Show my title"));
    expect(title()).toBe("Rookie");
  });

  it("shows no title choice until a title is earned", async () => {
    await open({ data: "empty" });
    expect(settingNames(settingsWindow()!, "achievements.settings")).toEqual(["Show my points", "Show my title", "Show my points to colleagues", "Animated avatar"]);
  });

  it("its close, Escape and a press outside each go back to the profile, on the tab it was opened from", async () => {
    const mounted = await open();
    await mounted.click('[data-bot-page-modal="my-profile-settings"] [data-dialog-close]');
    expect(view(mounted)).toBe("profile");
    expect(settingsWindow()).toBeNull();
    await mounted.click('[data-my-profile-tab="knowledge"]');
    await mounted.click("[data-my-profile-settings]");
    expect(view(mounted)).toBe("profile-edit");
    expect(mounted.container.querySelector('[data-my-profile-tab="knowledge"]')?.getAttribute("aria-selected")).toBe("true");
    await escapeInWindow();
    expect(view(mounted)).toBe("profile");
    expect(mounted.state().activeView).toBe("profile");
    expect(mounted.container.querySelector('[data-my-profile-tab="knowledge"]')?.getAttribute("aria-selected")).toBe("true");
    await mounted.click('[data-my-profile-tab="achievements"]');
    await mounted.click("[data-my-profile-settings]");
    await act(async () => { document.body.querySelector("[data-dialog-layer]")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
    expect(view(mounted)).toBe("achievements");
    expect(mounted.container.querySelector('[data-my-profile-panel="achievements"]')).not.toBeNull();
  });

  it("is where the Achievements settings action and its address land (D-20261202-019, D-20261202-020)", async () => {
    const mounted = await open();
    await mounted.send({ type: "showChat" });
    await mounted.send({ type: "showAchievements", category: "settings" });
    expect(view(mounted)).toBe("profile-edit");
    expect(settingsWindow()?.querySelector('[data-settings-group="achievements.settings"]')).not.toBeNull();
    // the address opens the profile afresh, on General
    expect(mounted.container.querySelector('[data-my-profile-tab="general"]')?.getAttribute("aria-selected")).toBe("true");
  });

  it("says so where the server keeps no achievements", async () => {
    const mounted = await open({ data: "none" });
    expect(settingsWindow()?.querySelector("[data-achievements-unavailable]")?.textContent).toBe("This server does not keep achievements yet.Your card settings come back once it does.");
    expect(settingsWindow()?.querySelectorAll('[role="switch"]')).toHaveLength(0);
    expect(settingsWindow()?.querySelector("[data-my-profile-preview]")).toBeNull();
    // nothing to set there: the profile has no gear
    expect(mounted.container.querySelector("[data-my-profile-settings]")).toBeNull();
  });
});
