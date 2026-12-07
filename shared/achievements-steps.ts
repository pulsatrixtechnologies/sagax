// The steps of an achievement whose rule names other achievements (my
// profile v2, M-20261207-035): the journal shows them as a checklist.
//
//   `category`    Sagax Master: 20 of the 23 other Mastery achievements.
//   `completion`  Platinum: every other one that is not a secret, Mastery aside.
//
// Computed in the app from the unlocked ids the snapshot already carries;
// nothing is sent or stored. A rule of kind `all` names events, not
// achievements: its steps come with the server's snapshot. A count, a streak
// or a Mastery measure is one number: a bar, never a checklist.
//
// A locked secret is never named: it is counted in `secrets`, not listed.
// The candidates are the ones `ruleStatus` (shared/achievements.ts) counts;
// shared/achievements-steps.test.ts holds the two together.
import { ACHIEVEMENTS } from "./achievements-catalog.ts";
import type { AchievementDefinition } from "./achievements.ts";
import { isLockedSecret } from "./achievements-groups.ts";

/** One step: another achievement, done once it is unlocked. */
export interface AchievementCriterion {
  id: string;
  done: boolean;
}

export interface AchievementCriteria {
  /** The named steps, catalog order. */
  steps: AchievementCriterion[];
  /** Locked secrets the rule also counts: a number, never a name. */
  secrets: number;
  /** Steps done, as `ruleStatus` counts them before its cap. */
  done: number;
  /** How many the rule needs: its target for `category`, every step for `completion`. */
  target: number;
}

/** The achievements a rule of kind `category` or `completion` counts; null for any other kind. */
function candidates(definition: AchievementDefinition, catalog: readonly AchievementDefinition[]): AchievementDefinition[] | null {
  const rule = definition.rule;
  if (rule.kind === "category") return catalog.filter((item) => item.id !== definition.id && item.category === rule.category);
  if (rule.kind === "completion") return catalog.filter((item) => item.id !== definition.id && !item.hidden && item.rule.kind !== "completion" && item.category !== "mastery");
  return null;
}

/** True when the app can name this achievement's steps (Sagax Master, Platinum). */
export function hasAchievementCriteria(definition: AchievementDefinition): boolean {
  return definition.rule.kind === "category" || definition.rule.kind === "completion";
}

/**
 * The checklist of an achievement with steps, for this person's unlocked ids.
 * Null for a rule without named steps, and for a locked secret itself: its
 * steps would give it away.
 */
export function achievementCriteria(definition: AchievementDefinition, unlocked: ReadonlySet<string>, catalog: readonly AchievementDefinition[] = ACHIEVEMENTS): AchievementCriteria | null {
  if (isLockedSecret(definition, unlocked)) return null;
  const counted = candidates(definition, catalog);
  if (!counted) return null;
  const steps: AchievementCriterion[] = [];
  let secrets = 0;
  for (const item of counted) {
    if (isLockedSecret(item, unlocked)) secrets += 1;
    else steps.push({ id: item.id, done: unlocked.has(item.id) });
  }
  const done = steps.filter((step) => step.done).length;
  const rule = definition.rule;
  const target = rule.kind === "category" ? rule.target : counted.length;
  return { steps, secrets, done, target };
}
