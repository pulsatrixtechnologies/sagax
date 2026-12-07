// The five sections of My profile's own page (MyProfilePage.tsx; the approved mock-up version 12): Achievements,
// Routines, My team, Memory, My computers. Each is a grey label with its "N · Open" pill (ProfileCard,
// ProfileCardLink), then two or three lines (CardRow) that each open what they show, or the dashed empty state
// (PageEmpty). The figures come from what the app already holds (the achievements, the routines and their runs, the
// bots, the devices and enrolled computers the pages read) and from the profile summary (src/lib/profile-summary.ts);
// which line shows is decided in src/lib/my-profile.ts.
import { useMemo, type ReactNode } from "react";
import { Brain, Check, ChevronRight, Monitor, MonitorSmartphone, PieChart, Pin, Plus, Repeat2, Smartphone } from "lucide-react";

import { achievementById } from "../../../shared/achievements-catalog";
import { rarityForPoints, type AchievementDefinition, type AchievementSnapshot } from "../../../shared/achievements";
import { unattendedHostOnline } from "../../../shared/remote-unattended-host";
import { localized } from "@/lib/achievements";
import { cn } from "@/lib/cn";
import { myDevices, useDesktopBridgeStatus } from "@/lib/desktop-bridge";
import { t } from "@/lib/i18n";
import { relativeTime } from "@/lib/memory";
import { PROFILE_RECENT_UNLOCKS, PROFILE_SECTION_ROWS, routinesDigest, teamDigest } from "@/lib/my-profile";
import type { ProfileViewName } from "@/lib/profile-views";
import { useNewestPinnedNote, type ProfileSummaryRead } from "@/lib/profile-summary";
import { routineNextText, routineRunAgo, routineRunLabel, routineRunTime, routineRunTone, routineState } from "@/lib/routine-display";
import { teamMapBotCount } from "@/lib/team-map";
import { orgStateLabel, type OrgState } from "@/lib/team-map-format";
import { viewerActorId } from "@/lib/viewer";
import type { Bot } from "@/state/store";
import { useStoreSelector } from "@/state/store-selector";
import type { LocaleKey } from "@/locales";
import type { AchievementCategoryCounts } from "../achievements/achievement-filters";
import { achievementIcon } from "../achievements/icons";
import { BotAvatar } from "../Avatar";
import { PAGE_PRIMARY_SMALL_BUTTON, PageEmpty } from "../content-page";
import { readPins } from "../memory-manager/memory-manager-helpers";
import { CardRow, PROFILE_CARD_BOX, ProfileCard, ProfileCardLink } from "../profile-card";
import { deviceKind, devicePresence, groupDevices, numberSameNames } from "../remote-session/MyDevicesList";
import { hostKind, hostPresence, sortDeviceEntries, unattendedHostLabel } from "../remote-session/UnattendedHostsSection";
import { useUnattendedHosts } from "../remote-session/use-remote-sessions-admin";
import { useModelLabel } from "../team-map/OrgCard";
import "../achievements/achievements.css";

/** Opens a view of the profile (the view table's names), with what it opens on. */
export type OpenProfileView = (view: ProfileViewName, on?: { routineId?: string; noteId?: string }) => void;

/** "70 runs in 7 days · Open": the section's figure, when there is one, then what the pill does. */
function pill(figure: string | null, verb: string): string {
  return figure ? `${figure} · ${verb}` : verb;
}

/** "1 more bot" or "{count} more bots": the catalog's two forms of a counted thing. */
const count = (n: number, one: LocaleKey, many: LocaleKey) => (n === 1 ? t(one) : t(many, { count: n }));

