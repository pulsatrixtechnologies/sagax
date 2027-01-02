// @vitest-environment happy-dom
// The showcase on General (My profile v2, lot 6 [M-20261207-056]): an empty
// state, pin and unpin, and a tile that drops when its bot or its app is gone.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ACHIEVEMENTS } from "../../../../shared/achievements-catalog";
import { levelFor, type AchievementSnapshot } from "../../../../shared/achievements";
import { PROFILE_SHOWCASE_MAX } from "../../../../shared/profile-card";
import { resetAchievementsForTests, setAchievementsFetcher } from "@/lib/achievements";
import { setLocale } from "@/lib/i18n";
import { AchievementWindow } from "../../achievements/journal/AchievementWindow";
import { mountProfile, profileSnapshot, type MountedProfile } from "../my-profile-fixture";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../../lazy-profile-screens", () => {
  const page = (name: string) => () => createElement("div", { "data-stand-in": name });
  return { AchievementsScreen: page("achievements"), RemoteSessionsAdminPage: page("remote"), RoutinesPage: page("routines"), TeamMapPage: page("team-map") };
});
vi.mock("../../memory-manager/MemoryProfilePage", () => ({ MemoryProfilePage: () => createElement("div", { "data-stand-in": "memory" }) }));
vi.mock("../../lazy-bot-catalog", () => ({ BotCatalogPane: () => null }));

const { MyProfileHost } = await import("../MyProfileHost");

const FIRST = "first-words";
const published = { id: "page_desk01", title: "Desk notes", status: "published", expired: false, expiresAt: null };
const draft = { id: "page_draft1", title: "Draft notes", status: "draft", expired: false, expiresAt: null };

let page: MountedProfile | null = null;
afterEach(() => {
  page?.unmount();
  page = null;
  document.querySelectorAll("[data-dialog-layer]").forEach((node) => node.remove());
});

function withCard(data: "full" | "empty", showcase: { achievements?: string[]; botId?: string; pageId?: string }): AchievementSnapshot {
  return { ...profileSnapshot(data), card: { showcase } };
}

describe("showcase on General", () => {
  it("draws an empty hint and the level card inside the showcase when nothing is pinned", async () => {
    page = await mountProfile(MyProfileHost, "profile", { data: "empty" });
    const showcase = page.container.querySelector("[data-my-profile-showcase]")!;
    expect(showcase.querySelector("[data-my-profile-showcase-empty]")?.textContent).toContain("Pin an achievement");
    expect(showcase.querySelector("[data-my-profile-level]")).not.toBeNull();
    expect(showcase.querySelector("[data-my-profile-showcase-tile='streak']")).toBeNull();
    expect(page.container.querySelectorAll("[data-page-empty-title]")).toHaveLength(2);
    expect(page.asked).not.toContain("/api/pages");
  });

  it("uses the singular on the first day of a streak", async () => {
    page = await mountProfile(MyProfileHost, "profile", { snapshot: { ...profileSnapshot("full"), streak: 1 } });
    expect(page.container.querySelector("[data-my-profile-showcase-tile='streak'] strong")?.textContent).toBe("1 day");
  });

  it("shows the streak tile while a streak runs", async () => {
    page = await mountProfile(MyProfileHost, "profile", { data: "full" });
    const tile = page.container.querySelector("[data-my-profile-showcase-tile='streak']");
    expect(tile?.textContent).toContain("6 days");
    expect(tile?.textContent).toContain("Current streak");
    expect(page.container.querySelector("[data-my-profile-streak]")).not.toBeNull();
  });

  it("pins and unpins an achievement without clearing the featured bot", async () => {
    page = await mountProfile(MyProfileHost, "profile", { snapshot: withCard("full", { botId: "nimbus" }) });
    expect(page.container.querySelector("[data-my-profile-showcase-tile='bot']")?.textContent).toContain("Nimbus");
    await page.click("[data-my-profile-showcase-edit]");
    const pin = () => document.body.querySelector<HTMLButtonElement>(`[data-showcase-pin='${FIRST}']`)!;
    expect(pin().textContent).toBe("Pin to showcase");
    await page.click(`[data-showcase-pin='${FIRST}']`);
    expect(page.cards[0]).toEqual({ showcase: { achievements: [FIRST] } });
    expect(page.container.querySelector("[data-my-profile-showcase-tile='achievement']")?.textContent).toContain("First Words");
    expect(page.container.querySelector("[data-my-profile-showcase-tile='bot']")).not.toBeNull();
    expect(pin().getAttribute("aria-pressed")).toBe("true");
    await page.click(`[data-showcase-pin='${FIRST}']`);
    expect(page.cards[1]).toEqual({ showcase: { achievements: null } });
    expect(page.container.querySelector("[data-my-profile-showcase-tile='achievement']")).toBeNull();
    expect(page.container.querySelector("[data-my-profile-showcase-tile='bot']")).not.toBeNull();
  });

  it("drops a deleted or hidden bot, and a draft, expired or missing app", async () => {
    const pages = [published, draft, { id: "page_old001", title: "Old notes", status: "published", expired: true, expiresAt: null }];
    page = await mountProfile(MyProfileHost, "profile", {
      snapshot: withCard("full", { botId: "retired", pageId: "page_draft1" }),
      pages,
    });
    expect(page.container.querySelector("[data-my-profile-showcase-tile='bot']")).toBeNull();
    expect(page.container.querySelector("[data-my-profile-showcase-tile='app']")).toBeNull();
    page.unmount();
    page = await mountProfile(MyProfileHost, "profile", {
      snapshot: withCard("full", { botId: "nimbus", pageId: "page_desk01" }),
      hiddenBotIds: ["nimbus"],
      pages,
    });
    expect(page.container.querySelector("[data-my-profile-showcase-tile='bot']")).toBeNull();
    expect(page.container.querySelector("[data-my-profile-showcase-tile='app']")?.textContent).toContain("Desk notes");
    await page.click("[data-my-profile-showcase-edit]");
    const choices = [...document.body.querySelectorAll("[data-showcase-choice='app']")].map((node) => node.getAttribute("data-showcase-choice-id"));
    expect(choices).toContain("page_desk01");
    expect(choices).not.toContain("page_draft1");
    expect(document.body.textContent).not.toContain("Draft notes");
    expect([...document.body.querySelectorAll("[data-showcase-choice='bot']")].map((node) => node.textContent).join(" ")).not.toContain("Nimbus");
  });
});

