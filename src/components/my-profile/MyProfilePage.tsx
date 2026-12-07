// My profile's own page (#6179; the approved mock-up version 12, D-20261202-016, D-20261130-047): one scrolling page
// in the profile's frame. A 150px banner with three round buttons (Edit profile, Settings, Close), the person's
// photo over the banner's lower edge, their name, one grey line (level, chosen title, bots) and their own figures on
// the right (points, streak, unlocked), the level card, then a section per Tools page, in order: Achievements,
// Routines, My team, Memory, My computers (profile-sections.tsx; which ones show: src/lib/my-profile.ts). Browse Bots
// is not a section: it stays in Connect apps (D-20261202-021).
//
// The banner is a person's (PersonBanner, the bot page's ProfileBanner in the skin's colour); the trophy and the level
// bar wear the same token, so the head of the page reads as one colour in every skin. A colleague's profile page
// (ColleagueProfilePage.tsx, D-20261207-003) draws the same banner bar, head, figures and level card from here.
import { useEffect, useMemo, type CSSProperties, type ReactNode } from "react";
import { Flame, Pencil, Settings, Trophy } from "lucide-react";

import type { AchievementSnapshot } from "../../../shared/achievements";
import { loadAchievements, useAchievements } from "@/lib/achievements";
import { CIRCLE_CLOSE_BUTTON, CIRCLE_ICON } from "@/lib/circle-button";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { levelProgress, profileSections, type ProfileSection } from "@/lib/my-profile";
import { useProfileSummary } from "@/lib/profile-summary";
import { teamMapBotCount } from "@/lib/team-map";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { achievementCategoryCounts, type AchievementCategoryCounts } from "../achievements/achievement-filters";
import { formatPoints } from "../achievements/AchievementsPage";
import { achievementTitleName } from "../achievements/MemberCard";
import { PageBody } from "../content-page";
import { useCaptionChrome } from "../DesktopCapabilities";
import { PersonAvatar } from "../MessageAuthor";
import { PERSON_PROFILE_HUE, PersonBanner } from "../PersonBanner";
import { PROFILE_CARD_BOX } from "../profile-card";
import { WindowCloseButton } from "../WindowCloseButton";
import { AchievementsSection, ComputersSection, MemorySection, RoutinesSection, TeamSection, type OpenProfileView } from "./profile-sections";
import { useProfileInnerBack } from "./ProfileViewFrame";
import { useProfilePerson } from "./useProfilePerson";

/** The banner's height; the buttons' row is pulled back up over it by the same measure. */
const BANNER_HEIGHT = "h-[150px]";

/** A person's banner and, floating at its top right, its round buttons, Close last. The banner is the window's drag
 * handle and scrolls away with the page, as the bot page's does; only the buttons take the pointer. */
export function ProfileBannerBar({ onClose, children }: { onClose: () => void; children?: ReactNode }) {
  const { dragProps, noDragStyle, controlsShiftStyle } = useCaptionChrome();
  const { style: dragStyle, ...dragRest } = dragProps as { style?: CSSProperties } & { [key: `data-${string}`]: string | undefined };
  return (
    <>
      <PersonBanner data-my-profile-banner="" {...dragRest} heightClass={BANNER_HEIGHT} style={dragStyle} />
      <div data-my-profile-banner-bar="" className="pointer-events-none sticky top-0 z-20 -mt-[150px] mb-[calc(150px-var(--app-topbar-height))] flex h-(--app-topbar-height) shrink-0 items-center justify-end bg-transparent px-3">
        <div className="pointer-events-auto flex shrink-0 items-center gap-2" style={controlsShiftStyle ?? noDragStyle}>
          {children}
          <WindowCloseButton onClose={onClose} place="relative shrink-0" data-my-profile-close="" />
        </div>
      </div>
    </>
  );
}

/** My profile's banner: Edit profile (where the server keeps achievements: it holds the card settings), Settings,
 * Close. */