/** The chevron of a line that only opens its view. */
const OPENS = <ChevronRight size={16} className="shrink-0 text-ink-secondary" aria-hidden="true" />;
/** A live state at the end of a line: a dot and its word, in the state's colour. */
function Live({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={cn("whitespace-nowrap", tone)}><span aria-hidden="true">● </span>{children}</span>;
}

function Section({ id, title, link, view, onOpen, plain = false, children }: {
  id: string;
  title: string;
  /** The pill's words. */
  link: string;
  view: ProfileViewName;
  onOpen?: OpenProfileView;
  plain?: boolean;
  children: ReactNode;
}) {
  return (
    <div data-my-profile-section={id}>
      <ProfileCard title={title} groupId={`my-profile.${id}`} plain={plain || !children}
        accessory={onOpen
          ? <ProfileCardLink data-my-profile-open={view} onClick={() => onOpen(view)}>{link}</ProfileCardLink>
          : link && <span className="shrink-0 text-[13px] text-ink-secondary">{link}</span>}>
        {children}
      </ProfileCard>
    </div>
  );
}

/* ------------------------------------------------------------------ Achievements */

/** Unlocked achievements as a strip of small cards (the Achievements page's own badge, name and points). With
 * `onOpenAchievement`, each opens the page on that achievement; without it (a colleague's, whose record is theirs
 * alone) a card only shows. */
export function UnlockedStrip({ ids, limit, onOpenAchievement }: { ids: readonly string[]; limit?: number; onOpenAchievement?: (id: string) => void }) {
  const items = ids.map((id) => achievementById(id)).filter((item): item is AchievementDefinition => Boolean(item)).slice(0, limit);
  if (items.length === 0) return null;
  const inner = "group/row flex w-full min-w-0 items-center gap-2.5 rounded-2xl px-3.5 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60";
  return (
    <ul data-my-profile-recent="" className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,190px),1fr))] gap-2.5">
      {items.map((item) => {
        const Icon = achievementIcon(item.icon);
        const name = localized(item.name);
        const body = <>
          <span className="achievement-row-badge" aria-hidden="true"><Icon size={16} /></span>
          <span className={cn("achievement-row-name line-clamp-2 min-w-0 flex-1 text-[14px] leading-5", onOpenAchievement && "group-hover/row:underline")} title={name}>{name}</span>
          <span className="achievement-row-points shrink-0" title={t("achievements.panel.points", { points: item.points })}>+{item.points}</span>
        </>;
        return (
          <li key={item.id} className={cn("achievement-row min-w-0", PROFILE_CARD_BOX)} data-tier={rarityForPoints(item.points)} data-unlocked="" data-recent-achievement={item.id}>
            {onOpenAchievement
              ? <button type="button" onClick={() => onOpenAchievement(item.id)} className={inner}>{body}</button>
              : <div className={inner}>{body}</div>}
          </li>
        );
      })}
    </ul>
  );
}

/** The last unlocks (UnlockedStrip); each opens the page on that achievement. With nothing unlocked yet, how to
 * earn the first one. */
export function AchievementsSection({ snapshot, counts, onOpenAchievement, onOpen }: { snapshot: AchievementSnapshot; counts: AchievementCategoryCounts["all"]; onOpenAchievement: (id: string) => void; onOpen: OpenProfileView }) {
  const first = achievementById("first-words");
  return (
    <Section id="achievements" title={t("achievements.menu")} view="achievements" onOpen={onOpen} plain
      link={pill(t("myProfile.achievements.count", { count: counts.unlocked, total: counts.total }), t("myProfile.achievements.seeAll"))}>
      {counts.unlocked === 0 ? (
        <PageEmpty title={t("myProfile.achievements.empty")}>{first ? t("myProfile.achievements.emptyHint", { name: localized(first.name) }) : ""}</PageEmpty>
      ) : <UnlockedStrip ids={snapshot.recent} limit={PROFILE_RECENT_UNLOCKS} onOpenAchievement={onOpenAchievement} />}
    </Section>
  );
}

/* ------------------------------------------------------------------ Routines */

/** The week's succeeded-of-total bar (the Routines page's figure, its trend colours). */
function RunSplit({ succeeded, failed }: { succeeded: number; failed: number }) {
  const total = succeeded + failed;
  return (
    <span role="img" aria-label={t("routinesOverview.barLabel", { succeeded, failed })} data-my-profile-run-split="" className="flex h-1 w-[120px] gap-0.5 overflow-hidden rounded-full bg-control">
      {succeeded > 0 && <span className="h-full bg-trend-success" style={{ width: `${(succeeded / total) * 100}%` }} />}
      {failed > 0 && <span className="h-full bg-trend-failed" style={{ width: `${(failed / total) * 100}%` }} />}
    </span>
  );
}

