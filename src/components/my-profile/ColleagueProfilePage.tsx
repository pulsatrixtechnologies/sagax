// A colleague's profile page (M-20261207-003, D-20261207-003): My profile's page, in its frame and its look, reduced to
// four blocks a colleague may see: who they are (the photo with their presence, the name, the label, their role, then
// email, login and teams), their level and achievements (their public card), the files you share with them (their
// Library) and their bots you see in the organization (name and mascot). Their memory, routines, webhooks, computers,
// settings, usage and private bots are not on the page at all, and nothing on it edits anything.
//
// It asks the server nothing new: the reads are the person panel's own (GET /api/org/directory, /api/org/presence,
// /api/people/labels, /api/achievements/public, /api/people/:id/library) and the bot list the app already holds
// (GET /api/bots), kept to the bots this person owns. A bot row opens its conversation: the server lists a bot to a
// member only when they may use it (bot.use), so a bot of theirs the viewer cannot open is never in that list.
import { useMemo, useState, type ReactNode } from "react";
import { AtSign, Mail, RotateCcw, Users } from "lucide-react";

import { levelFor } from "../../../shared/achievements";
import { SHOW_MORE_ROW } from "@/lib/grouped-card";
import { t } from "@/lib/i18n";
import { personLabel } from "@/lib/human-label";
import { relativeTime } from "@/lib/memory";
import type { OrgDirectory } from "@/lib/perspicax-org";
import { findPanelPerson, personSharedBots, personTeams } from "@/lib/person-panel";
import { usePersonLabel } from "@/lib/person-labels";
import { personInitials } from "@/lib/people-dm";
import { personAvatarSrc } from "@/lib/profile-management";
import { usePublicAchievement } from "@/lib/public-achievements";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { achievementCategoryCounts } from "../achievements/achievement-filters";
import { achievementTitleName } from "../achievements/MemberCard";
import { BotAvatar } from "../Avatar";
import { FileGlyph } from "../bot-settings/LibraryGlyph";
import { usePersonLibrary } from "../bot-settings/LibraryTab";
import { PageBody, PageEmpty } from "../content-page";
import { useOrgDirectory } from "../GroupPeoplePicker";
import { PersonAvatar } from "../MessageAuthor";
import { CardRow, ProfileCard } from "../profile-card";
import { foldMoreLabel, ShowMoreFold } from "../ShowMoreFold";
import { LevelCard, ProfileBannerBar, ProfileHead, ProfileStats } from "./MyProfilePage";
import { UnlockedStrip } from "./profile-sections";
import { ProfileViewFrame } from "./ProfileViewFrame";

/** The rows a list shows before its Show more line; the achievements strip shows two rows of three. */
const FOLDED_ROWS = 5;
const FOLDED_UNLOCKS = 6;

function Block({ id, title, accessory, plain = false, children }: { id: string; title: string; accessory?: ReactNode; plain?: boolean; children: ReactNode }) {
  return (
    <div data-colleague-profile-section={id}>
      <ProfileCard title={title} groupId={`colleague-profile.${id}`} plain={plain} accessory={accessory}>{children}</ProfileCard>
    </div>
  );
}

/** The page in My profile's frame: its banner with Close alone, then the page. Escape closes, as on My profile. */
export function ColleagueProfileView({ personId, onClose }: { personId: string; onClose: () => void }) {
  const directory = useOrgDirectory(true);
  const person = findPanelPerson(directory, personId);
  const name = personLabel(person?.name, person?.login, personId);
  return (
    <ProfileViewFrame view="profile" label={t("personProfile.title", { name })} banner={<ProfileBannerBar onClose={onClose} />}>
      <ColleagueProfilePage personId={personId} directory={directory} />
    </ProfileViewFrame>
  );
}

function ColleagueProfilePage({ personId, directory }: { personId: string; directory: OrgDirectory | null }) {
  const person = findPanelPerson(directory, personId);
  const name = personLabel(person?.name, person?.login, personId);
  const label = usePersonLabel(personId);
  const card = usePublicAchievement(personId);
  const counts = useMemo(() => (card ? achievementCategoryCounts(new Set(card.unlocked.map((item) => item.id))).all : null), [card]);
  const title = card ? achievementTitleName(card.title) : null;
  const line = [
    label,
    person?.role === "admin" ? t("personPanel.role.admin") : "",
    person?.disabled ? t("personPanel.disabled") : "",
    card?.level ? t("achievements.level", { level: card.level }) : "",
    title ? t("myProfile.titleLine", { title }) : "",
  ].filter(Boolean).join(" · ");
  return (
    <div data-colleague-profile={personId} className="contents">
      <ProfileHead
        photo={<PersonAvatar avatarUrl={personAvatarSrc(person?.avatarUrl)} initials={personInitials(name)} size={88} presenceId={personId} presenceRing="border-app" />}
        name={name}
        line={line}
        stats={counts && <ProfileStats points={card?.points} counts={counts} />}
      />
      {card?.points !== undefined && <LevelCard snapshot={{ points: card.points, level: levelFor(card.points) }} />}
      <div className="mt-3">
        <PageBody data-colleague-profile-sections="">
          <IdentityBlock directory={directory} personId={personId} />
          <AchievementsBlock personId={personId} />
          <LibraryBlock personId={personId} />
          <BotsBlock personId={personId} />
        </PageBody>
      </div>
    </div>
  );
}

