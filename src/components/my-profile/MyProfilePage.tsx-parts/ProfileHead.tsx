// My profile's head (My profile v2, lot 1 [M-20261207-041]): the photo over the banner's lower edge, the name with the
// chosen title beside it (only while "Show my title" is on, plain secondary grey as the bot page's "Name · Label",
// never a pill), one grey line (level, bots) and the person's own figures on the right. A colleague's page draws the
// same head, figures and level card (ColleagueProfilePage.tsx). The photo is the person's own-photo control where
// they can change it: the account row's control on an organization server, Settings > Account for the operator of a
// personal server.
import type { ReactNode } from "react";
import { Flame, Trophy } from "lucide-react";

import type { AchievementSnapshot } from "../../../../shared/achievements";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { levelProgress, shownTitleId } from "@/lib/my-profile";
import { teamMapBotCount } from "@/lib/team-map";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import type { AchievementCategoryCounts } from "../../achievements/achievement-filters";
import { formatPoints } from "../../achievements/AchievementsPage";
import { achievementTitleName } from "../../achievements/MemberCard";
import { PersonAvatar } from "../../MessageAuthor";
import { PERSON_PROFILE_HUE } from "../../PersonBanner";
import { PROFILE_CARD_BOX } from "../../profile-card";
import { OwnAvatarField, OwnAvatarStatusLine, ownPhotoControl, setOwnAvatarNotice, useOwnAvatarNotice } from "../../settings/OwnAvatarField";
import { useProfilePerson } from "../useProfilePerson";

/** The photo's size on the head. */
const PHOTO = 88;

/** A person's figures at the right of their name: points (when shown), streak (while one runs) and unlocked of
 * total. A colleague's card carries no streak, and no points when they turned "Show my points" off. */
export function ProfileStats({ points: total, streak = 0, counts }: { points?: number; streak?: number; counts: AchievementCategoryCounts["all"] }) {
  const points = total === undefined ? "" : t("achievements.colleaguePoints", { points: formatPoints(total) });
  const days = t("achievements.streak", { days: streak });
  const unlocked = t("achievements.unlockedCount", { count: counts.unlocked, total: counts.total });
  const figure = "inline-flex items-center gap-1.5 whitespace-nowrap";
  return (
    <div data-my-profile-stats="" className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[14px] font-medium leading-5 tabular-nums text-ink">
      {total !== undefined && <span role="img" data-my-profile-points="" title={points} aria-label={points} className={figure}><Trophy size={15} aria-hidden="true" className="text-primary-badge" />{formatPoints(total)}</span>}
      {streak > 0 && <span role="img" data-my-profile-streak="" title={days} aria-label={days} className={figure}><Flame size={15} aria-hidden="true" className="text-warning" />{streak}</span>}
      <span role="img" data-my-profile-unlocked="" title={unlocked} aria-label={unlocked} className={figure}>{counts.unlocked} / {counts.total}</span>
    </div>
  );
}

/** The level card: the level, its bar and what is left to the next one. Under 560px of column the bar takes its own
 * line under the two, so a long sentence (French) never pushes the card past the page. */
export function LevelCard({ snapshot }: { snapshot: Pick<AchievementSnapshot, "points" | "level"> }) {
  const { level } = snapshot;
  return (
    <div data-my-profile-level="" className={cn("mt-[18px] flex items-center gap-x-3 gap-y-2 px-[18px] py-3.5 text-[14px] leading-5 @max-[560px]/profile:flex-wrap @max-[560px]/profile:justify-between", PROFILE_CARD_BOX)}>
      <strong className="shrink-0 font-semibold text-ink">{t("achievements.level", { level: level.level })}</strong>
      <div className="achievement-progress min-w-[80px] flex-1 @max-[560px]/profile:order-last @max-[560px]/profile:basis-full" style={{ ["--tier" as string]: `var(${PERSON_PROFILE_HUE})` }} role="progressbar" aria-valuemin={0} aria-valuemax={level.to - level.from} aria-valuenow={snapshot.points - level.from} aria-label={t("achievements.nextLevel")}>
        <span style={{ width: `${levelProgress(snapshot)}%` }} />
      </div>
      <span className="min-w-0 tabular-nums text-ink-secondary">{t("achievements.toNext", { points: formatPoints(level.to - snapshot.points) })}</span>
    </div>
  );
}