/** The week's runs (it opens the run logs), then the routine that runs next (it opens that routine). */
export function RoutinesSection({ onOpen, now = Date.now() }: { onOpen: OpenProfileView; now?: number }) {
  const routines = useStoreSelector((state) => state.routines);
  const runs = useStoreSelector((state) => state.routineRuns);
  const bots = useStoreSelector((state) => state.bots);
  const { figures, next, last } = routinesDigest(routines, runs, now);
  const botName = next ? bots.find((bot) => bot.id === next.botId)?.name : undefined;
  const state = next && !last ? routineState(next, runs) : null;
  return (
    <Section id="routines" title={t("sidebar.nav.automations")} view="routines" onOpen={onOpen} plain={!next}
      link={pill(figures.total > 0 ? count(figures.total, "myProfile.routines.runOne", "myProfile.routines.runs") : null, t("myProfile.section.open"))}>
      {!next ? (
        <PageEmpty title={t("routines.empty")} action={<button type="button" data-my-profile-new-routine="" onClick={() => onOpen("routines")} className={PAGE_PRIMARY_SMALL_BUTTON}><Plus size={13} aria-hidden="true" />{t("routinesOverview.new")}</button>}>
          {t("myProfile.routines.emptyHint")}
        </PageEmpty>
      ) : (
        <>
          {figures.rate !== null && (
            <CardRow rowId="runs" icon={<PieChart />} label={t("myProfile.routines.rate", { rate: figures.rate })} onOpen={() => onOpen("routines-logs")}
              state={[t("myProfile.routines.ofRuns", { succeeded: figures.succeeded, total: figures.total }), figures.failed > 0 ? count(figures.failed, "myProfile.routines.failedOne", "myProfile.routines.failed") : ""].filter(Boolean).join(" · ")}
              meta={<RunSplit succeeded={figures.succeeded} failed={figures.failed} />} />
          )}
          <CardRow rowId="next" icon={<Repeat2 />} label={next.name} onOpen={() => onOpen("routine-detail", { routineId: next.id })}
            state={[routineNextText(next, now), botName].filter(Boolean).join(" · ")}
            meta={last
              ? <Live tone={routineRunTone(last)}>{routineRunLabel(last)}{" · "}{routineRunAgo(routineRunTime(last), now)}</Live>
              : state ? <span className="whitespace-nowrap">{state.label}</span> : undefined} />
        </>
      )}
    </Section>
  );
}

/* ------------------------------------------------------------------ My team */

const STATE_TONE: Record<OrgState, string> = { working: "text-success", waiting: "text-warning", noSignal: "text-danger", idle: "" };

function TeamBotRow({ bot, state, lead, onOpen }: { bot: Bot; state: OrgState; lead: boolean; onOpen: () => void }) {
  const model = useModelLabel(bot);
  const role = bot.title || (bot.chiefOfStaff ? t("chat.chiefOfStaff") : t("canvas.bot"));
  return (
    <CardRow rowId={bot.id} label={bot.name} onOpen={onOpen}
      // a mascot is drawn at about two thirds of its box: a 40px box fills the row's 32px tile
      icon={<span className="flex size-8 items-center justify-center"><BotAvatar bot={bot} size={40} primary={lead} primaryRingClassName="ring-card" motion="none" motionKey={0} animated={false} /></span>}
      state={<>{lead && <span data-my-profile-lead="">{t("teamMap.org.lead")}{" · "}</span>}{role}{" · "}{model}</>}
      meta={state === "idle" ? undefined : <Live tone={STATE_TONE[state]}>{state === "waiting" ? t("teamMap.org.needsYou") : orgStateLabel(state)}</Live>} />
  );
}

/** The person's Primary Bot, then who needs them or works; the others are counted, with their teams. Every line opens
 * the Team map. `organization`: another person's Primary Bot shared with the viewer is not their lead. */
