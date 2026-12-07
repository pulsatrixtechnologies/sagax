import { describe, expect, it } from "vitest";
import { ACHIEVEMENTS, achievementById } from "./achievements-catalog.ts";
import { emptyProgress, ruleStatus, type AchievementDefinition } from "./achievements.ts";
import { achievementCriteria, hasAchievementCriteria } from "./achievements-steps.ts";

const master = achievementById("sagax-master")!;
const platinum = achievementById("platinum")!;
const hiddenIds = ACHIEVEMENTS.filter((item) => item.hidden).map((item) => item.id);
const masteryIds = ACHIEVEMENTS.filter((item) => item.category === "mastery" && item.id !== "sagax-master").map((item) => item.id);

function statusFor(definition: AchievementDefinition, unlocked: ReadonlySet<string>) {
  const progress = emptyProgress();
  for (const id of unlocked) progress.unlocked[id] = 1;
  return ruleStatus(definition, progress, ACHIEVEMENTS);
}

describe("achievement steps", () => {
  it("names steps only for the rules of kind category and completion", () => {
    const withSteps = ACHIEVEMENTS.filter(hasAchievementCriteria).map((item) => item.id);
    expect(withSteps.sort()).toEqual(["platinum", "sagax-master"]);
    for (const item of ACHIEVEMENTS) {
      if (!hasAchievementCriteria(item)) expect(achievementCriteria(item, new Set()), item.id).toBeNull();
    }
    // With Great Power names events, not achievements: its steps come from the server
    expect(achievementCriteria(achievementById("great-power")!, new Set())).toBeNull();
  });

  it("lists Sagax Master's 23 other Mastery achievements, 20 needed, the locked secrets counted and never named", () => {
    const criteria = achievementCriteria(master, new Set())!;
    expect(criteria.target).toBe(20);
    expect(criteria.done).toBe(0);
    expect(criteria.secrets).toBe(2);
    expect(criteria.steps.length + criteria.secrets).toBe(23);
    expect(criteria.steps.map((step) => step.id)).toEqual(masteryIds.filter((id) => !hiddenIds.includes(id)));
    expect(JSON.stringify(criteria)).not.toMatch(/not-so-fast|second-opinion/);
  });

  it("names an unlocked secret and marks it done", () => {
    const criteria = achievementCriteria(master, new Set(["second-opinion", "hands-off"]))!;
    expect(criteria.secrets).toBe(1);
    expect(criteria.steps.find((step) => step.id === "second-opinion")).toEqual({ id: "second-opinion", done: true });
    expect(criteria.steps.find((step) => step.id === "hands-off")).toEqual({ id: "hands-off", done: true });
    expect(criteria.done).toBe(2);
  });

  it("lists Platinum's steps: every other non-secret achievement, Mastery aside, every one needed", () => {
    const criteria = achievementCriteria(platinum, new Set(["first-words", "konami"]))!;
    const expected = ACHIEVEMENTS.filter((item) => item.id !== "platinum" && !item.hidden && item.rule.kind !== "completion" && item.category !== "mastery").map((item) => item.id);
    expect(criteria.steps.map((step) => step.id)).toEqual(expected);
    expect(criteria.target).toBe(expected.length);
    expect(criteria.secrets).toBe(0);
    expect(criteria.done).toBe(1);
    for (const id of hiddenIds) expect(criteria.steps.map((step) => step.id)).not.toContain(id);
  });

  it("counts what ruleStatus counts, before its cap", () => {
    const sets = [new Set<string>(), new Set(masteryIds.slice(0, 7)), new Set(masteryIds), new Set(ACHIEVEMENTS.map((item) => item.id))];
    for (const unlocked of sets) {
      for (const definition of [master, platinum]) {
        const criteria = achievementCriteria(definition, unlocked)!;
        const status = statusFor(definition, unlocked);
        expect(criteria.target, definition.id).toBe(status.target);
        expect(Math.min(criteria.done, criteria.target), definition.id).toBe(status.current);
      }
    }
  });

  it("gives nothing for a locked secret itself, so its steps never give it away", () => {
    const secret: AchievementDefinition = { ...platinum, id: "made-up-secret", hidden: true };
    expect(achievementCriteria(secret, new Set())).toBeNull();
    expect(achievementCriteria(secret, new Set(["made-up-secret"]))).not.toBeNull();
  });
});