/** A person's photo over the banner's lower edge, then their name (with their title beside it when one shows) and one
 * grey line, their figures on the right. */
export function ProfileHead({ photo, name, title, line, stats }: { photo: ReactNode; name: string; title?: string | null; line: ReactNode; stats?: ReactNode }) {
  return (
    <header data-my-profile-head="" className="relative z-[1] -mt-[46px] flex flex-wrap items-end justify-between gap-x-5 gap-y-3">
      <div className="flex min-w-0 flex-col gap-2.5">
        <span data-my-profile-photo="" className="flex size-[88px] shrink-0 rounded-full bg-app ring-1 ring-hairline/60">{photo}</span>
        <div className="min-w-0">
          <h1 data-my-profile-heading="" className="text-[26px] font-medium leading-8 tracking-[-0.015em] text-ink [overflow-wrap:anywhere] @max-[560px]/profile:text-[24px]">
            <span data-my-profile-name="">{name}</span>
            {title && (
              <>
                <span aria-hidden="true" className="px-2.5 font-normal text-ink-secondary">·</span>
                <span data-my-profile-title="" className="font-normal text-ink-secondary">{title}</span>
              </>
            )}
          </h1>
          {line && <p data-my-profile-line="" className="mt-0.5 text-[14px] leading-5 text-ink-secondary">{line}</p>}
        </div>
      </div>
      {stats}
    </header>
  );
}

/** The photo the person changes from the head: their own-photo control at the head's size, or their face alone where
 * they cannot change it here. */
function OwnPhoto() {
  const dispatch = useStoreDispatch();
  const person = useProfilePerson();
  const viewer = useStoreSelector((state) => state.config?.viewer);
  const control = ownPhotoControl(viewer);
  const face = <PersonAvatar avatarUrl={person.avatarUrl} initials={person.initials} size={PHOTO} />;
  if (control?.kind === "perspicax") {
    return <OwnAvatarField principalId={control.principalId} avatarUrl={person.avatarUrl} initials={person.initials} size={PHOTO} onStatus={setOwnAvatarNotice} />;
  }
  if (control?.kind === "server") {
    // the operator's photo menu lives in Settings > Account
    const label = t("settings.profile.changeAvatar");
    return (
      <button type="button" data-my-profile-photo-open="" onClick={() => dispatch({ type: "toggleAppSettings", open: true, section: "account" })} aria-label={label} title={label}
        className="flex rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70">
        {face}
      </button>
    );
  }
  return face;
}

/** My profile's head: the person's own photo control, name, title, line and figures. */
export function MyProfileHead({ snapshot, counts }: { snapshot: AchievementSnapshot | null; counts: AchievementCategoryCounts["all"] | null }) {
  const person = useProfilePerson();
  const botCount = useStoreSelector((state) => state.bots.filter((bot) => !bot.hidden).length);
  const photoStatus = useOwnAvatarNotice();
  const titleId = snapshot ? shownTitleId(snapshot.settings) : null;
  const line = [
    snapshot ? t("achievements.level", { level: snapshot.level.level }) : "",
    botCount > 0 ? teamMapBotCount(botCount) : "",
  ].filter(Boolean).join(" · ");
  return (
    <>
      <ProfileHead
        photo={<OwnPhoto />}
        name={person.name}
        title={titleId ? achievementTitleName(titleId) : null}
        line={line}
        stats={snapshot && counts && <ProfileStats points={snapshot.points} streak={snapshot.streak} counts={counts} />}
      />
      <OwnAvatarStatusLine status={photoStatus} />
    </>
  );
}