/** Email (it writes to them), login and teams, as the directory gives them. */
function IdentityBlock({ directory, personId }: { directory: OrgDirectory | null; personId: string }) {
  const person = findPanelPerson(directory, personId);
  const teams = personTeams(person, directory);
  if (!directory) return null;
  return (
    <Block id="identity" title={t("personPanel.about")} plain={!person}>
      {!person ? <PageEmpty>{t("personPanel.notInDirectory")}</PageEmpty> : (
        <>
          {person.email && (
            <CardRow rowId="email" icon={<Mail />} state={t("personPanel.email")}
              label={<a href={`mailto:${person.email}`} className="truncate text-[14px] font-medium leading-5 text-accent hover:underline">{person.email}</a>} />
          )}
          {person.login && person.login !== person.email && <CardRow rowId="login" icon={<AtSign />} label={person.login} state={t("personPanel.login")} />}
          <CardRow rowId="teams" icon={<Users />} state={t("personPanel.teams")}
            label={teams.length ? teams.map((team) => (team.manager ? t("personPanel.teamManager", { name: team.name }) : team.name)).join(", ") : t("personPanel.noTeams")} />
        </>
      )}
    </Block>
  );
}

/** Their unlocked achievements, newest first, as My profile draws its last unlocks; a private card says so. */
function AchievementsBlock({ personId }: { personId: string }) {
  const card = usePublicAchievement(personId);
  const [all, setAll] = useState(false);
  const ids = useMemo(() => (card ? [...card.unlocked].sort((a, b) => b.unlockedAt - a.unlockedAt).map((item) => item.id) : []), [card]);
  const counts = useMemo(() => achievementCategoryCounts(new Set(ids)).all, [ids]);
  return (
    <Block id="achievements" title={t("achievements.menu")} plain
      accessory={card && <span className="shrink-0 text-[13px] text-ink-secondary">{t("myProfile.achievements.count", { count: counts.unlocked, total: counts.total })}</span>}>
      {!card ? <PageEmpty>{t("personPanel.achievements.private")}</PageEmpty>
        : ids.length === 0 ? <PageEmpty>{t("personPanel.achievements.empty")}</PageEmpty>
          : (
            <>
              <UnlockedStrip ids={ids} limit={all ? undefined : FOLDED_UNLOCKS} />
              {ids.length > FOLDED_UNLOCKS && (
                <button type="button" data-colleague-achievements-fold={all ? "less" : "more"} aria-expanded={all} onClick={() => setAll((open) => !open)} className={SHOW_MORE_ROW}>
                  {all ? t("fold.showLess") : foldMoreLabel(ids.length - FOLDED_UNLOCKS)}
                </button>
              )}
            </>
          )}
    </Block>
  );
}

/** The files you and this person have together; a file opens the conversation it was shared in. */
function LibraryBlock({ personId }: { personId: string }) {
  const dispatch = useStoreDispatch();
  const { files, error, load } = usePersonLibrary(personId);
  const now = Date.now();
  const empty = files !== null && files.length === 0;
  return (
    <Block id="library" title={t("personPanel.tab.library")} plain={files === null || empty}>
      {files === null ? (
        error ? (
          <PageEmpty title={t("botPanel.library.error")} action={<button type="button" onClick={load} className="inline-flex items-center gap-1.5 text-[13px] text-ink hover:underline"><RotateCcw size={12} aria-hidden="true" />{t("chat.retry")}</button>}>{null}</PageEmpty>
        ) : <p role="status" className="mx-1 text-[13px] text-ink-secondary">{t("botPanel.library.loading")}</p>
      ) : empty ? <PageEmpty>{t("personPanel.library.empty")}</PageEmpty> : (
        <ShowMoreFold items={files} shown={FOLDED_ROWS} toggleAttr="data-colleague-library-fold" render={(file) => (
          <CardRow key={`${file.threadId ?? ""}:${file.id}`} rowId={file.id}
            icon={<FileGlyph threadId={file.threadId ?? ""} file={file} />}
            label={file.name}
            state={[file.groupName, relativeTime(file.at, now)].filter(Boolean).join(" · ")}
            onOpen={file.groupId ? () => dispatch({ type: "select", id: file.groupId! }) : undefined} />
        )} />
      )}
    </Block>
  );
}

/** Their bots you see in the organization, with their mascot; each opens its conversation. */
function BotsBlock({ personId }: { personId: string }) {
  const dispatch = useStoreDispatch();
  const all = useStoreSelector((state) => state.bots);
  const bots = useMemo(() => personSharedBots(all, personId), [all, personId]);
  return (
    <Block id="bots" title={t("personPanel.sharedBots")} plain={bots.length === 0}>
      {bots.length === 0 ? <PageEmpty>{t("personProfile.bots.empty")}</PageEmpty> : (
        <ShowMoreFold items={bots} shown={FOLDED_ROWS} toggleAttr="data-colleague-bots-fold" render={(bot) => (
          <CardRow key={bot.id} rowId={bot.id} label={bot.name} state={bot.title || undefined}
            // a mascot is drawn at about two thirds of its box: a 40px box fills the row's 32px tile
            icon={<span className="flex size-8 items-center justify-center"><BotAvatar bot={bot} size={40} motion="none" motionKey={0} animated={false} /></span>}
            onOpen={() => dispatch({ type: "select", id: bot.id })} />
        )} />
      )}
    </Block>
  );
}
