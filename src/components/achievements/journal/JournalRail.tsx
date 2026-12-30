// The summary and the expanded navigation share the same category rows.
// Only the disclosure changes the visibility of filters and subcategories.
import { SettingsChoiceBlocks } from "../../settings/SettingsChoiceBlocks";
import { useUiZoneProps } from "../../ui-customize/UiCustomizeMode";
import { progressPercent } from "./present";
import { useState } from "react";
import { ChevronRight, Settings } from "lucide-react";
import { achievementGroups, fileCategory } from "../../../../shared/achievements-groups";
import { ACHIEVEMENT_CATEGORIES, type AchievementCategory } from "../../../../shared/achievements";
import { localized } from "@/lib/achievements";
import { t } from "@/lib/i18n";
import { GROUPED_CARD, GROUPED_ROW, PANEL_LABEL } from "@/lib/grouped-card";
import { cn } from "@/lib/cn";
import { PAGE_ROW, PAGE_FIELD_LABEL, PAGE_FILTER_RESET, PAGE_SELECT, PageSearch, PageSegment } from "../../content-page";
import { achievementCategoryLabel } from "../AchievementsPage";
import {
  achievementRewardFilterLabel,
  type AchievementCategoryCounts,
  type AchievementRewardFilter,
  type AchievementStatusFilter,
} from "../achievement-filters";

export function JournalRail({ overview, onRail, open, place, summary, category, groupId, unlocked, counts, status, reward, rewardOptions, search, canClear, onSummary, onCategory, onGroup, onStatus, onReward, onSearch, onClear, onSettings }: {
  overview: boolean;
  onRail: (open: boolean) => void;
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
  const filters = useUiZoneProps("achievementFilters");
  const zone = useUiZoneProps("achievementCategories");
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
  const rows = overview || open ? Object.fromEntries(ACHIEVEMENT_CATEGORIES.map((id) => {
    const groups = open ? achievementGroups(id) : [];
    const filed = groups.length > 0 ? fileCategory(id, unlocked) : null;
    const isOpen = open && expanded.has(id);
    const count = counts[id];
    const name = achievementCategoryLabel(id);
    const pressed = !summary && category === id && !groupId;
    return [id, (
      <div className="border-hairline-weak">
        <button
          type="button"
          data-achievement-category={id}
          data-achievement-overview-category={overview ? id : undefined}
          aria-pressed={pressed}
          aria-expanded={groups.length > 0 ? isOpen : undefined}
          onClick={() => (groups.length > 0 ? toggle(id) : onCategory(id))}
          className={cn(GROUPED_ROW, "flex w-full items-center gap-2 border-b-0 text-start text-[13px] leading-[18px] text-ink hover:bg-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent aria-pressed:bg-hover")}
        >
          {groups.length > 0 && <ChevronRight size={14} aria-hidden="true" className={cn("shrink-0 transition-transform motion-reduce:transition-none", isOpen && "rotate-90")} />}
          <span className="min-w-0 flex-1">{name}</span>
          <span className="achievement-progress w-16 shrink-0" role="progressbar" aria-valuemin={0} aria-valuemax={count.total} aria-valuenow={count.unlocked} aria-label={name} style={{ ["--tier" as string]: "var(--color-accent)" }}>
            <span style={{ width: `${progressPercent(count.unlocked, count.total)}%` }} />
          </span>
          <span className="w-12 shrink-0 text-end tabular-nums text-ink-secondary">{count.unlocked}/{count.total}</span>
        </button>
        {isOpen && filed && (
          <div className="achievement-journal-subs pb-2">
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
    )];
  })) : {};
  return (
    <section className="flex min-w-0 flex-col gap-2" data-achievement-overview={overview ? "" : undefined}>
      <div className="flex items-center justify-between gap-2">
        <h2 className={PANEL_LABEL}>{t("achievements.categories")}</h2>
        <button
          type="button"
          data-achievement-rail-toggle=""
          aria-expanded={open}
          aria-controls="achievement-journal-rail"
          aria-label={t("achievements.journal.toggle", { place })}
          onClick={() => onRail(!open)}
          className={cn(PAGE_ROW, "min-w-0 text-[13px] text-ink-secondary focus-visible:ring-2 focus-visible:ring-accent")}
        >
          <span className="truncate">{place}</span>
          <ChevronRight size={14} aria-hidden="true" className={cn("shrink-0 transition-transform motion-reduce:transition-none", open && "rotate-90")} />
        </button>
      </div>
      <div {...filters} id="achievement-journal-rail" className="achievement-journal-rail" data-achievement-rail="" hidden={!open}>
        <SettingsChoiceBlocks zoneId="achievementFilters" items={{
          search: (
            <PageSearch value={search} onChange={onSearch} placeholder={t("achievements.searchLabel")} label={t("achievements.searchLabel")} data-achievement-search="" />
          ),
          status: (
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
          ),
          reward: (
            <label className="block">
              <span className={PAGE_FIELD_LABEL}>{t("achievements.rewardFilter")}</span>
              <select aria-label={t("achievements.rewardFilter")} data-achievement-reward-select="" value={reward} onChange={(event) => onReward(event.target.value as AchievementRewardFilter)} className={PAGE_SELECT}>
                {rewardOptions.map((id) => <option key={id} value={id}>{achievementRewardFilterLabel(id)}</option>)}
              </select>
            </label>
          ),
          reset: canClear ? (
            <button type="button" data-achievement-filter-reset="" onClick={onClear} className={PAGE_FILTER_RESET}>{t("routines.scope.reset")}</button>
          ) : null,
          cardSettings: (
            <button type="button" data-achievements-menu-settings="" onClick={onSettings} className="inline-flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-start text-[13px] text-ink-secondary hover:bg-hover hover:text-ink">
              <Settings size={14} aria-hidden="true" />{t("achievements.cardUnlockSettings")}
            </button>
          ),
        }} />
      </div>
      {(overview || open) && (
        <div {...zone} className={cn(GROUPED_CARD, "empty:hidden [&>[data-ui-movable]:not(:last-child)>div]:border-b")} role="group" aria-label={overview ? t("achievements.journal.overview") : t("achievements.categories")}>
          <SettingsChoiceBlocks zoneId="achievementCategories" items={{
            summary: open ? (
              <button type="button" aria-pressed={summary} data-achievement-summary-pick="" onClick={onSummary}
                className={cn(GROUPED_ROW, "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent text-start text-[13px] text-ink-secondary hover:bg-hover aria-pressed:bg-hover aria-pressed:text-ink")}>
                {t("achievements.journal.summary")}
              </button>
            ) : null,
            ...rows,
          }} />
        </div>
      )}
    </section>
  );
}