describe("pin to showcase from the achievement window", () => {
  let host: HTMLDivElement | null = null;
  let root: Root | null = null;
  const cards: unknown[] = [];

  function snapshot(pinned: string[], extraUnlocked: string[] = []): AchievementSnapshot {
    const ids = new Set([FIRST, ...pinned, ...extraUnlocked]);
    const unlockedId = (itemId: string) => ids.has(itemId);
    return {
      points: 40, maxPoints: 1000, level: levelFor(40), unlockedCount: pinned.length + 1, count: ACHIEVEMENTS.length,
      streak: 0, rewards: [], recent: [],
      items: ACHIEVEMENTS.map((item) => ({ id: item.id, current: unlockedId(item.id) ? 1 : 0, target: 1, ...(unlockedId(item.id) ? { unlockedAt: 1 } : {}) })),
      settings: { showPoints: true, showTitle: true, toasts: true, native: false, public: true },
      ...(pinned.length ? { card: { showcase: { achievements: pinned } } } : {}),
    };
  }

  async function mount(id: string, pinned: string[], extraUnlocked: string[] = []) {
    if (root) act(() => root?.unmount());
    host?.remove();
    cards.length = 0;
    setLocale("en");
    const stored = snapshot(pinned, extraUnlocked);
    resetAchievementsForTests({ status: "ready", snapshot: stored });
    setAchievementsFetcher(async (_path, init) => {
      cards.push(JSON.parse(String(init?.body)).card);
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
    });
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    const unlocked = new Set(stored.items.filter((entry) => entry.unlockedAt).map((entry) => entry.id));
    await act(async () => {
      root?.render(createElement(AchievementWindow, {
        id, unlocked, unlocks: { enforced: true, keys: new Set<string>() }, onClose: () => {},
        state: stored.items.find((entry) => entry.id === id),
      }));
    });
  }

  afterEach(() => {
    if (root) act(() => root?.unmount());
    root = null;
    host?.remove();
    host = null;
    document.querySelectorAll("[data-dialog-layer]").forEach((node) => node.remove());
    resetAchievementsForTests();
  });

  it("pins from an unlocked window and refuses a seventh", async () => {
    await mount(FIRST, []);
    const button = document.body.querySelector<HTMLButtonElement>(`[data-showcase-pin='${FIRST}']`)!;
    expect(button.textContent).toBe("Pin to showcase");
    await act(async () => { button.click(); });
    expect(cards[0]).toEqual({ showcase: { achievements: [FIRST] } });
    const full = ACHIEVEMENTS.filter((item) => !item.hidden).slice(0, PROFILE_SHOWCASE_MAX).map((item) => item.id);
    const extra = ACHIEVEMENTS.filter((item) => !item.hidden)[PROFILE_SHOWCASE_MAX]!.id;
    await mount(extra, full, [extra]);
    const refused = document.body.querySelector<HTMLButtonElement>(`[data-showcase-pin='${extra}']`)!;
    expect(refused.disabled).toBe(true);
    expect(refused.textContent).toContain(String(PROFILE_SHOWCASE_MAX));
  });

  it("offers no pin on a locked achievement or a locked secret", async () => {
    const locked = ACHIEVEMENTS.find((item) => !item.hidden && item.id !== FIRST)!;
    await mount(locked.id, []);
    expect(document.body.querySelector("[data-showcase-pin]")).toBeNull();
    const secret = ACHIEVEMENTS.find((item) => item.hidden)!;
    await mount(secret.id, []);
    expect(document.body.querySelector("[data-showcase-pin]")).toBeNull();
    expect(document.body.querySelector("[data-achievement-detail='secret-achievement']")).not.toBeNull();
  });
});
