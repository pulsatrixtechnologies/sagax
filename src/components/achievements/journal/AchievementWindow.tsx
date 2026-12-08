// The achievement's window (M-20261207-039): the bot page's dialog, over the
// journal. State, the bar or the checklist, the share of people when the
// server sends one, and the rewards. A locked secret stays masked. An
// unlocked one can be pinned to the showcase (lot 6, 8.15.20).
import { ACHIEVEMENTS } from "../../../../shared/achievements-catalog";
import type { AchievementItemState, Unlocks } from "../../../../shared/achievements";
import { useAchievements } from "@/lib/achievements";
import { t } from "@/lib/i18n";
import { BotPageModal } from "../../bot-profile/BotPageModal";
import { ShowcasePinButton } from "../../my-profile/showcase/ShowcasePinButton";
import { MasteryUnlockPreview } from "../AchievementsPage";
import { JournalCriteria, JournalProgressBar } from "./JournalList";
import { presentAchievement } from "./present";

export function AchievementWindow({ id, state, unlocked, unlocks, onClose }: {
  id: string;
  state?: AchievementItemState;
  unlocked: ReadonlySet<string>;
  unlocks: Unlocks;
  onClose: () => void;
}) {
  const pinned = useAchievements().snapshot?.card?.showcase?.achievements ?? [];
  const item = ACHIEVEMENTS.find((entry) => entry.id === id);
  if (!item) return null;
  const view = presentAchievement(item, state, unlocked, unlocks);
  const stateText = view.unlocked && view.date
    ? t("achievements.panel.unlockedOn", { date: view.date })
    : view.progress || view.criteria
      ? t("achievements.journal.inProgress")
      : t("achievements.locked");
  const place = view.groupLabel ? `${view.categoryLabel} · ${view.groupLabel}` : view.categoryLabel;
  return (
    <BotPageModal
      id={view.secret ? "achievement-secret" : `achievement-${item.id}`}
      title={view.name}
      description={place}
      size="medium"
      onClose={onClose}
    >
      <div
        className="achievement-row flex flex-col gap-4"
        data-achievement-window=""
        data-achievement-detail={view.secret ? "secret-achievement" : item.id}
        data-tier={view.tier}
        data-unlocked={view.unlocked ? "" : undefined}
        data-secret={view.secret ? "" : undefined}
      >
        <p className="text-[14px] leading-5 text-ink">{view.description}</p>
        <JournalProgressBar view={view} />
        {view.criteria && <JournalCriteria steps={view.criteria} hiddenCount={view.hiddenCount} labelled />}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(130px,1fr))] gap-2.5">
          <div className="rounded-lg bg-panel px-3 py-2.5">
            <span className="block text-[12px] text-ink-secondary">{t("achievements.journal.state")}</span>
            <span className="text-[14px] text-ink">{stateText}</span>
          </div>
          {view.percent !== undefined && (
            <div className="rounded-lg bg-panel px-3 py-2.5">
              <span className="block text-[12px] text-ink-secondary">{t("achievements.journal.share")}</span>
              <span className="text-[14px] text-ink">{t("achievements.percent", { percent: view.percent })}</span>
            </div>
          )}
          {!view.secret && (
            <div className="rounded-lg bg-panel px-3 py-2.5">
              <span className="block text-[12px] text-ink-secondary">{t("achievements.rewardFilter")}</span>
              <span className="achievement-row-points" data-achievement-detail-points="">{view.pointsText}</span>
              <span className="ml-1 text-[12px] text-ink-secondary">{t("achievements.pointsUnit")}</span>
            </div>
          )}
          <div className="rounded-lg bg-panel px-3 py-2.5">
            <span className="block text-[12px] text-ink-secondary">{t("achievements.journal.tier")}</span>
            <span className="achievement-row-tier text-[14px] font-medium">{view.tierLabel}</span>
          </div>
        </div>
        {view.unlocked && !view.secret && <ShowcasePinButton id={item.id} achievements={pinned} />}
        {view.rewards.length > 0 && (
          <ul className="flex flex-col gap-0.5 text-[13px] leading-5 text-ink-secondary">
            {view.rewards.map((line) => <li key={line}>{line}</li>)}
          </ul>
        )}
        {item.category === "mastery" && !view.secret && <MasteryUnlockPreview item={item} unlocked={view.unlocked} unlocks={unlocks} />}
      </div>
    </BotPageModal>
  );
}
