// @vitest-environment happy-dom
// The profile photo menu (My profile v2, lot 8 [M-20261207-056]): the same three actions for every person on their
// own profile, the animated file on the profile head, and removal clearing the still and the card.
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { mountProfile, profileSnapshot, type MountedProfile, type ProfileFixture } from "./my-profile-fixture";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../lazy-profile-screens", () => {
  const page = (name: string) => () => createElement("div", { "data-stand-in": name });
  return { AchievementsScreen: page("achievements"), RemoteSessionsAdminPage: page("remote"), RoutinesPage: page("routines"), TeamMapPage: page("team-map") };
});
vi.mock("../lazy-bot-catalog", () => ({ BotCatalogPane: () => null }));

const { MyProfileHost } = await import("./MyProfileHost");

const GIF = "/api/attachments/wave.gif";
const PHOTO = "/api/people/pr_sam/avatar";
let page: MountedProfile | null = null;
const open = async (fixture: ProfileFixture = {}) => { page = await mountProfile(MyProfileHost, "profile", fixture); return page; };
afterEach(() => { page?.unmount(); page = null; });

const member = { principalId: "pr_sam", operator: false, profileManagedBy: "perspicax", name: "Sam Rivera", avatarUrl: PHOTO };

describe("the profile photo menu", () => {
  it("offers an image, an animated avatar and initials, and names the files each input accepts", async () => {
    const mounted = await open({ viewer: member });
    await mounted.click("[data-my-profile-avatar]");
    expect(document.body.querySelector("[data-my-profile-avatar-file='image']")?.getAttribute("accept")).toBe("image/png,image/jpeg,image/webp");
    expect(document.body.querySelector("[data-my-profile-avatar-file='animated']")?.getAttribute("accept")).toBe("image/gif,image/webp,image/png,image/apng");
    expect(document.body.querySelector("[data-my-profile-avatar-initials]")).not.toBeNull();
  });

  it("hides the animated upload when the server keeps no card", async () => {
    const mounted = await open({ data: "none", viewer: member });
    await mounted.click("[data-my-profile-avatar]");
    expect(document.body.querySelector("[data-my-profile-avatar-upload]")).not.toBeNull();
    expect(document.body.querySelector("[data-my-profile-avatar-animated]")).toBeNull();
    expect(document.body.querySelector("[data-my-profile-avatar-file='animated']")).toBeNull();
  });

  it("plays the animated file on the profile head", async () => {
    const snapshot = profileSnapshot("full");
    snapshot.card = { avatar: { animatedUrl: GIF } };
    const { container } = await open({ viewer: member, snapshot });
    const face = container.querySelector<HTMLImageElement>("[data-my-profile-photo] [data-avatar-source]");
    expect(face?.getAttribute("data-avatar-source")).toBe("animated");
    expect(face?.getAttribute("src")).toBe(GIF);
  });

  it("stays a still image on the profile when the switch is off", async () => {
    const snapshot = profileSnapshot("full");
    snapshot.card = { avatar: { animatedUrl: GIF, animate: false } };
    const { container } = await open({ viewer: member, snapshot });
    const face = container.querySelector<HTMLImageElement>("[data-my-profile-photo] [data-avatar-source]");
    expect(face?.getAttribute("data-avatar-source")).toBe("still");
    expect(face?.getAttribute("src")).toBe(PHOTO);
  });

  it("removes the still and the animated file together", async () => {
    const snapshot = profileSnapshot("full");
    snapshot.card = { avatar: { animatedUrl: GIF } };
    const mounted = await open({ viewer: member, snapshot });
    await mounted.click("[data-my-profile-avatar]");
    await mounted.click("[data-my-profile-avatar-initials]");
    await mounted.click("[data-confirm-action]");
    const calls = vi.mocked(fetch).mock.calls;
    const removed = calls.some((call) => String(call[0]).includes("/api/me/avatar") && (call[1] as RequestInit | undefined)?.method === "DELETE");
    expect(removed).toBe(true);
    expect(mounted.saved).toContainEqual({ avatar: { animatedUrl: null } });
    expect(mounted.container.querySelector("[data-my-profile-photo] img")).toBeNull();
  });
});
