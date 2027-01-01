// A layout's recents (interface presets, lot D2 of M-20261217-036): every
// bot's, room's and colleague's conversations by day, newest first, as
// Claude's column lists its chats (lot D3a, #8352). The list is
// recentThreadsByDay (SidebarBotActivity.tsx, beside the pinned threads it
// leaves to Pinned); each row is the sidebar's own thread row with its
// owner's actions (useBotThreadRowActions, useGroupThreadRowActions) and
// face. View all opens the palette, whose empty search starts with the
// recents.
import { useMemo } from "react";
import { activeLocale, t } from "@/lib/i18n";
import { openCommandPalette } from "@/lib/command-palette-open";
import { groupMemberBots } from "@/lib/group-members";
import { useHideSettledThreads } from "@/lib/hide-settled-threads";
import { peopleDmPeer } from "@/lib/people-dm";
import { useOrgPeople } from "@/lib/perspicax-org";
import { usePersonWorkThreads } from "@/lib/person-work-threads";
import { useSidebarBotThreads } from "@/lib/sidebar-bot-threads";
import { dayLabel, localDay } from "@/lib/transcript-derivations";
import { viewerActorId } from "@/lib/viewer";
import type { Bot, Group, Task } from "@/state/store";
import type { ThreadListChoice } from "../../shared/background-threads";
import { openRoutineRun } from "@/state/store";
import { shallowEqual, useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { GroupAvatarStack } from "./GroupPanel";
import { PersonAvatar } from "./MessageAuthor";
import { useBotThreadRowActions } from "./Sidebar.tsx-parts/useBotThreadRowActions";
import { useGroupThreadRowActions } from "./Sidebar.tsx-parts/useGroupThreadRowActions";
import { recentThreadsByDay, type AttentionThread } from "./SidebarBotActivity";
import { SidebarThreadRow, stampClock, threadRecency, useRelativeNow } from "./SidebarThreadRow";

type Row = { onNavigate?: () => void; bubble?: boolean; task: Task & { queued: boolean }; current: boolean; now: number };

function withNavigation<T>(select: (row: T) => void, onNavigate?: () => void) {
  return onNavigate ? (row: T) => {
    onNavigate();
    select(row);
  } : select;
}

/** #9868 (UPS-7-14): a running routine's row in the recents opens the run's
 * journal window (its log, live), the way a notification opens it, never the
 * thread beside the conversation. */
export function RecentThreadRow({ bot, task, current, now, bubble, onNavigate }: Row & { bot: Bot }) {
  const dispatch = useStoreDispatch();
  const actions = useBotThreadRowActions(bot);
  const runId = task.routineRunId;
  return <SidebarThreadRow bubble={bubble} task={task} ownerId={bot.id} ownerBot={bot} current={current} now={stampClock(threadRecency(task), now)} locale={activeLocale()} {...actions}
    onSelect={runId ? () => openRoutineRun(dispatch, { runId, botId: bot.id }) : withNavigation(actions.onSelect, onNavigate)} />;
}

/** A room's or a colleague's thread: its own list's row, ending with the
 * room's faces or the colleague's avatar where a bot's ends with its mascot. */
function RecentGroupThreadRow({ group, task, current, now, bubble, onNavigate }: Row & { group: Group }) {
  const actions = useGroupThreadRowActions(group);
  const members = useStoreSelector((state) => groupMemberBots(group, state.bots), shallowEqual);
  const viewer = useStoreSelector((state) => viewerActorId(state.config));
  const peer = peopleDmPeer(group, viewer, useOrgPeople());
  const name = peer?.name ?? group.name;
  const peerAvatar = peer?.avatarUrl;
  const peerInitials = peer?.initials;
  const mark = useMemo(() => (
    <span data-thread-owner={group.id} title={name} className="flex shrink-0">
      {peerInitials !== undefined ? <PersonAvatar avatarUrl={peerAvatar} initials={peerInitials} size={18} /> : <GroupAvatarStack members={members} size={18} picture={group.avatarUrl} />}
    </span>
  ), [group.id, group.avatarUrl, name, peerAvatar, peerInitials, members]);
  return <SidebarThreadRow bubble={bubble} task={task} ownerId={group.id} groupName={name} ownerMark={mark} current={current} now={stampClock(threadRecency(task), now)} locale={activeLocale()} {...actions} onSelect={withNavigation(actions.onSelect, onNavigate)} />;
}

/** One thread across owners at its owner's own row (the recents, Pinned). */
export function OwnerThreadRow({ entry, bots, groups, current, now, bubble, onNavigate }: Omit<Row, "task"> & { entry: AttentionThread; bots: Bot[]; groups: Group[] }) {
  if (entry.kind === "bot") {
    const bot = bots.find((candidate) => candidate.id === entry.botId);
    return bot ? <RecentThreadRow bubble={bubble} onNavigate={onNavigate} bot={bot} task={entry.task} current={current} now={now} /> : null;
  }
  const group = groups.find((candidate) => candidate.id === entry.groupId);
  return group ? <RecentGroupThreadRow bubble={bubble} onNavigate={onNavigate} group={group} task={entry.task} current={current} now={now} /> : null;
}

/** The person's thread list choices the recents follow (recentThreadsByDay). */
function useRecentThreadChoice(): ThreadListChoice {
  return { botThreads: useSidebarBotThreads(), personWorkThreads: usePersonWorkThreads(), hideSettled: useHideSettledThreads() };
}

/** The recents by day, read with the person's list choices (the Dots list's fold counts them too). */
export function useRecentDays() {
  const bots = useStoreSelector((current) => current.bots);
  const groups = useStoreSelector((current) => current.groups);
  const queued = useStoreSelector((current) => current.pendingQueued);
  const runs = useStoreSelector((current) => current.routineRuns);
  const choice = useRecentThreadChoice();
  return recentThreadsByDay(bots, queued, choice, groups, runs);
}

export function RecentThreads() {
  const bots = useStoreSelector((current) => current.bots);
  const groups = useStoreSelector((current) => current.groups);
  const selectedId = useStoreSelector((current) => current.selectedId);
  const activeView = useStoreSelector((current) => current.activeView);
  const now = useRelativeNow();
  const days = useRecentDays();
  if (days.length === 0) return null;
  const today = localDay(Date.now());
  return (
    <section aria-label={t("sidebar.recents.title")} data-recent-threads="" className="flex flex-col">
      {days.map((day) => (
        <div key={day.day} role="group" aria-label={dayLabel(day.at, today)} className="flex flex-col">
          <div data-recent-day-label="" className="mt-3 flex h-7 items-center px-2.5 text-[12px] text-sidebar-ink-secondary">{dayLabel(day.at, today)}</div>
          {day.entries.map((entry) => {
            const ownerId = entry.kind === "bot" ? entry.botId : entry.groupId;
            const owner = entry.kind === "bot" ? bots.find((bot) => bot.id === ownerId) : groups.find((group) => group.id === ownerId);
            const current = activeView === "chat" && selectedId === ownerId && owner?.threadId === entry.task.threadId;
            return <OwnerThreadRow key={`${ownerId}:${entry.task.threadId}`} entry={entry} bots={bots} groups={groups} current={current} now={now} />;
          })}
        </div>
      ))}
      <button type="button" data-recent-view-all="" onClick={openCommandPalette}
        className="mt-1 flex min-h-8 items-center rounded-lg px-2.5 text-left text-[13px] text-sidebar-ink-secondary outline-none hover:bg-sidebar-hover hover:text-sidebar-ink focus-visible:ring-1 focus-visible:ring-accent/60">
        {t("sidebar.recents.viewAll")}
      </button>
    </section>
  );
}