export function TeamSection({ organization, onOpen }: { organization: boolean; onOpen: OpenProfileView }) {
  const bots = useStoreSelector((state) => state.bots);
  const viewerId = useStoreSelector((state) => viewerActorId(state.config));
  const digest = useMemo(() => teamDigest(bots, organization ? viewerId : undefined), [bots, organization, viewerId]);
  const openMap = () => onOpen("team-map");
  return (
    <Section id="team" title={t("myProfile.team.title")} view="team-map" onOpen={onOpen} plain={digest.total === 0}
      link={pill(digest.total > 0 ? teamMapBotCount(digest.total) : null, t("myProfile.team.openMap"))}>
      {digest.total === 0 ? (
        <PageEmpty title={t("myProfile.team.empty")}>{t("myProfile.team.emptyHint")}</PageEmpty>
      ) : (
        <>
          {digest.shown.map((entry) => <TeamBotRow key={entry.bot.id} {...entry} onOpen={openMap} />)}
          {digest.more.length > 0 && (
            <CardRow rowId="more" icon={<Plus />} label={count(digest.more.length, "myProfile.team.moreOne", "myProfile.team.more")} onOpen={openMap} action={OPENS}
              state={[digest.more.slice(0, 3).map((bot) => bot.name).join(", "), digest.teams > 0 ? count(digest.teams, "myProfile.team.teamOne", "myProfile.team.teams") : ""].filter(Boolean).join(" · ")} />
          )}
        </>
      )}
    </Section>
  );
}

/* ------------------------------------------------------------------ Memory */

/** What waits for the person's yes, then their newest pinned note (it opens the note). A server from before the
 * summary shows the pill alone. */
export function MemorySection({ summary, onOpen, now = Date.now() }: { summary: ProfileSummaryRead; onOpen: OpenProfileView; now?: number }) {
  const pins = useMemo(() => readPins(), []);
  const pinned = useNewestPinnedNote(pins);
  const memory = summary.status === "ready" ? summary.summary.memory : null;
  const empty = memory !== null && memory.notes === 0 && memory.proposals === 0 && !pinned;
  const rows = memory === null && !pinned ? null : (
    <>
      {memory !== null && memory.proposals > 0 && (
        <CardRow rowId="proposals" icon={<Check />} label={count(memory.proposals, "myProfile.memory.proposalOne", "myProfile.memory.proposals")} state={t("myProfile.memory.proposalsHint")} onOpen={() => onOpen("memory")}
          meta={<span className="whitespace-nowrap rounded-full bg-ink/[0.06] px-2.5 py-0.5 text-[12px] leading-4 text-ink-secondary">{t("memoryManager.proposed")}</span>} />
      )}
      {pinned && (
        <CardRow rowId="pinned" icon={<Pin />} label={pinned.title} onOpen={() => onOpen("memory-note", { noteId: pinned.key })} action={OPENS}
          state={[t("myProfile.memory.pinned"), pinned.source, pinned.updatedAt ? t("myProfile.memory.changed", { when: relativeTime(pinned.updatedAt, now) }) : ""].filter(Boolean).join(" · ")} />
      )}
      {memory !== null && memory.proposals === 0 && !pinned && memory.notes > 0 && (
        <CardRow rowId="notes" icon={<Brain />} label={t("memoryManager.nav.all")} state={count(memory.notes, "myProfile.memory.noteOne", "myProfile.memory.notes")} onOpen={() => onOpen("memory")} action={OPENS} />
      )}
    </>
  );
  return (
    <Section id="memory" title={t("sidebar.nav.memory")} view="memory" onOpen={onOpen} plain={empty}
      link={pill(memory && memory.notes > 0 ? count(memory.notes, "myProfile.memory.noteOne", "myProfile.memory.notes") : null, t("myProfile.section.open"))}>
      {empty ? <PageEmpty title={t("memoryManager.emptySources")}>{t("myProfile.memory.emptyHint")}</PageEmpty> : rows}
    </Section>
  );
}

/* ------------------------------------------------------------------ My computers */

/** One device or computer as the section names it. */
interface DeviceLine {
  key: string;
  name: string;
  phone: boolean;
  /** "Computer · This device", "Linux · Unattended". */
  kind: string;
  online: boolean;
  /** "Online now", "Last opened 5 hr ago". */
  presence: string;
}

