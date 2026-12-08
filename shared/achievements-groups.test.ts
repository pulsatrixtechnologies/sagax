import { describe, expect, it } from "vitest";
import { ACHIEVEMENTS, achievementById } from "./achievements-catalog.ts";
import { ACHIEVEMENT_CATEGORIES, type AchievementCategory } from "./achievements.ts";
import { ACHIEVEMENT_GROUPS, achievementGroupById, achievementGroupOf, achievementGroups, fileCategory, isLockedSecret } from "./achievements-groups.ts";

const GROUPED: readonly AchievementCategory[] = ["onboarding", "productivity", "power", "claude", "mastery"];
const hiddenIds = ACHIEVEMENTS.filter((item) => item.hidden).map((item) => item.id);

describe("achievement sub-categories", () => {
  it("files every catalog id of a grouped category exactly once, inside its own category", () => {
    for (const category of GROUPED) {
      const filed = achievementGroups(category).flatMap((entry) => entry.ids);
      const catalog = ACHIEVEMENTS.filter((item) => item.category === category).map((item) => item.id);
      expect(new Set(filed).size, category).toBe(filed.length);
      expect([...filed].sort(), category).toEqual([...catalog].sort());
    }
    for (const entry of ACHIEVEMENT_GROUPS) {
      for (const id of entry.ids) expect(achievementById(id)?.category, `${entry.id} ${id}`).toBe(entry.category);
    }
  });

  it("files no id twice across the whole list, and names only catalog ids", () => {
    const all = ACHIEVEMENT_GROUPS.flatMap((entry) => entry.ids);
    expect(new Set(all).size).toBe(all.length);
    for (const id of all) expect(achievementById(id), id).toBeDefined();
  });

  it("unfolds only a category of seven entries or more, and never Secrets", () => {
    for (const category of ACHIEVEMENT_CATEGORIES) {
      const size = ACHIEVEMENTS.filter((item) => item.category === category).length;
      const unfolds = achievementGroups(category).length > 0;
      expect(unfolds, category).toBe(GROUPED.includes(category));
      if (unfolds) expect(size, category).toBeGreaterThanOrEqual(7);
    }
    expect(achievementGroups("secrets")).toEqual([]);
    for (const id of ACHIEVEMENTS.filter((item) => item.category === "secrets").map((item) => item.id)) expect(achievementGroupOf(id)).toBeUndefined();
  });

  it("gives each sub-category a stable unique id and a name in English, French and Portuguese, without long dashes", () => {
    const ids = ACHIEVEMENT_GROUPS.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const entry of ACHIEVEMENT_GROUPS) {
      expect(entry.id).toMatch(new RegExp(`^${entry.category}\\.[a-z0-9-]{3,30}$`));
      expect(achievementGroupById(entry.id)).toBe(entry);
      expect(entry.ids.length).toBeGreaterThanOrEqual(2);
      for (const text of [entry.name.en, entry.name.fr, entry.name.ptBR ?? ""]) {
        expect(text.trim().length).toBeGreaterThan(1);
        expect(text).not.toMatch(/[–—]/);
      }
    }
  });

  it("keeps the Mastery groups of docs/achievements.md: one per character, then the four hardest", () => {
    expect(achievementGroups("mastery").map((entry) => entry.ids.length)).toEqual([5, 5, 5, 5, 4]);
    expect(achievementGroupOf("sagax-master")?.id).toBe("mastery.summit");
    expect(achievementGroupOf("hands-off")?.id).toBe("mastery.delegate");
  });
});

describe("a locked secret in the journal", () => {
  it("is counted in its category but filed under no sub-category, so it is never named", () => {
    expect(hiddenIds).toContain("not-so-fast");
    expect(hiddenIds).toContain("second-opinion");
    const filed = fileCategory("mastery", new Set());
    expect(filed.masked).toBe(2);
    const shown = filed.groups.flatMap((entry) => entry.ids);
    for (const id of hiddenIds) expect(shown).not.toContain(id);
    expect(JSON.stringify(filed)).not.toMatch(/not-so-fast|second-opinion/);
    expect(shown.length + filed.masked).toBe(ACHIEVEMENTS.filter((item) => item.category === "mastery").length);
  });

  it("is filed in its sub-category once unlocked", () => {
    const filed = fileCategory("mastery", new Set(["not-so-fast"]));
    expect(filed.masked).toBe(1);
    expect(filed.groups.find((entry) => entry.id === "mastery.review")?.ids).toEqual(["reviewer", "prompter", "red-pen", "not-so-fast", "justice-of-peace"]);
    expect(filed.groups.find((entry) => entry.id === "mastery.summit")?.ids).not.toContain("second-opinion");
  });

  it("counts the Secrets category's own locked ones as masked and files none", () => {
    const secrets = ACHIEVEMENTS.filter((item) => item.category === "secrets");
    const filed = fileCategory("secrets", new Set());
    expect(filed.groups).toEqual([]);
    expect(filed.masked).toBe(secrets.filter((item) => item.hidden).length);
    expect(fileCategory("secrets", new Set(secrets.map((item) => item.id))).masked).toBe(0);
  });

  it("reads a locked secret from the definition and the unlocked ids only", () => {
    expect(isLockedSecret({ id: "konami", hidden: true }, new Set())).toBe(true);
    expect(isLockedSecret({ id: "konami", hidden: true }, new Set(["konami"]))).toBe(false);
    expect(isLockedSecret({ id: "first-words" }, new Set())).toBe(false);
  });

  it("files a category without groups as none, with nothing to mask", () => {
    expect(fileCategory("voice", new Set())).toEqual({ groups: [], masked: 0 });
  });
});
