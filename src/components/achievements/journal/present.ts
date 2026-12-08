// What one achievement shows in the journal (My profile v2, lot 5,
// M-20261207-035, M-20261207-039, D-20261207-046). The tier is the points
// tier the row already colours with data-tier. A locked secret keeps its
// hint and loses its name, its points and its rewards. A rule with named
// steps is a checklist. Anything else still short of its target is one bar.
import { ACHIEVEMENTS } from "../../../../shared/achievements-catalog";
import { achievementGroupOf } from "../../../../shared/achievements-groups";
import { achievementCriteria } from "../../../../shared/achievements-steps";
import {
  rarityForPoints,
  type AchievementDefinition,
  type AchievementItemState,
  type Unlocks,
} from "../../../../shared/achievements";
import type { SkinTier } from "../../../../shared/mascot-look";
import { displayReward, localized } from "@/lib/achievements";
import { activeLocale, t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { achievementCategoryLabel, earnedDate, formatPoints } from "../AchievementsPage";

const TIER_LABEL = {
  common: "mascot.tier.common",
  rare: "mascot.tier.rare",
  epic: "mascot.tier.epic",
  legendary: "mascot.tier.legendary",
} as const satisfies Record<SkinTier, LocaleKey>;

/** The two events of the one rule that names events. Anything else stays a bar. */
const EVENT_STEP: Readonly<Record<string, LocaleKey>> = {
  "fullaccess.granted": "achievements.journal.step.granted",
  "fullaccess.revoked": "achievements.journal.step.revoked",
};

export interface JournalCriterion {
  key: string;
  label: string;
  done: boolean;
}

export interface JournalProgress {
  current: number;
  target: number;
}

/** The words and the figures one row and its window share. */
export interface JournalPresentation {
  secret: boolean;
  name: string;
  description: string;
  tier: SkinTier;
  tierLabel: string;
  /** The points pill. A secret is "?" and the window omits the number. */
  pointsText: string;
  unlocked: boolean;
  date: string | null;
  percent?: number;
  /** A bar. Null when a checklist says the same thing, or when there is nothing to count. */
  progress: JournalProgress | null;
  criteria: JournalCriterion[] | null;
  /** Locked secrets a checklist also counts: a number, never a name. */
  hiddenCount: number;
  categoryLabel: string;
  /** The sub-category, once the achievement is filed in one. A secret has none. */
  groupLabel: string | null;
  rewards: string[];
}

export function progressPercent(current: number, target: number): number {
  if (target <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((current / target) * 100)));
}

function criterionLabel(id: string, namedAchievement: boolean): string {
  if (namedAchievement) {
    const item = ACHIEVEMENTS.find((entry) => entry.id === id);
    return item ? localized(item.name) : id;
  }
  const key = EVENT_STEP[id];
  return key ? t(key) : id.replaceAll(".", " ");
}

/** The checklist, or null when this achievement is one number. A locked secret has none. */
function criteriaFor(item: AchievementDefinition, state: AchievementItemState | undefined, unlocked: ReadonlySet<string>, secret: boolean): { steps: JournalCriterion[]; hiddenCount: number } | null {
  if (secret) return null;
  const named = achievementCriteria(item, unlocked);
  if (named) {
    return {
      steps: named.steps.map((step) => ({ key: step.id, label: criterionLabel(step.id, true), done: step.done })),
      hiddenCount: named.secrets,
    };
  }
  if (!state?.steps?.length) return null;
  return {
    steps: state.steps.map((step) => ({ key: step.id, label: criterionLabel(step.id, false), done: step.done })),
    hiddenCount: 0,
  };
}

function barFor(item: AchievementDefinition, state: AchievementItemState | undefined, secret: boolean, unlocked: boolean): JournalProgress | null {
  if (!state || secret || unlocked || state.target <= 0) return null;
  if (item.category !== "mastery" && state.target <= 1) return null;
  return { current: state.current, target: state.target };
}

export function presentAchievement(item: AchievementDefinition, state: AchievementItemState | undefined, unlocked: ReadonlySet<string>, unlocks: Unlocks): JournalPresentation {
  const got = Boolean(state?.unlockedAt);
  const secret = item.hidden === true && !got;
  const checklist = criteriaFor(item, state, unlocked, secret);
  const group = secret ? undefined : achievementGroupOf(item.id);
  const rewards = secret ? [] : [...new Set(item.rewards.map((reward) => displayReward(reward, unlocks)).filter((line): line is string => Boolean(line)))];
  const tier = rarityForPoints(item.points);
  return {
    secret,
    name: secret ? t("achievements.secretName") : localized(item.name),
    description: secret ? (item.hint ? localized(item.hint) : t("achievements.secretDescription")) : localized(item.description),
    tier,
    tierLabel: t(TIER_LABEL[tier]),
    pointsText: secret ? "?" : formatPoints(item.points),
    unlocked: got,
    date: got && state?.unlockedAt ? earnedDate(state.unlockedAt, activeLocale()) : null,
    percent: secret ? undefined : state?.percent,
    progress: checklist ? null : barFor(item, state, secret, got),
    criteria: checklist?.steps ?? null,
    hiddenCount: checklist?.hiddenCount ?? 0,
    categoryLabel: achievementCategoryLabel(item.category),
    groupLabel: group ? localized(group.name) : null,
    rewards,
  };
}
