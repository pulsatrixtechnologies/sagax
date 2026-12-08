// @vitest-environment happy-dom
// A person's banner (My profile v2, lot 3 [M-20261207-034]): PersonBanner draws the person's fields, and My profile
// opens the bot's banner picker on them. Generate is not offered. The bot's own test of that picker stays as it is.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AchievementSnapshot } from "../../../shared/achievements";
import { mountProfile, profileSnapshot, type MountedProfile } from "./my-profile-fixture";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../lazy-profile-screens", () => {
  const page = (name: string) => () => createElement("div", { "data-stand-in": name });
  return { AchievementsScreen: page("achievements"), RemoteSessionsAdminPage: page("remote"), RoutinesPage: page("routines"), TeamMapPage: page("team-map") };
});
vi.mock("../memory-manager/MemoryProfilePage", () => ({ MemoryProfilePage: () => createElement("div", { "data-stand-in": "memory" }) }));
vi.mock("../lazy-bot-catalog", () => ({ BotCatalogPane: () => null }));

const { PersonBanner } = await import("../PersonBanner");
const { MyProfileHost } = await import("./MyProfileHost");

let drawn: { host: HTMLDivElement; root: Root } | null = null;
let page: MountedProfile | null = null;

async function drawBanner(fields?: AchievementSnapshot["card"]) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => { root.render(createElement(PersonBanner, { heightClass: "h-[150px]", fields: fields?.banner, "data-person-banner": "" })); });
  drawn = { host, root };
  return host;
}

const open = async (fixture: Parameters<typeof mountProfile>[2] = {}) => {
  page = await mountProfile(MyProfileHost, "profile", fixture);
  return page;
};

afterEach(() => {
  if (drawn) {
    act(() => drawn?.root.unmount());
    drawn.host.remove();
    drawn = null;
  }
  page?.unmount();
  page = null;
});

describe("PersonBanner", () => {
  it("draws the default wash when the person has no banner", async () => {
    const host = await drawBanner();
    const banner = host.querySelector("[data-person-banner]")!;
    expect(banner.getAttribute("data-banner-preset")).toBe("default");
    expect(banner.querySelector("[data-banner-image]")).toBeNull();
    expect(banner.hasAttribute("data-banner-effect-blur")).toBe(false);
  });

  it("draws a ready-made background from the person's fields", async () => {
    const host = await drawBanner({ banner: { bannerPreset: "waves" } });
    expect(host.querySelector("[data-person-banner]")?.getAttribute("data-banner-preset")).toBe("waves");
  });

  it("draws an image with its effects", async () => {
    const host = await drawBanner({ banner: { bannerUrl: "/api/attachments/demo-wide.png", bannerEffects: { blur: true, grain: true, darken: true } } });
    const banner = host.querySelector("[data-person-banner]")!;
    expect(banner.getAttribute("data-banner-preset")).toBe("image");
    expect(banner.querySelector("[data-banner-image]")).not.toBeNull();
    expect(banner.hasAttribute("data-banner-effect-blur")).toBe(true);
    expect(banner.hasAttribute("data-banner-effect-grain")).toBe(true);
    expect(banner.hasAttribute("data-banner-effect-darken")).toBe(true);
  });
});

describe("My profile banner picker", () => {
  const labels = (root: ParentNode) => [...root.querySelectorAll("[data-my-profile-banner-bar] button")].map((button) => button.getAttribute("aria-label"));

  it("puts the bot's banner button before the gear and opens the same picker, without Generate", async () => {
    const mounted = await open();
    const edit = mounted.container.querySelector<HTMLButtonElement>("[data-my-profile-banner-edit]")!;
    expect(edit.querySelector("svg.lucide-images")).not.toBeNull();
    expect(labels(mounted.container)).toEqual(["Edit banner", "Profile settings", "Close"]);
    await mounted.click("[data-my-profile-banner-edit]");
    const panel = document.body.querySelector("[data-bot-banner-panel]");
    expect(panel).not.toBeNull();
    expect(panel?.querySelector("[data-bot-banner-section=generate]")).toBeNull();
    expect(panel?.textContent).toContain("Your banner. Colleagues see it while your card is public.");
    expect(panel?.textContent).not.toContain("this bot");
    expect(panel?.querySelector("[data-bot-banner-section=presets]")).not.toBeNull();
    expect(panel?.querySelector("[data-bot-banner-section=effects]")).not.toBeNull();
    expect(panel?.querySelector("[data-bot-banner-reset]")).not.toBeNull();
    expect(edit.getAttribute("aria-expanded")).toBe("true");
  });

  it("writes a preset onto the person's card and draws it", async () => {
    const mounted = await open();
    await mounted.click("[data-my-profile-banner-edit]");
    await mounted.click('[data-bot-banner-preset="waves"]');
    expect(mounted.cards).toEqual([{ banner: { bannerUrl: null, bannerPreset: "waves" } }]);
    expect(mounted.container.querySelector("[data-my-profile-banner]")?.getAttribute("data-banner-preset")).toBe("waves");
  });

  it("resets the banner to the default wash", async () => {
    const snapshot = profileSnapshot("full");
    snapshot.card = { banner: { bannerPreset: "dots", bannerEffects: { grain: true } } };
    const mounted = await open({ snapshot });
    expect(mounted.container.querySelector("[data-my-profile-banner]")?.getAttribute("data-banner-preset")).toBe("dots");
    await mounted.click("[data-my-profile-banner-edit]");
    await mounted.click("[data-bot-banner-reset]");
    expect(mounted.container.querySelector("[data-my-profile-banner]")?.getAttribute("data-banner-preset")).toBe("default");
    expect(mounted.container.querySelector("[data-my-profile-banner]")?.hasAttribute("data-banner-effect-grain")).toBe(false);
    expect(mounted.cards[0]).toMatchObject({ banner: { bannerUrl: null, bannerPreset: null, bannerEffects: null } });
  });

  it("Escape closes the picker and leaves the profile open", async () => {
    const mounted = await open();
    await mounted.click("[data-my-profile-banner-edit]");
    await mounted.press({ key: "Escape" });
    expect(document.body.querySelector("[data-bot-banner-panel]")).toBeNull();
    expect(mounted.container.querySelector("[data-my-profile-banner-edit]")?.getAttribute("aria-expanded")).toBe("false");
    expect(mounted.state().activeView).toBe("profile");
  });

  it("offers no banner button where the server keeps no card", async () => {
    const mounted = await open({ data: "none" });
    expect(mounted.container.querySelector("[data-my-profile-banner-edit]")).toBeNull();
    expect(labels(mounted.container)).toEqual(["Close"]);
    expect(mounted.container.querySelector("[data-my-profile-banner]")?.getAttribute("data-banner-preset")).toBe("default");
  });

  it("draws a stored image from the snapshot", async () => {
    const snapshot = profileSnapshot("full");
    snapshot.card = { banner: { bannerUrl: "/api/attachments/demo-wide.png", bannerEffects: { blur: true } } };
    const { container } = await open({ snapshot });
    const banner = container.querySelector("[data-my-profile-banner]")!;
    expect(banner.getAttribute("data-banner-preset")).toBe("image");
    expect(banner.hasAttribute("data-banner-effect-blur")).toBe(true);
  });
});
