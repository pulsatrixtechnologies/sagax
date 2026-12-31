// The summary and the expanded navigation share the same category rows.
// Only the disclosure changes the visibility of filters and subcategories.
import { SettingsChoiceBlocks } from "../../settings/SettingsChoiceBlocks";
import { useUiCustomize, useUiZoneProps } from "../../ui-customize/UiCustomizeMode";
import { progressPercent } from "./present";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronRight, Settings } from "lucide-react";
import { achievementGroups, fileCategory } from "../../../../shared/achievements-groups";
import { ACHIEVEMENT_CATEGORIES, type AchievementCategory } from "../../../../shared/achievements";
import { localized } from "@/lib/achievements";
import { t } from "@/lib/i18n";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { GROUPED_CARD, GROUPED_ROW } from "@/lib/grouped-card";
import { cn } from "@/lib/cn";
import { PAGE_ROW, PAGE_FIELD_LABEL, PAGE_FILTER_RESET, PAGE_SELECT, PageSearch, PageSegment } from "../../content-page";
import { achievementCategoryLabel } from "../AchievementsPage";
import {
  achievementRewardFilterLabel,
  type AchievementCategoryCounts,
  type AchievementRewardFilter,
  type AchievementStatusFilter,
} from "../achievement-filters";

// A pick shows the picked row, its sub-categories and the first results
// together: from the top of the page when they fit there, otherwise from the
// top of the column beside the results, or from the picked row above them.
function revealSelection(button: HTMLElement) {
  const scroller = button.closest<HTMLElement>("[data-profile-frame-scroll]");
  if (!scroller) return;
  scroller.scrollTop = 0;
  const row = button.closest("[data-journal-row]");
  const column = button.closest("section");
  const results = button.closest("[data-achievement-browse]")?.querySelector("[data-achievement-results]");
  if (results && column) {
    const top = results.getBoundingClientRect().top;
    if (top - scroller.getBoundingClientRect().top > scroller.clientHeight * 0.6) {
      const beside = top <= column.getBoundingClientRect().top;
      (beside ? column : row)?.scrollIntoView({ block: "start" });
    }
  }
  row?.scrollIntoView({ block: "nearest" });
}

