// One achievement, and the list a category or a sub-category opens.
// The row uses the page's achievement-row, so data-tier colours the badge
// and the points. A click opens the window. The checklist and the bar are
// the same figures the window repeats.
import type { ReactNode } from "react";
import { Check, Lock } from "lucide-react";
import { achievementGroupOf, fileCategory } from "../../../../shared/achievements-groups";
import type { AchievementCategory, AchievementDefinition, AchievementItemState, Unlocks } from "../../../../shared/achievements";
import { localized } from "@/lib/achievements";
import { t } from "@/lib/i18n";
import { achievementIcon } from "../icons";
import { presentAchievement, progressPercent, type JournalCriterion, type JournalPresentation } from "./present";

export function JournalCriteria({ steps, hiddenCount, labelled = false }: { steps: JournalCriterion[]; hiddenCount: number; labelled?: boolean }) {
  return (
    <div>
      {labelled && <span className="text-[12px] text-ink-secondary">{t("achievements.journal.criteria")}</span>}
      <ul className="achievement-journal-criteria" data-achievement-criteria="">
        {steps.map((step) => (
          <li key={step.key} data-done={step.done ? "" : undefined} className={step.done ? "text-success" : "text-ink-secondary"}>
            {step.done ? <Check size={13} aria-hidden="true" className="mr-1 inline" /> : <span aria-hidden="true" className="mr-1 inline-block w-[13px] text-center">·</span>}
            {step.label}
          </li>
        ))}
      </ul>
      {hiddenCount > 0 && <p className="mt-1 text-[12px] text-ink-secondary">{t("achievements.journal.hiddenCount", { count: hiddenCount })}</p>}
    </div>
  );
}

export function JournalProgressBar({ view }: { view: JournalPresentation }) {
  if (!view.progress) return null;
  const { current, target } = view.progress;
  return (
    <span className="mt-2 flex items-center gap-2">
      <span className="achievement-progress max-w-[320px] flex-1" role="progressbar" aria-valuemin={0} aria-valuemax={target} aria-valuenow={current} aria-label={view.name}>
        <span style={{ width: `${progressPercent(current, target)}%` }} />
      </span>
      <span className="shrink-0 text-[12px] tabular-nums text-ink-secondary">{current}/{target}</span>
    </span>
  );
}

export function JournalRow({ item, state, unlocked, unlocks, onOpen, recent = false }: {
  item: AchievementDefinition;
  state?: AchievementItemState;
  unlocked: ReadonlySet<string>;
  unlocks: Unlocks;
  onOpen: (id: string) => void;
  recent?: boolean;
}) {
  const view = presentAchievement(item, state, unlocked, unlocks);
  const Icon = view.secret ? Lock : achievementIcon(item.icon);
  return (
    <li
      className="achievement-row"
      data-tier={view.tier}
      data-unlocked={view.unlocked ? "" : undefined}
      data-secret={view.secret ? "" : undefined}
      data-achievement={view.secret ? undefined : item.id}
      data-recent-achievement={recent && !view.secret ? item.id : undefined}
    >
      <button type="button" className="flex w-full min-w-0 items-start gap-3 px-3.5 py-3 text-start hover:bg-hover" onClick={() => onOpen(item.id)}>
        <span className="achievement-row-badge" aria-hidden="true"><Icon size={16} strokeWidth={2} /></span>
        <span className="min-w-0 flex-1">
          <span className="achievement-row-name block text-[14px] font-medium leading-5">{view.name}</span>
          <span className="mt-0.5 block text-[13px] leading-5 text-ink-secondary">{view.description}</span>
          <JournalProgressBar view={view} />
          {view.criteria && <JournalCriteria steps={view.criteria} hiddenCount={view.hiddenCount} />}
        </span>
        {view.date && <span className="achievement-journal-date shrink-0 pt-0.5 text-[12px] text-ink-secondary">{view.date}</span>}
        <span className="achievement-row-points shrink-0" data-achievement-row-points="" title={view.secret ? undefined : view.pointsText}>{view.pointsText}</span>
      </button>
    </li>
  );
}

/** Category order, sub-categories first, locked secrets after them. Stable inside a sub-category. */
export function orderJournalItems(category: AchievementCategory, items: readonly AchievementDefinition[], unlocked: ReadonlySet<string>): AchievementDefinition[] {
  const filed = fileCategory(category, unlocked);
  if (filed.groups.length === 0) return [...items];
  const rank = new Map<string, number>();
  let next = 0;
  for (const group of filed.groups) for (const id of group.ids) rank.set(id, next++);
  return [...items].sort((left, right) => (rank.get(left.id) ?? 10_000) - (rank.get(right.id) ?? 10_000));
}

export function JournalList({ category, items, states, unlocked, unlocks, onOpen, headings }: {
  category: AchievementCategory | "all";
  items: readonly AchievementDefinition[];
  states: ReadonlyMap<string, AchievementItemState>;
  unlocked: ReadonlySet<string>;
  unlocks: Unlocks;
  onOpen: (id: string) => void;
  /** Sub-category titles, when the whole category is open and it unfolds. */
  headings: boolean;
}) {
  const ordered = category === "all" ? [...items] : orderJournalItems(category, items, unlocked);
  const rows: ReactNode[] = [];
  let previous: string | null = null;
  for (const item of ordered) {
    const secret = item.hidden === true && !unlocked.has(item.id);
    const group = headings && !secret ? achievementGroupOf(item.id) : undefined;
    if (group && group.id !== previous) {
      previous = group.id;
      rows.push(
        <li key={`group-${group.id}`} className="bg-panel px-3.5 py-1.5 text-[12px] font-medium text-ink-secondary" data-achievement-group-heading={group.id}>
          {localized(group.name)}
        </li>,
      );
    } else if (!group) {
      previous = null;
    }
    rows.push(<JournalRow key={item.id} item={item} state={states.get(item.id)} unlocked={unlocked} unlocks={unlocks} onOpen={onOpen} />);
  }
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card" data-achievement-journal-list="">
      <ul className="divide-y divide-hairline/50">{rows}</ul>
    </div>
  );
}
