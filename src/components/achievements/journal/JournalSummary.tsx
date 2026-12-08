// The journal's summary: recent unlocks (description, date, points) and one
// bar per category. The head already says the total, the points and the
// streak, so none of those is repeated here (M-20261207-046).
import type { AchievementDefinition, AchievementItemState, Unlocks } from "../../../../shared/achievements";
import { ACHIEVEMENT_CATEGORIES, type AchievementCategory } from "../../../../shared/achievements";
import { t } from "@/lib/i18n";
import { achievementCategoryLabel } from "../AchievementsPage";
import type { AchievementCategoryCounts } from "../achievement-filters";
import { progressPercent } from "./present";
import { JournalRow } from "./JournalList";

export function JournalSummary({ recent, states, unlocked, unlocks, counts, onOpen, onCategory }: {
  recent: readonly AchievementDefinition[];
  states: ReadonlyMap<string, AchievementItemState>;
  unlocked: ReadonlySet<string>;
  unlocks: Unlocks;
  counts: AchievementCategoryCounts;
  onOpen: (id: string) => void;
  onCategory: (category: AchievementCategory) => void;
}) {
  return (
    <div className="flex flex-col gap-4" data-achievement-summary="">
      {recent.length > 0 && (
        <section className="flex flex-col gap-2" aria-label={t("achievements.recent")}>
          <h2 className="text-[13px] text-ink-secondary">{t("achievements.recent")}</h2>
          <div className="overflow-hidden rounded-xl border border-border bg-card">
            <ul className="divide-y divide-hairline/50">
              {recent.map((item) => (
                <JournalRow key={item.id} item={item} state={states.get(item.id)} unlocked={unlocked} unlocks={unlocks} onOpen={onOpen} recent />
              ))}
            </ul>
          </div>
        </section>
      )}
      <section className="flex flex-col gap-2" aria-label={t("achievements.journal.overview")} data-achievement-overview="">
        <h2 className="text-[13px] text-ink-secondary">{t("achievements.journal.overview")}</h2>
        <div className="achievement-journal-bars">
          {ACHIEVEMENT_CATEGORIES.map((id) => {
            const count = counts[id];
            const name = achievementCategoryLabel(id);
            return (
              <button
                key={id}
                type="button"
                data-achievement-overview-category={id}
                onClick={() => onCategory(id)}
                className="flex min-w-0 items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-start text-[13px] hover:bg-hover"
              >
                <span className="min-w-0 flex-1 truncate text-ink">{name}</span>
                <span className="achievement-progress w-16 shrink-0" role="progressbar" aria-valuemin={0} aria-valuemax={count.total} aria-valuenow={count.unlocked} aria-label={name} style={{ ["--tier" as string]: "var(--color-accent)" }}>
                  <span style={{ width: `${progressPercent(count.unlocked, count.total)}%` }} />
                </span>
                <span className="shrink-0 tabular-nums text-ink-secondary">{count.unlocked}/{count.total}</span>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
