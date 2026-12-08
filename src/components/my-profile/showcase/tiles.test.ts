// The showcase's tile rules (My profile v2, lot 6 [M-20261207-056]): what shows,
// and what a pin changes. A missing bot or an unpublished app drops its tile
// and leaves the stored id alone.
import { describe, expect, it } from "vitest";

import { ACHIEVEMENTS } from "../../../../shared/achievements-catalog";
import { PROFILE_SHOWCASE_MAX } from "../../../../shared/profile-card";
import { nextPinnedAchievements, pageIsShown, readShowcasePages, showcaseTiles, type ShowcaseBot, type ShowcasePage } from "./tiles";

const NOW = Date.UTC(2026, 11, 8);
const unlocked = new Set(ACHIEVEMENTS.filter((item) => !item.hidden).slice(0, 8).map((item) => item.id));
const first = [...unlocked][0]!;
const second = [...unlocked][1]!;
const bots: ShowcaseBot[] = [
  { id: "ada", name: "Ada", title: "" },
  { id: "nimbus", name: "Nimbus", title: "Research" },
  { id: "quiet", name: "Quiet", title: "Notes", hidden: true },
];
const published: ShowcasePage = { id: "page_desk01", title: "Desk notes", status: "published", expired: false, expiresAt: null };
const draft: ShowcasePage = { id: "page_draft1", title: "Draft notes", status: "draft", expiresAt: null };
const expired: ShowcasePage = { id: "page_old001", title: "Old notes", status: "published", expired: true, expiresAt: null };
const lapsed: ShowcasePage = { id: "page_lapse1", title: "Lapsed notes", status: "published", expiresAt: NOW - 1_000 };

function tiles(extra: Partial<Parameters<typeof showcaseTiles>[0]> = {}) {
  return showcaseTiles({ streak: 0, unlocked, bots, pages: [published], now: NOW, ...extra });
}

describe("showcase tiles", () => {
  it("is empty when nothing is pinned and no streak is running", () => {
    expect(tiles()).toEqual([]);
  });

  it("keeps pinned achievements in order, then the streak, the bot and the app", () => {
    const drawn = tiles({
      streak: 6,
      showcase: { achievements: [second, first, "missing-achievement"], botId: "nimbus", pageId: "page_desk01" },
    });
    expect(drawn.map((tile) => tile.kind === "streak" ? "streak" : `${tile.kind}:${tile.id}`)).toEqual([
      `achievement:${second}`, `achievement:${first}`, "streak", "bot:nimbus", "app:page_desk01",
    ]);
  });

  it("drops a locked achievement, a hidden bot, and a page that is not a live published app", () => {
    const locked = ACHIEVEMENTS.find((item) => !unlocked.has(item.id) && !item.hidden)!.id;
    expect(tiles({ showcase: { achievements: [locked], botId: "quiet", pageId: "page_draft1" }, pages: [draft, published] })).toEqual([]);
    expect(tiles({ showcase: { botId: "retired", pageId: "page_desk01" }, pages: null }).some((tile) => tile.kind === "bot" || tile.kind === "app")).toBe(false);
    expect(tiles({ showcase: { pageId: "page_old001" }, pages: [expired] })).toEqual([]);
    expect(tiles({ showcase: { pageId: "page_lapse1" }, pages: [lapsed] })).toEqual([]);
    expect(tiles({ showcase: { pageId: "page_missing" }, pages: [published] })).toEqual([]);
  });

  it("shows the streak tile only while a streak runs", () => {
    expect(tiles({ streak: 6 })).toEqual([{ kind: "streak", days: 6 }]);
    expect(tiles({ streak: 0 })).toEqual([]);
  });

  it("pins until the showcase is full, and unpinning the last one clears the list", () => {
    expect(nextPinnedAchievements(undefined, first)).toEqual({ achievements: [first] });
    expect(nextPinnedAchievements([first], first)).toEqual({ achievements: null });
    const full = [...unlocked].slice(0, PROFILE_SHOWCASE_MAX);
    expect(nextPinnedAchievements(full, [...unlocked][PROFILE_SHOWCASE_MAX]!)).toEqual({ full: true });
    expect(nextPinnedAchievements(full, full[0]!)).toEqual({ achievements: full.slice(1) });
  });

  it("reads a page list and ignores a body that is not one", () => {
    expect(readShowcasePages({ pages: [published, { id: 1 }, { title: "Nameless" }, null] })).toEqual([{ id: "page_desk01", title: "Desk notes", status: "published", expiresAt: null }]);
    expect(readShowcasePages(null)).toEqual([]);
    expect(readShowcasePages({ pages: "nope" })).toEqual([]);
    expect(pageIsShown(published, NOW)).toBe(true);
    expect(pageIsShown(draft, NOW)).toBe(false);
  });
});
