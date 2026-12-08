// The category column, opened and closed only by its button (M-20261207-043,
// M-20261207-044, M-20261207-045). A pick never closes it. Search, the status
// segment and the reward filter live here, so the toolbar they left stays
// empty and nothing is dropped. A category of seven or more unfolds into its
// sub-categories. A locked secret is not one of those rows.
import { useState } from "react";
import { ChevronRight, Settings } from "lucide-react";
import { achievementGroups, fileCategory } from "../../../../shared/achievements-groups";
import { ACHIEVEMENT_CATEGORIES, type AchievementCategory } from "../../../../shared/achievements";
import { localized } from "@/lib/achievements";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { PAGE_FIELD_LABEL, PAGE_FILTER_RESET, PAGE_SELECT, PageSearch, PageSegment } from "../../content-page";
import { achievementCategoryLabel } from "../AchievementsPage";
import {
  achievementRewardFilterLabel,
  type AchievementCategoryCounts,
  type AchievementRewardFilter,
  type AchievementStatusFilter,
} from "../achievement-filters";

export function JournalRail({ open, place, summary, category, groupId, unlocked, counts, status, reward, rewardOptions, search, canClear, onSummary, onCategory, onGroup, onStatus, onReward, onSearch, onClear, onSettings }: {
  open: boolean;
  place: string;
  summary: boolean;
  category: AchievementCategory | "all";
  groupId: string | null;
  unlocked: ReadonlySet<string>;
  counts: AchievementCategoryCounts;
  status: AchievementStatusFilter;
  reward: AchievementRewardFilter;
  rewardOptions: readonly AchievementRewardFilter[];
  search: string;
  canClear: boolean;
  onSummary: () => void;
  onCategory: (id: AchievementCategory) => void;
  onGroup: (category: AchievementCategory, groupId: string) => void;
  onStatus: (status: AchievementStatusFilter) => void;
  onReward: (reward: AchievementRewardFilter) => void;
  onSearch: (search: string) => void;
  onClear: () => void;
  onSettings: () => void;
}) {
  // Which categories are unfolded. A pick does not touch the column, and it
  // does not fold a category the person opened. Starting closed.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = (id: AchievementCategory) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    onCategory(id);
  };
  return (
    <div id="achievement-journal-rail" className="achievement-journal-rail" data-achievement-rail="" hidden={!open}>
      <button type="button" aria-pressed={summary} data-achievement-summary-pick="" onClick={onSummary} className="rounded-lg border border-border bg-card px-2.5 py-1.5 text-start text-[13px] text-ink-secondary aria-pressed:bg-hover aria-pressed:text-ink">
        {t("achievements.journal.summary")}
      </button>
      <div className="flex flex-col gap-1" role="group" aria-label={t("achievements.categories")}>
        {ACHIEVEMENT_CATEGORIES.map((id) => {
          const groups = achievementGroups(id);
          const filed = groups.length > 0 ? fileCategory(id, unlocked) : null;
          const isOpen = expanded.has(id);
          const count = counts[id];
          const name = achievementCategoryLabel(id);
          const pressed = !summary && category === id && !groupId;
          return (
            <div key={id} className="flex flex-col gap-1">
              <button
                type="button"
                data-achievement-category={id}
                aria-pressed={pressed}
                aria-expanded={groups.length > 0 ? isOpen : undefined}
                onClick={() => (groups.length > 0 ? toggle(id) : onCategory(id))}
                className="flex w-full items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1.5 text-start text-[13px] text-ink-secondary hover:bg-hover aria-pressed:bg-hover aria-pressed:text-ink"
              >
                {groups.length > 0 && <ChevronRight size={14} aria-hidden="true" className={cn("shrink-0 transition-transform motion-reduce:transition-none", isOpen && "rotate-90")} />}
                <span className="min-w-0 flex-1 truncate">{name}</span>
                <span className="shrink-0 tabular-nums">{count.unlocked}/{count.total}</span>
              </button>
              {isOpen && filed && (
                <div className="achievement-journal-subs">
                  {filed.groups.filter((group) => group.ids.length > 0).map((group) => (
                    <button
                      key={group.id}
                      type="button"
                      data-achievement-group={group.id}
                      aria-pressed={groupId === group.id}
                      onClick={() => onGroup(id, group.id)}
                      className="rounded-md px-2 py-1 text-start text-[13px] text-ink-secondary hover:bg-hover aria-pressed:bg-panel aria-pressed:text-ink"
                    >
                      {localized(group.name)}
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <PageSearch value={search} onChange={onSearch} placeholder={t("achievements.searchLabel")} label={t("achievements.searchLabel")} data-achievement-search="" />
      <PageSegment
        label={t("achievements.filter")}
        value={status}
        onChange={onStatus}
        options={[
          { value: "all", label: t("achievements.category.all") },
          { value: "unlocked", label: t("achievements.filter.unlocked") },
          { value: "locked", label: t("achievements.filter.locked") },
        ]}
      />
      <label className="block">
        <span className={PAGE_FIELD_LABEL}>{t("achievements.rewardFilter")}</span>
        <select aria-label={t("achievements.rewardFilter")} data-achievement-reward-select="" value={reward} onChange={(event) => onReward(event.target.value as AchievementRewardFilter)} className={PAGE_SELECT}>
          {rewardOptions.map((id) => <option key={id} value={id}>{achievementRewardFilterLabel(id)}</option>)}
        </select>
      </label>
      {canClear && <button type="button" data-achievement-filter-reset="" onClick={onClear} className={PAGE_FILTER_RESET}>{t("routines.scope.reset")}</button>}
      <button type="button" data-achievements-menu-settings="" onClick={onSettings} className="inline-flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-start text-[13px] text-ink-secondary hover:bg-hover hover:text-ink">
        <Settings size={14} aria-hidden="true" />{t("achievements.cardUnlockSettings")}
      </button>
      <span className="sr-only">{place}</span>
    </div>
  );
}
