// The Achievements tab (My profile v2, lot 5, M-20261207-037, M-20261207-056).
import { useEffect, useMemo } from "react";
import { SettingsChoiceBlocks } from "../../settings/SettingsChoiceBlocks";
import { useUiZoneProps } from "../../ui-customize/UiCustomizeMode";
import { ACHIEVEMENTS } from "../../../../shared/achievements-catalog";
import { achievementGroupById } from "../../../../shared/achievements-groups";
import type { AchievementCategory } from "../../../../shared/achievements";
import { loadAchievements, localized, reportAchievement, unlocksFromSnapshot, useAchievements } from "@/lib/achievements";
import { t } from "@/lib/i18n";
import { PAGE_PRIMARY_SMALL_BUTTON, PageEmpty } from "../../content-page";
import { achievementCategoryLabel } from "../AchievementsPage";
import {
  achievementCategoryCounts,
  achievementMatches,
  achievementRewardFilters,
  type AchievementRewardFilter,
  type AchievementStatusFilter,
  type AchievementsNavCategory,
} from "../achievement-filters";
import { AchievementWindow } from "./AchievementWindow";
import { JournalList } from "./JournalList";
import { JournalRail } from "./JournalRail";
import { JournalSummary } from "./JournalSummary";
import "./journal.css";

export function AchievementJournal({ summary, category, groupId, status, reward, search, openId, railOpen, onSummary, onCategory, onGroup, onStatus, onReward, onSearch, onOpen, onRail, onClear, onSettings }: {
  summary: boolean;
  category: AchievementsNavCategory;
  groupId: string | null;
  status: AchievementStatusFilter;
  reward: AchievementRewardFilter;
  search: string;
  openId: string | null;
  railOpen: boolean;
  onSummary: () => void;
  onCategory: (id: AchievementCategory) => void;
  onGroup: (category: AchievementCategory, groupId: string) => void;
  onStatus: (status: AchievementStatusFilter) => void;
  onReward: (reward: AchievementRewardFilter) => void;
  onSearch: (search: string) => void;
  onOpen: (id: string | null) => void;
  onRail: (open: boolean) => void;
  onClear: () => void;
  onSettings: () => void;
}) {
  const zone = useUiZoneProps("achievementJournal");
  const { status: availability, snapshot } = useAchievements();
  useEffect(() => {
    void loadAchievements();
    reportAchievement("achievements.viewed");
  }, []);

  const unlocked = useMemo(() => new Set((snapshot?.items ?? []).filter((item) => item.unlockedAt).map((item) => item.id)), [snapshot]);
  const states = useMemo(() => new Map((snapshot?.items ?? []).map((item) => [item.id, item])), [snapshot]);
  const counts = useMemo(() => achievementCategoryCounts(unlocked), [unlocked]);
  const unlocks = unlocksFromSnapshot(snapshot ?? { rewards: [] });
  const narrowed = status !== "all" || reward !== "all" || search.trim() !== "";
  const showSummary = summary && !narrowed;
  const group = groupId ? achievementGroupById(groupId) : undefined;
  const ids = group ? new Set(group.ids.filter((id) => unlocked.has(id) || !ACHIEVEMENTS.find((item) => item.id === id)?.hidden)) : undefined;
  const shown = ACHIEVEMENTS.filter((item) => achievementMatches(item, states.get(item.id)?.unlockedAt, {
    category: summary ? "all" : category,
    status,
    reward,
    search,
    maskSecretRewards: true,
    ids,
  }, unlocks));
  const place = journalPlace(summary, category, groupId);
  const canClear = !summary || groupId !== null || narrowed;

  if (availability === "unavailable") {
    return <div className="mt-5" data-achievements-unavailable=""><PageEmpty title={t("achievements.unavailable")}>{null}</PageEmpty></div>;
  }
  if (!snapshot) return <p role="status" className="flex items-center gap-2 p-3 text-[12px] text-ink-secondary">{t("achievements.loading")}</p>;

  const recent = snapshot.recent
    .map((id) => ACHIEVEMENTS.find((item) => item.id === id))
    .filter((item): item is NonNullable<typeof item> => Boolean(item && (!item.hidden || states.get(item.id)?.unlockedAt)));

  return (
    <div {...zone} className="mt-3 flex min-w-0 flex-col gap-3" data-achievement-journal="" data-achievement-summary={showSummary ? "" : undefined}>
      <SettingsChoiceBlocks zoneId="achievementJournal" items={{
        recent: showSummary && recent.length > 0 ? (
          <JournalSummary recent={recent} states={states} unlocked={unlocked} unlocks={unlocks} onOpen={onOpen} />
        ) : null,
        categories: (
          <JournalRail
            overview={showSummary}
            onRail={onRail}
            open={railOpen}
            place={place}
            summary={summary}
            category={category}
            groupId={groupId}
            unlocked={unlocked}
            counts={counts}
            status={status}
            reward={reward}
            rewardOptions={achievementRewardFilters(unlocks)}
            search={search}
            canClear={canClear}
            onSummary={onSummary}
            onCategory={onCategory}
            onGroup={onGroup}
            onStatus={onStatus}
            onReward={onReward}
            onSearch={onSearch}
            onClear={onClear}
            onSettings={onSettings}
          />
        ),
      }} />
      {!showSummary && (
        <div className="min-w-0">
          {shown.length === 0 ? (
            <div data-achievements-empty="">
              <PageEmpty title={t("achievements.empty")} action={<button type="button" className={PAGE_PRIMARY_SMALL_BUTTON} onClick={onClear}>{t("routines.scope.reset")}</button>}>
                {t("achievements.emptyHint")}
              </PageEmpty>
            </div>
          ) : (
            <JournalList
              category={summary ? "all" : category}
              items={shown}
              states={states}
              unlocked={unlocked}
              unlocks={unlocks}
              onOpen={onOpen}
              headings={!summary && category !== "all" && !groupId}
            />
          )}
        </div>
      )}
      {openId && <AchievementWindow id={openId} state={states.get(openId)} unlocked={unlocked} unlocks={unlocks} onClose={() => onOpen(null)} />}
    </div>
  );
}

function journalPlace(summary: boolean, category: AchievementsNavCategory, groupId: string | null): string {
  if (summary || category === "all") return t("routineCalendar.filters");
  const name = achievementCategoryLabel(category);
  const group = groupId ? achievementGroupById(groupId) : undefined;
  return group ? t("achievements.journal.place", { category: name, group: localized(group.name) }) : name;
}