function DevicesCard({ lines, loaded, empty, onOpen }: {
  /** Every device, the one to show first at the top. */
  lines: DeviceLine[];
  /** False while the list is still being read: the pill alone, never a false "nothing yet". */
  loaded: boolean;
  empty: ReactNode;
  onOpen?: OpenProfileView;
}) {
  const open = onOpen ? () => onOpen("remote") : undefined;
  const figure = lines.length > 0 ? count(lines.length, "myProfile.computers.one", "myProfile.computers.count") : null;
  const more = lines.slice(PROFILE_SECTION_ROWS);
  return (
    <Section id="computers" title={t("myProfile.computers.title")} view="remote" onOpen={onOpen} plain={lines.length === 0}
      link={onOpen ? pill(figure, t("myProfile.section.open")) : figure ?? ""}>
      {!loaded ? null : lines.length === 0 ? empty : (
        <>
          {lines.slice(0, PROFILE_SECTION_ROWS).map((line) => (
            <CardRow key={line.key} rowId={line.key} icon={line.phone ? <Smartphone /> : <Monitor />} label={line.name} state={line.kind} onOpen={open}
              meta={line.online ? <Live tone="text-success">{line.presence}</Live> : <span className="whitespace-nowrap">{line.presence}</span>} />
          ))}
          {more.length > 0 && (
            <CardRow rowId="more" icon={<MonitorSmartphone />} label={count(more.length, "myProfile.computers.moreOne", "myProfile.computers.more")} state={more.slice(0, 3).map((line) => line.name).join(", ")} onOpen={open} action={open && OPENS} />
          )}
        </>
      )}
    </Section>
  );
}

/** On an organization server: the person's devices (this one first) and the computers enrolled for unattended
 * access, in the order and with the words of the My computers page. */
function OrganizationComputers({ onOpen, now }: { onOpen: OpenProfileView; now: number }) {
  const hosts = useUnattendedHosts({ poll: false });
  const bridge = useDesktopBridgeStatus();
  const devices = useMemo(() => numberSameNames(groupDevices(myDevices(bridge)).map((group) => group.device)), [bridge]);
  const lines = sortDeviceEntries(devices, hosts.hosts, now).map((entry): DeviceLine => entry.kind === "device"
    ? {
        key: `device:${entry.device.key}`, name: entry.device.name, phone: entry.device.kind === "phone", online: entry.device.online,
        kind: entry.device.current ? `${deviceKind(entry.device)} · ${t("myDevices.thisDevice")}` : deviceKind(entry.device),
        presence: devicePresence(entry.device, now),
      }
    : {
        key: `host:${entry.host.hostId}`, name: unattendedHostLabel(entry.host), phone: false, online: unattendedHostOnline(entry.host, now),
        kind: `${hostKind(entry.host.os)} · ${t("remoteComputers.group.unattended")}`,
        presence: hostPresence(entry.host, now),
      });
  return (
    <DevicesCard lines={lines} loaded={!hosts.loading || lines.length > 0} onOpen={onOpen}
      empty={(
        <PageEmpty title={t("remoteSessionsAdmin.hosts.empty")} action={<button type="button" data-my-profile-add-computer="" onClick={() => onOpen("remote")} className={PAGE_PRIMARY_SMALL_BUTTON}><Plus size={13} aria-hidden="true" />{t("remoteSessionsAdmin.addComputer")}</button>}>
          {t("remoteSessionsAdmin.hosts.emptyHint")}
        </PageEmpty>
      )} />
  );
}

/** On a server without an organization (D-20261202-017): this person's own computers and paired phones only, from
 * the profile summary, by name and last time seen. */
function OwnComputers({ summary, now }: { summary: ProfileSummaryRead; now: number }) {
  const devices = summary.status === "ready" ? summary.summary.computers?.devices ?? [] : [];
  const lines = devices.map((device, index): DeviceLine => ({
    key: `${device.kind}:${index}`, name: device.name, phone: device.kind === "phone", online: false,
    kind: t(device.kind === "phone" ? "myDevices.phone" : "myDevices.computer"),
    presence: device.lastSeenAt > 0 ? t("myDevices.lastOpened", { when: relativeTime(device.lastSeenAt, now) }) : t("myDevices.neverOpened"),
  }));
  return <DevicesCard lines={lines} loaded={summary.status === "ready"} empty={<PageEmpty title={t("myProfile.computers.emptyOwn")}>{t("myProfile.computers.emptyOwnHint")}</PageEmpty>} />;
}

export function ComputersSection({ organization, summary, onOpen, now = Date.now() }: { organization: boolean; summary: ProfileSummaryRead; onOpen: OpenProfileView; now?: number }) {
  return organization ? <OrganizationComputers onOpen={onOpen} now={now} /> : <OwnComputers summary={summary} now={now} />;
}
