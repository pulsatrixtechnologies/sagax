// Recent unlocks keep their own full-width section in the journal.
import type { AchievementDefinition, AchievementItemState, Unlocks } from "../../../../shared/achievements";
import { t } from "@/lib/i18n";
import { JournalRow } from "./JournalList";

export function JournalSummary({ recent, states, unlocked, unlocks, onOpen }: {
  recent: readonly AchievementDefinition[];
  states: ReadonlyMap<string, AchievementItemState>;
  unlocked: ReadonlySet<string>;
  unlocks: Unlocks;
  onOpen: (id: string) => void;
}) {
  return (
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
  );
}