export function JournalRail({ recent, results, overview, onRail, open, place, summary, category, groupId, unlocked, counts, status, reward, rewardOptions, search, canClear, onSummary, onCategory, onGroup, onStatus, onReward, onSearch, onClear, onSettings }: {
  recent: ReactNode;
  results: ReactNode;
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
  const { active: customizing } = useUiCustomize();
  const order = useUiLayout().zones.achievementJournal.order;
  const picked = useRef<HTMLElement | null>(null);
  // In one column, the results follow what the person used last: the controls
  // or the categories. Nothing folds on its own (M-20261207-044).
  const [filtering, setFiltering] = useState(false);
  const pick = (button: HTMLElement) => {
    picked.current = button;
    setFiltering(false);
  };
  const filter = <T,>(apply: (value: T) => void) => (value: T) => {
    setFiltering(true);
    apply(value);
  };
  // After the commit: the rows and the results are at their new place.
  useLayoutEffect(() => {
    const button = picked.current;
    picked.current = null;
    if (button?.isConnected) revealSelection(button);
  });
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
      <div data-journal-row="" className="scroll-mt-14">
        <button
          type="button"
          data-achievement-category={id}
          data-achievement-overview-category={overview ? id : undefined}
          aria-pressed={pressed}
          aria-expanded={groups.length > 0 ? isOpen : undefined}
          onClick={(event) => {
            pick(event.currentTarget);
            if (groups.length > 0) toggle(id);
            else onCategory(id);
          }}
          className={cn(GROUPED_ROW, "flex w-full items-center gap-2 border-b-0 text-start text-[13px] leading-[18px] text-ink hover:bg-hover aria-pressed:bg-hover")}
        >
          {open && <ChevronRight size={14} aria-hidden="true" className={cn("shrink-0 transition-transform motion-reduce:transition-none", groups.length === 0 && "invisible", isOpen && "rotate-90")} />}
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
                onClick={(event) => {
                  pick(event.currentTarget);
                  onGroup(id, group.id);
                }}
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
  const filtersLabel = t("routineCalendar.filters");
  const controls = (
    <div className="achievement-controls flex min-w-0 flex-col gap-2">
      <div className="flex items-center justify-start gap-2">
        <button
          type="button"
          data-achievement-rail-toggle=""
          aria-expanded={open}
          aria-controls="achievement-journal-rail"
          aria-label={t("achievements.journal.toggle", { place: filtersLabel })}
          onClick={() => onRail(!open)}
          className={cn(PAGE_ROW, "min-w-0 text-[13px] text-ink-secondary focus-visible:ring-2 focus-visible:ring-accent")}
        >
          <span className="truncate">{filtersLabel}</span>
          <ChevronRight size={14} aria-hidden="true" className={cn("shrink-0 transition-transform motion-reduce:transition-none", open && "rotate-90")} />
        </button>
        {!open && !summary && <span className="truncate text-[13px] text-ink-secondary">{place}</span>}
      </div>
      <div {...filters} id="achievement-journal-rail" className="achievement-journal-rail" data-achievement-rail="" hidden={!open}>
        <SettingsChoiceBlocks zoneId="achievementFilters" items={{
          search: (
            <PageSearch value={search} onChange={filter(onSearch)} placeholder={t("achievements.searchLabel")} label={t("achievements.searchLabel")} data-achievement-search="" />
          ),
          status: (
            <PageSegment
              label={t("achievements.filter")}
              value={status}
              onChange={filter(onStatus)}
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
              <select aria-label={t("achievements.rewardFilter")} data-achievement-reward-select="" value={reward} onChange={(event) => filter(onReward)(event.target.value as AchievementRewardFilter)} className={PAGE_SELECT}>
                {rewardOptions.map((id) => <option key={id} value={id}>{achievementRewardFilterLabel(id)}</option>)}
              </select>
            </label>
          ),
          reset: (
            <button type="button" data-achievement-filter-reset="" disabled={!canClear} onClick={onClear} className={cn(PAGE_FILTER_RESET, "disabled:invisible")}>{t("routines.scope.reset")}</button>
          ),
          cardSettings: (
            <button type="button" data-achievements-menu-settings="" onClick={onSettings} className="inline-flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-start text-[13px] text-ink-secondary hover:bg-hover hover:text-ink">
              <Settings size={14} aria-hidden="true" /><span>{t("achievements.cardUnlockSettings")}</span>
            </button>
          ),
        }} />
      </div>
    </div>
  );
  const categories = overview || open ? (
    <section className="flex min-w-0 scroll-mt-14 flex-col gap-2" data-achievement-overview={overview ? "" : undefined}>
      <h2 className="text-[13px] text-ink-secondary">{t("achievements.categories")}</h2>
      <div {...zone} className={cn(GROUPED_CARD, "achievement-categories empty:hidden")} role="group" aria-label={overview ? t("achievements.journal.overview") : t("achievements.categories")}>
        <SettingsChoiceBlocks zoneId="achievementCategories" items={{
          summary: open ? (
            <button type="button" aria-pressed={summary} data-journal-row="" data-achievement-summary-pick="" onClick={(event) => { pick(event.currentTarget); onSummary(); }}
              className={cn(GROUPED_ROW, "text-start text-[13px] text-ink-secondary hover:bg-hover aria-pressed:bg-hover aria-pressed:text-ink")}>
              {t("achievements.journal.summary")}
            </button>
          ) : null,
          ...rows,
        }} />
      </div>
    </section>
  ) : null;

  // The categories keep one place in the tree, so a pick never takes the
  // keyboard focus from its row. Only the results change side: ahead of the
  // categories after a filter, after them once one is picked.
  // They stay under the controls when Customize puts those last.
  const resultsFirst = summary || filtering;
  const categoriesAt = order.indexOf("categories");
  const beside = !customizing && categoriesAt >= 0 && order.indexOf("filters") < categoriesAt;
  const list = results ? <div className="min-w-0" data-achievement-results="">{results}</div> : null;

  return (
    <>
      <SettingsChoiceBlocks zoneId="achievementJournal" items={{
        filters: controls,
        recent,
        categories: categories || (beside && list) ? (
          <div className="achievement-browse" data-achievement-browse="" data-split={beside && list && categories ? "" : undefined}>
            {beside && resultsFirst && list}
            {categories}
            {beside && !resultsFirst && list}
          </div>
        ) : null,
      }} />
      {!beside && list}
    </>
  );
}