export function MyProfileBanner({ onClose }: { onClose: () => void }) {
  const dispatch = useStoreDispatch();
  const { status } = useAchievements();
  return (
    <ProfileBannerBar onClose={onClose}>
      {status !== "unavailable" && (
        <button type="button" data-my-profile-edit="" onClick={() => dispatch({ type: "showProfile", view: "profile-edit" })} aria-label={t("myProfile.edit.title")} title={t("myProfile.edit.title")} className={CIRCLE_CLOSE_BUTTON}>
          <Pencil {...CIRCLE_ICON} aria-hidden="true" />
        </button>
      )}
      <button type="button" data-my-profile-settings="" onClick={() => dispatch({ type: "toggleAppSettings", open: true })} aria-label={t("settings.title")} title={t("settings.title")} className={CIRCLE_CLOSE_BUTTON}>
        <Settings {...CIRCLE_ICON} aria-hidden="true" />
      </button>
    </ProfileBannerBar>
  );
}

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

/** A person's photo over the banner's lower edge, then their name and one grey line, their figures on the right. */
export function ProfileHead({ photo, name, line, stats }: { photo: ReactNode; name: string; line: ReactNode; stats?: ReactNode }) {
  return (
    <header data-my-profile-head="" className="relative z-[1] -mt-[46px] flex flex-wrap items-end justify-between gap-x-5 gap-y-3">
      <div className="flex min-w-0 flex-col gap-2.5">
        <span data-my-profile-photo="" className="flex size-[88px] shrink-0 rounded-full bg-app ring-1 ring-hairline/60">{photo}</span>
        <div className="min-w-0">
          <h1 data-my-profile-name="" className="text-[26px] font-medium leading-8 tracking-[-0.015em] text-ink [overflow-wrap:anywhere] @max-[560px]/profile:text-[24px]">{name}</h1>
          {line && <p data-my-profile-line="" className="mt-0.5 text-[14px] leading-5 text-ink-secondary">{line}</p>}
        </div>
      </div>
      {stats}
    </header>
  );
}

export function MyProfilePage({ organization }: {
  /** The server is linked to a Perspicax organization. */
  organization: boolean;
}) {
  const dispatch = useStoreDispatch();
  const settingsOpen = useStoreSelector((state) => state.appSettingsOpen);
  useProfileInnerBack(() => {
    if (!settingsOpen) return false;
    dispatch({ type: "toggleAppSettings", open: false });
    return true;
  });
  const person = useProfilePerson();
  const botCount = useStoreSelector((state) => state.bots.filter((bot) => !bot.hidden).length);
  const achievements = useAchievements();
  useEffect(() => { void loadAchievements(); }, []);
  const snapshot = achievements.status === "ready" ? achievements.snapshot : null;
  const counts = useMemo(() => snapshot
    ? achievementCategoryCounts(new Set(snapshot.items.filter((item) => item.unlockedAt).map((item) => item.id))).all
    : null, [snapshot]);
  const summary = useProfileSummary();
  const remoteClient = window.ogb?.remoteClient?.active === true;
  const sections = profileSections({ remoteClient, achievementsReady: snapshot !== null });
  const open: OpenProfileView = (view, on) => dispatch({ type: "showProfile", view, ...on });
  const title = snapshot ? achievementTitleName(snapshot.settings.title) : null;
  const line = [
    snapshot ? t("achievements.level", { level: snapshot.level.level }) : "",
    title ? t("myProfile.titleLine", { title }) : "",
    botCount > 0 ? teamMapBotCount(botCount) : "",
  ].filter(Boolean).join(" · ");

  const draw: Record<ProfileSection, () => ReactNode> = {
    achievements: () => snapshot && counts && <AchievementsSection key="achievements" counts={counts} snapshot={snapshot} onOpen={open} onOpenAchievement={(achievementId) => dispatch({ type: "showAchievements", achievementId })} />,
    routines: () => <RoutinesSection key="routines" onOpen={open} />,
    team: () => <TeamSection key="team" organization={organization} onOpen={open} />,
    memory: () => <MemorySection key="memory" summary={summary} onOpen={open} />,
    computers: () => <ComputersSection key="computers" organization={organization} summary={summary} onOpen={open} />,
  };

  return (
    <>
      <ProfileHead
        photo={<PersonAvatar avatarUrl={person.avatarUrl} initials={person.initials} size={88} />}
        name={person.name}
        line={line}
        stats={snapshot && counts && <ProfileStats points={snapshot.points} streak={snapshot.streak} counts={counts} />}
      />
      {snapshot && <LevelCard snapshot={snapshot} />}
      {/* 24px between the head and the first section, as between two sections */}
      <div className="mt-3">
        <PageBody data-my-profile-sections="">
          {sections.map((section) => draw[section]())}
        </PageBody>
      </div>
    </>
  );
}
