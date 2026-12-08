// The showcase editor (My profile v2, lot 6 [M-20261207-056]): unlocked
// achievements, one visible bot, one published app. Each pick saves at once.
// Streak and level are not chosen here (D-20261207-032). No share control
// (D-20261207-079).
import { ACHIEVEMENTS } from "../../../../shared/achievements-catalog";
import type { AchievementSnapshot } from "../../../../shared/achievements";
import { localized, saveProfileCard } from "@/lib/achievements";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { BotPageModal } from "../../bot-profile/BotPageModal";
import { formatPoints } from "../../achievements/AchievementsPage";
import { ShowcasePinButton } from "./ShowcasePinButton";
import { botsShown, pagesShown, type ShowcaseBot, type ShowcasePage } from "./tiles";

export function ShowcaseEditor({ snapshot, bots, pages, now, onClose }: {
  snapshot: AchievementSnapshot;
  bots: readonly ShowcaseBot[];
  pages: readonly ShowcasePage[] | null;
  now: number;
  onClose: () => void;
}) {
  const showcase = snapshot.card?.showcase;
  const pinned = showcase?.achievements ?? [];
  const unlocked = new Set(snapshot.items.filter((item) => item.unlockedAt).map((item) => item.id));
  const achievements = ACHIEVEMENTS.filter((item) => unlocked.has(item.id));
  const botChoices = botsShown(bots);
  const appChoices = pagesShown(pages, now);
  const pickBot = (botId: string | null) => {
    if ((showcase?.botId ?? null) === botId) return;
    void saveProfileCard({ showcase: { botId } });
  };
  const pickApp = (pageId: string | null) => {
    if ((showcase?.pageId ?? null) === pageId) return;
    void saveProfileCard({ showcase: { pageId } });
  };
  return (
    <BotPageModal
      id="my-profile-showcase"
      title={t("myProfile.showcase.editorTitle")}
      description={t("myProfile.showcase.editorHint")}
      size="wide"
      onClose={onClose}
    >
      <div data-my-profile-showcase-editor="" className="flex flex-col gap-6">
        <section className="flex flex-col gap-1">
          <h3 className="text-[13px] font-normal leading-[18px] text-ink-secondary">{t("myProfile.showcase.achievements")}</h3>
          {achievements.length === 0
            ? <p className="px-1 py-2 text-[14px] leading-5 text-ink-secondary">{t("myProfile.showcase.noAchievements")}</p>
            : achievements.map((item) => (
              <div key={item.id} className="flex items-center gap-3 px-1 py-1.5">
                <span className="min-w-0 flex-1 truncate text-[14px] leading-5 text-ink">{localized(item.name)}</span>
                <span className="shrink-0 tabular-nums text-[12px] leading-4 text-ink-secondary">+{formatPoints(item.points)}</span>
                <ShowcasePinButton id={item.id} achievements={pinned} />
              </div>
            ))}
        </section>
        <ChoiceList
          label={t("myProfile.showcase.botLabel")}
          empty={t("myProfile.showcase.noBots")}
          selected={showcase?.botId ?? null}
          choices={botChoices.map((bot) => ({ id: bot.id, label: bot.name }))}
          kind="bot"
          onPick={pickBot}
        />
        <ChoiceList
          label={t("myProfile.showcase.appLabel")}
          empty={pages === null ? "" : t("myProfile.showcase.noApps")}
          selected={showcase?.pageId ?? null}
          choices={appChoices.map((page) => ({ id: page.id, label: page.title }))}
          kind="app"
          onPick={pickApp}
        />
      </div>
    </BotPageModal>
  );
}

function ChoiceList({ label, empty, selected, choices, kind, onPick }: {
  label: string;
  empty: string;
  selected: string | null;
  choices: readonly { id: string; label: string }[];
  kind: "bot" | "app";
  onPick: (id: string | null) => void;
}) {
  const none = selected === null;
  return (
    <section className="flex flex-col gap-1">
      <h3 className="text-[13px] font-normal leading-[18px] text-ink-secondary">{label}</h3>
      {choices.length === 0
        ? empty ? <p className="px-1 py-2 text-[14px] leading-5 text-ink-secondary">{empty}</p> : null
        : (
          <div role="radiogroup" aria-label={label} className="flex flex-col">
            <Choice kind={kind} id="" label={t("myProfile.showcase.none")} pressed={none} onPick={() => onPick(null)} />
            {choices.map((choice) => (
              <Choice key={choice.id} kind={kind} id={choice.id} label={choice.label} pressed={selected === choice.id} onPick={() => onPick(choice.id)} />
            ))}
          </div>
        )}
    </section>
  );
}

function Choice({ kind, id, label, pressed, onPick }: { kind: "bot" | "app"; id: string; label: string; pressed: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={pressed}
      data-showcase-choice={kind}
      data-showcase-choice-id={id || "none"}
      onClick={onPick}
      className={cn("flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-[14px] leading-5 text-ink hover:bg-panel", pressed && "bg-panel")}
    >
      <span className="min-w-0 truncate">{label}</span>
      {pressed && <span className="shrink-0 text-[12px] leading-4 text-ink-secondary">{t("myProfile.showcase.pinned")}</span>}
    </button>
  );
}
